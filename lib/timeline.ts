import type { CallPrepRow, FollowupRow, LeadEventRow, LeadRow, MessageRow, ProposalRow, ReplyRow } from "./db";
import { getDb, nowIso } from "./db";
import { asText } from "./text";

export type LeadTimelineEvent = {
  id: string;
  lead_id: number;
  type: string;
  title: string;
  detail: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string;
  source: "event" | "derived";
};

function parseMetadata(value: string | null) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function stringifyMetadata(metadata?: Record<string, unknown> | null) {
  if (!metadata || !Object.keys(metadata).length) return null;
  return JSON.stringify(metadata);
}

function compact(value: string | null | undefined, max = 260) {
  const text = asText(value).replace(/\s+/g, " ").trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trim()}...` : text;
}

function event(
  id: string,
  leadId: number,
  type: string,
  title: string,
  detail: string | null,
  createdAt: string,
  source: "event" | "derived",
  metadata: Record<string, unknown> | null = null
): LeadTimelineEvent {
  return {
    id,
    lead_id: leadId,
    type,
    title,
    detail,
    metadata,
    created_at: createdAt,
    source
  };
}

export function logLeadEvent(
  leadId: number,
  type: string,
  title: string,
  detail?: string | null,
  metadata?: Record<string, unknown> | null,
  createdAt = nowIso()
) {
  const result = getDb()
    .prepare("INSERT INTO lead_events (lead_id, type, title, detail, metadata, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(leadId, type, title, detail || null, stringifyMetadata(metadata), createdAt);
  return Number(result.lastInsertRowid);
}

export function logLeadNote(leadId: number, note: string) {
  return logLeadEvent(leadId, "note", "Nota", asText(note).trim());
}

export function logLeadStatusChange(leadId: number, fromStatus: string | null | undefined, toStatus: string, createdAt = nowIso(), detail?: string) {
  const from = fromStatus || "n/d";
  if (from === toStatus) return null;
  return logLeadEvent(leadId, "status_changed", "Status cambiato", detail || `${from} -> ${toStatus}`, { from, to: toStatus }, createdAt);
}

export function logLeadScoreChange(
  leadId: number,
  previousScore: number | null | undefined,
  nextScore: number,
  previousChannel: string | null | undefined,
  nextChannel: string | null | undefined,
  reason?: string | null,
  metadata?: Record<string, unknown> | null,
  createdAt = nowIso()
) {
  const oldScore = Number(previousScore || 0);
  const oldChannel = previousChannel || "n/d";
  const newChannel = nextChannel || "n/d";
  if (oldScore === nextScore && oldChannel === newChannel) return null;
  const detail = [`score ${oldScore} -> ${nextScore}`, `canale ${oldChannel} -> ${newChannel}`, compact(reason, 180)].filter(Boolean).join(" · ");
  return logLeadEvent(
    leadId,
    "score_changed",
    "Score aggiornato",
    detail,
    { previousScore: oldScore, nextScore, previousChannel: oldChannel, nextChannel: newChannel, ...(metadata || {}) },
    createdAt
  );
}

function explicitEvents(leadId: number) {
  return (getDb()
    .prepare("SELECT * FROM lead_events WHERE lead_id = ? ORDER BY created_at ASC, id ASC")
    .all(leadId) as LeadEventRow[]).map((row) =>
    event(`event:${row.id}`, row.lead_id, row.type, row.title, row.detail, row.created_at, "event", parseMetadata(row.metadata))
  );
}

function messageEvents(leadId: number) {
  const messages = getDb()
    .prepare(
      `SELECT messages.*, message_variants.label AS variant_label
       FROM messages
       LEFT JOIN message_variants ON message_variants.id = messages.variant_id
       WHERE messages.lead_id = ?
       ORDER BY messages.created_at ASC, messages.id ASC`
    )
    .all(leadId) as Array<MessageRow & { variant_label: string | null }>;

  return messages.map((message) =>
    event(
      `message:${message.id}:created`,
      leadId,
      "message_generated",
      "Messaggio generato",
      [`canale ${message.channel}`, `variante ${message.variant_label || message.variant_id}`, `status ${message.status}`].join(" · "),
      message.created_at,
      "derived",
      { messageId: message.id, channel: message.channel, variantId: message.variant_id }
    )
  );
}

function outreachEvents(leadId: number) {
  const logs = getDb()
    .prepare("SELECT * FROM outreach_logs WHERE lead_id = ? ORDER BY coalesce(sent_at, created_at) ASC, id ASC")
    .all(leadId) as Array<{
    id: number;
    lead_id: number;
    message_id: number | null;
    channel: string;
    contact: string | null;
    status: string;
    opened_at: string | null;
    sent_at: string | null;
    message_text: string | null;
    note: string | null;
    created_at: string;
  }>;

  return logs.map((log) => {
    const isSent = log.status === "sent";
    const title = isSent
      ? "Messaggio segnato inviato"
      : log.status === "copied"
        ? "Messaggio copiato"
        : log.status === "replied"
          ? "Risposta registrata"
          : log.status === "opened_not_sent"
            ? "Aperto non inviato"
            : "Canale aperto";
    const detail = [log.note, `canale ${log.channel}`, log.contact ? `contatto ${log.contact}` : null, `status ${log.status}`].filter(Boolean).join(" · ");
    return event(`outreach:${log.id}`, leadId, isSent ? "sent" : log.status === "replied" ? "reply" : "opened", title, detail, log.sent_at || log.opened_at || log.created_at, "derived", {
      messageId: log.message_id,
      channel: log.channel,
      status: log.status,
      messageText: log.message_text
    });
  });
}

function followupEvents(leadId: number) {
  const followups = getDb()
    .prepare("SELECT * FROM followups WHERE lead_id = ? ORDER BY created_at ASC, id ASC")
    .all(leadId) as FollowupRow[];
  const events: LeadTimelineEvent[] = [];

  for (const followup of followups) {
    events.push(
      event(
        `followup:${followup.id}:created`,
        leadId,
        "followup_created",
        `Follow-up #${followup.followup_number} creato`,
        `due ${followup.due_at} · status ${followup.status}`,
        followup.created_at,
        "derived",
        { followupId: followup.id, messageId: followup.message_id, dueAt: followup.due_at, status: followup.status }
      )
    );
    if (followup.status === "sent" && followup.sent_at) {
      events.push(
        event(
          `followup:${followup.id}:sent`,
          leadId,
          "followup_sent",
          `Follow-up #${followup.followup_number} inviato`,
          `status ${followup.status}`,
          followup.sent_at,
          "derived",
          { followupId: followup.id, messageId: followup.message_id }
        )
      );
    }
  }

  return events;
}

function replyEvents(leadId: number) {
  const replies = getDb()
    .prepare("SELECT * FROM replies WHERE lead_id = ? ORDER BY created_at ASC, id ASC")
    .all(leadId) as ReplyRow[];

  return replies.map((reply) =>
    event(
      `reply:${reply.id}`,
      leadId,
      "reply",
      "Risposta ricevuta",
      [`${reply.category} · priorità ${reply.priority}`, compact(reply.incoming_text, 220), reply.suggested_action ? `next step: ${compact(reply.suggested_action, 160)}` : null]
        .filter(Boolean)
        .join(" · "),
      reply.created_at,
      "derived",
      {
        replyId: reply.id,
        channel: reply.channel,
        category: reply.category,
        priority: reply.priority,
        status: reply.status,
        suggestedAction: reply.suggested_action,
        preparedReply: reply.prepared_reply
      }
    )
  );
}

function callPrepEvents(leadId: number) {
  const preps = getDb()
    .prepare("SELECT * FROM call_preps WHERE lead_id = ? ORDER BY created_at ASC, id ASC")
    .all(leadId) as CallPrepRow[];

  return preps.map((prep) =>
    event(
      `call-prep:${prep.id}`,
      leadId,
      "call_prep",
      "Call prep disponibile",
      `Scheda preparazione call · status ${prep.status}`,
      prep.created_at,
      "derived",
      { callPrepId: prep.id, status: prep.status }
    )
  );
}

function proposalEvents(leadId: number) {
  const proposals = getDb()
    .prepare("SELECT * FROM proposals WHERE lead_id = ? ORDER BY created_at ASC, id ASC")
    .all(leadId) as ProposalRow[];

  return proposals.map((proposal) =>
    event(
      `proposal:${proposal.id}`,
      leadId,
      "proposal",
      "Proposta disponibile",
      `Setup ${proposal.setup_price} · canone ${proposal.monthly_fee} · status ${proposal.status}`,
      proposal.created_at,
      "derived",
      { proposalId: proposal.id, setupPrice: proposal.setup_price, monthlyFee: proposal.monthly_fee, status: proposal.status }
    )
  );
}

export function getLeadTimeline(leadId: number) {
  const lead = getDb().prepare("SELECT * FROM leads WHERE id = ?").get(leadId) as LeadRow | undefined;
  if (!lead) return null;

  const storedEvents = explicitEvents(leadId);
  const hasStoredDiscovery = storedEvents.some((item) => item.type === "discovery");
  const timeline: LeadTimelineEvent[] = [...storedEvents];

  if (!hasStoredDiscovery) {
    timeline.push(
      event(
        `lead:${lead.id}:discovery`,
        lead.id,
        "discovery",
        "Discovery",
        [`fonte ${lead.source_url || "pubblica"}`, compact(lead.public_text, 220)].filter(Boolean).join(" · "),
        lead.created_at,
        "derived",
        { campaignId: lead.campaign_id, sourceUrl: lead.source_url }
      )
    );
  }

  timeline.push(
    event(
      `lead:${lead.id}:score-current`,
      lead.id,
      "score_current",
      "Score attuale",
      [`${lead.score}/10`, lead.best_channel ? `canale ${lead.best_channel}` : null, compact(lead.score_reason, 220)].filter(Boolean).join(" · "),
      lead.updated_at || lead.created_at,
      "derived",
      { score: lead.score, bestChannel: lead.best_channel }
    )
  );

  timeline.push(
    ...messageEvents(leadId),
    ...outreachEvents(leadId),
    ...followupEvents(leadId),
    ...replyEvents(leadId),
    ...callPrepEvents(leadId),
    ...proposalEvents(leadId)
  );

  return timeline.sort((a, b) => {
    const byDate = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (byDate !== 0) return byDate;
    return a.id.localeCompare(b.id);
  });
}
