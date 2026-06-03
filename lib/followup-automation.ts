import type { FollowupRow, LeadRow, MessageRow } from "./db";
import { getDb, nowIso } from "./db";
import { syncSuppressionForLeadId } from "./suppression";
import { logLeadStatusChange } from "./timeline";

const STOP_FOLLOWUP_STATUSES = new Set(["replied", "interested", "not_interested", "call_booked", "customer", "no_response", "rejected", "skipped", "do_not_contact"]);

function addDays(dateValue: string, days: number) {
  const date = new Date(dateValue);
  date.setDate(date.getDate() + days);
  return date.toISOString();
}

function isDue(dateValue: string, now = nowIso()) {
  return new Date(dateValue).getTime() <= new Date(now).getTime();
}

function hasReply(leadId: number) {
  const row = getDb().prepare("SELECT id FROM replies WHERE lead_id = ? LIMIT 1").get(leadId) as { id: number } | undefined;
  return Boolean(row);
}

function latestMessage(leadId: number) {
  return getDb()
    .prepare("SELECT * FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1")
    .get(leadId) as MessageRow | undefined;
}

function initialSentAt(lead: LeadRow, message?: MessageRow) {
  const log = getDb()
    .prepare(
      `SELECT coalesce(sent_at, created_at) AS sent_at
       FROM outreach_logs
       WHERE lead_id = ? AND status = 'sent'
       ORDER BY coalesce(sent_at, created_at) ASC
       LIMIT 1`
    )
    .get(lead.id) as { sent_at: string | null } | undefined;

  return log?.sent_at || message?.updated_at || lead.updated_at;
}

function getFollowup(leadId: number, followupNumber: number) {
  return getDb()
    .prepare("SELECT * FROM followups WHERE lead_id = ? AND followup_number = ? ORDER BY id DESC LIMIT 1")
    .get(leadId, followupNumber) as FollowupRow | undefined;
}

function createFollowup(leadId: number, messageId: number, followupNumber: number, dueAt: string) {
  const db = getDb();
  const existing = getFollowup(leadId, followupNumber);
  if (existing) return existing.id;
  const result = db
    .prepare(
      `INSERT INTO followups (lead_id, message_id, due_at, followup_number, status, sent_at, created_at)
       VALUES (?, ?, ?, ?, 'due', NULL, ?)`
    )
    .run(leadId, messageId, dueAt, followupNumber, nowIso());
  return Number(result.lastInsertRowid);
}

export function ensureFollowupOne(lead: LeadRow, message?: MessageRow) {
  if (!message || STOP_FOLLOWUP_STATUSES.has(lead.status) || hasReply(lead.id)) return null;
  const sentAt = initialSentAt(lead, message);
  const dueAt = addDays(sentAt, 3);
  if (!isDue(dueAt)) return null;
  return createFollowup(lead.id, message.id, 1, dueAt);
}

export function ensureFollowupTwo(lead: LeadRow, message: MessageRow, followupOne: FollowupRow) {
  if (STOP_FOLLOWUP_STATUSES.has(lead.status) || hasReply(lead.id)) return null;
  if (followupOne.status !== "sent") return null;
  const sentAt = followupOne.sent_at || followupOne.created_at;
  const dueAt = addDays(sentAt, 7);
  if (!isDue(dueAt)) return null;
  return createFollowup(lead.id, message.id, 2, dueAt);
}

export function scheduleFollowupOne(leadId: number, messageId: number, sentAt = nowIso()) {
  return createFollowup(leadId, messageId, 1, addDays(sentAt, 3));
}

export function scheduleFollowupTwo(leadId: number, messageId: number, sentAt = nowIso()) {
  return createFollowup(leadId, messageId, 2, addDays(sentAt, 7));
}

export function markFollowupSent(followupId: number) {
  const db = getDb();
  const followup = db.prepare("SELECT * FROM followups WHERE id = ?").get(followupId) as FollowupRow | undefined;
  if (!followup) return null;
  const sentAt = nowIso();
  db.prepare("UPDATE followups SET status = 'sent', sent_at = ? WHERE id = ?").run(sentAt, followupId);

  if (followup.followup_number >= 2) {
    const previous = db.prepare("SELECT status FROM leads WHERE id = ?").get(followup.lead_id) as { status: string } | undefined;
    db.prepare("UPDATE leads SET status = 'no_response', updated_at = ? WHERE id = ?").run(sentAt, followup.lead_id);
    logLeadStatusChange(followup.lead_id, previous?.status, "no_response", sentAt, "Secondo follow-up inviato senza risposta.");
    syncSuppressionForLeadId(followup.lead_id);
  } else {
    const previous = db.prepare("SELECT status FROM leads WHERE id = ?").get(followup.lead_id) as { status: string } | undefined;
    db.prepare("UPDATE leads SET status = 'follow_up', updated_at = ? WHERE id = ?").run(sentAt, followup.lead_id);
    logLeadStatusChange(followup.lead_id, previous?.status, "follow_up", sentAt, "Follow-up segnato inviato manualmente.");
    scheduleFollowupTwo(followup.lead_id, followup.message_id, sentAt);
  }

  return followup;
}

export function runFollowupAutomation() {
  const db = getDb();
  const leads = db.prepare("SELECT * FROM leads WHERE status IN ('contacted', 'sent', 'follow_up') ORDER BY updated_at ASC").all() as LeadRow[];
  const summary = { checked: leads.length, createdFollowup1: 0, createdFollowup2: 0, markedNoResponse: 0 };

  for (const lead of leads) {
    if (STOP_FOLLOWUP_STATUSES.has(lead.status) || hasReply(lead.id)) continue;
    const message = latestMessage(lead.id);
    if (!message) continue;

    const followupOne = getFollowup(lead.id, 1);
    if (!followupOne) {
      if (ensureFollowupOne(lead, message)) summary.createdFollowup1 += 1;
      continue;
    }

    const followupTwo = getFollowup(lead.id, 2);
    if (followupOne.status === "sent" && !followupTwo) {
      if (ensureFollowupTwo(lead, message, followupOne)) summary.createdFollowup2 += 1;
      continue;
    }

    if (followupTwo?.status === "sent") {
      const changedAt = nowIso();
      db.prepare("UPDATE leads SET status = 'no_response', updated_at = ? WHERE id = ?").run(changedAt, lead.id);
      logLeadStatusChange(lead.id, lead.status, "no_response", changedAt, "Secondo follow-up già inviato senza risposta.");
      syncSuppressionForLeadId(lead.id);
      summary.markedNoResponse += 1;
    }
  }

  return summary;
}
