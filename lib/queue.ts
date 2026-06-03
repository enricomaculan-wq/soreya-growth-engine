import type { LeadRow, MessageRow } from "./db";
import { applyAutoApprovalForCampaign } from "./automation";
import { getDb, nowIso } from "./db";
import { localIsoDate } from "./dates";
import { dedupeDatabase } from "./dedupe";
import { markFollowupSent, runFollowupAutomation, scheduleFollowupOne } from "./followup-automation";
import { buildOutreachOpen } from "./outreach";
import { formatItalianPhoneForDisplay } from "./phone";
import { getAutomationSettings, type AutomationSettings } from "./settings";
import { checkLeadSuppression, refreshSuppressionFromLeads, syncSuppressionForLeadId } from "./suppression";
import { logLeadStatusChange } from "./timeline";
import { balanceCandidatesAcrossCampaigns } from "./queue/balance";
import type { DailyCandidate } from "./queue/types";

export type QueueItemType = "initial" | "followup";

export type QueueItem = {
  id: string;
  type: QueueItemType;
  lead_id: number;
  message_id: number;
  followup_id: number | null;
  company_name: string;
  score: number;
  reason: string | null;
  score_breakdown: string | null;
  channel: string;
  contact: string | null;
  subject: string | null;
  body: string;
  followup_body: string | null;
  source_url: string | null;
  website: string | null;
  whatsapp: string | null;
  email: string | null;
  instagram: string | null;
  status: string;
  due_at: string | null;
};

export type DailyQueueItem = QueueItem & {
  daily_queue_id: number;
  queue_date: string;
  position: number;
  queue_status: string;
  item_type: QueueItemType;
  campaign_id?: number;
  campaign_sector?: string | null;
};

export type DailyQueueState = {
  queue_date: string;
  total: number;
  pending: number;
  completed: number;
  progress_current: number;
  warnings: string[];
  safety: DailySafetySummary;
  items: DailyQueueItem[];
  current: DailyQueueItem | null;
};

export type DailySafetySummary = {
  limits: Record<"whatsapp" | "email" | "instagram", number>;
  selected: Record<"whatsapp" | "email" | "instagram", number>;
  skipped: Record<"whatsapp" | "email" | "instagram", number>;
  overrideRequired: boolean;
  overrideUsed: boolean;
  cooldown_after_batch: number;
};

function todayIsoDate() {
  return localIsoDate();
}

function contactForChannel(item: Pick<QueueItem, "channel" | "whatsapp" | "email" | "instagram">) {
  if (item.channel === "whatsapp") return item.whatsapp;
  if (item.channel === "email") return item.email;
  if (item.channel === "instagram") return item.instagram;
  return null;
}

function channelPriority(channel: string | null | undefined) {
  if (channel === "email") return 1;
  if (channel === "whatsapp") return 2;
  if (channel === "instagram") return 3;
  return 9;
}

function trackedChannel(channel: string | null | undefined): "whatsapp" | "email" | "instagram" | null {
  if (channel === "whatsapp" || channel === "email" || channel === "instagram") return channel;
  return null;
}

function safetyLimits(settings: AutomationSettings) {
  return {
    whatsapp: settings.max_whatsapp_per_day,
    email: settings.max_email_per_day,
    instagram: settings.max_instagram_per_day
  };
}

function emptySafety(settings = getAutomationSettings(), overrideUsed = false): DailySafetySummary {
  return {
    limits: safetyLimits(settings),
    selected: { whatsapp: 0, email: 0, instagram: 0 },
    skipped: { whatsapp: 0, email: 0, instagram: 0 },
    overrideRequired: false,
    overrideUsed,
    cooldown_after_batch: settings.cooldown_after_batch
  };
}

function dailyContactForChannel(item: Pick<DailyQueueItem, "channel" | "whatsapp" | "email" | "instagram">) {
  if (item.channel === "whatsapp") return item.whatsapp;
  if (item.channel === "email") return item.email;
  if (item.channel === "instagram") return item.instagram;
  return null;
}

function readyItems(limit = 50): QueueItem[] {
  return getDb()
    .prepare(
      `WITH latest_messages AS (
        SELECT messages.*,
               row_number() OVER (
                 PARTITION BY messages.lead_id
                 ORDER BY messages.updated_at DESC, messages.id DESC
               ) AS rn
        FROM messages
      )
      SELECT
        'initial:' || leads.id AS id,
        'initial' AS type,
        leads.id AS lead_id,
        latest_messages.id AS message_id,
        NULL AS followup_id,
        leads.company_name,
        leads.score,
        leads.score_reason AS reason,
        leads.score_breakdown,
        latest_messages.channel,
        latest_messages.subject,
        latest_messages.body,
        latest_messages.followup_body,
        leads.source_url,
        leads.website,
        leads.whatsapp,
        leads.email,
        leads.instagram,
        leads.status,
        NULL AS due_at
      FROM leads
      JOIN latest_messages ON latest_messages.lead_id = leads.id AND latest_messages.rn = 1
      WHERE leads.status IN ('ready_to_contact', 'ready_to_send')
        AND leads.merged_into_lead_id IS NULL
        AND leads.status NOT IN ('duplicate', 'merged', 'invalid', 'do_not_contact')
        AND latest_messages.status NOT IN ('sent', 'rejected')
        AND latest_messages.channel IN ('whatsapp', 'email', 'instagram')
        AND (
          (latest_messages.channel = 'whatsapp' AND leads.whatsapp IS NOT NULL)
          OR (latest_messages.channel = 'email' AND leads.email IS NOT NULL)
          OR (latest_messages.channel = 'instagram' AND leads.instagram IS NOT NULL)
        )
      ORDER BY
        CASE latest_messages.channel
          WHEN 'email' THEN 1
          WHEN 'whatsapp' THEN 2
          WHEN 'instagram' THEN 3
          ELSE 9
        END,
        leads.score DESC,
        leads.updated_at DESC
      LIMIT ?`
    )
    .all(limit)
    .map((item) => ({ ...(item as QueueItem), contact: contactForChannel(item as QueueItem) }))
    .filter(
      (item) =>
        !checkLeadSuppression(
          { ...item, id: item.lead_id },
          { ignoreLeadId: item.lead_id, includeDuplicates: true, duplicateMode: "lower_id" }
        ).suppressed
    );
}

function followupItems(limit = 50): QueueItem[] {
  return getDb()
    .prepare(
      `SELECT
        'followup:' || followups.id AS id,
        'followup' AS type,
        leads.id AS lead_id,
        messages.id AS message_id,
        followups.id AS followup_id,
        leads.company_name,
        leads.score,
        leads.score_reason AS reason,
        leads.score_breakdown,
        messages.channel,
        messages.subject,
        coalesce(messages.followup_body, messages.body) AS body,
        messages.followup_body,
        leads.source_url,
        leads.website,
        leads.whatsapp,
        leads.email,
        leads.instagram,
        followups.status,
        followups.due_at
      FROM followups
      JOIN leads ON leads.id = followups.lead_id
      JOIN messages ON messages.id = followups.message_id
      WHERE followups.status = 'due'
        AND followups.due_at <= ?
        AND leads.status IN ('contacted', 'sent', 'follow_up')
      ORDER BY followups.due_at ASC
      LIMIT ?`
    )
    .all(nowIso(), limit)
    .map((item) => ({ ...(item as QueueItem), contact: contactForChannel(item as QueueItem) }));
}

export function getQueueState() {
  const db = getDb();
  runFollowupAutomation();
  const ready_to_send = (
    db.prepare("SELECT COUNT(*) AS c FROM leads WHERE status IN ('ready_to_contact', 'ready_to_send') AND merged_into_lead_id IS NULL").get() as { c: number }
  ).c;
  const needs_review = (db.prepare("SELECT COUNT(*) AS c FROM leads WHERE status = 'needs_review'").get() as { c: number }).c;
  const followups_due = (
    db.prepare(
      `SELECT COUNT(*) AS c
       FROM followups
       JOIN leads ON leads.id = followups.lead_id
       WHERE followups.status = 'due' AND followups.due_at <= ? AND leads.status IN ('contacted', 'sent', 'follow_up')`
    ).get(nowIso()) as { c: number }
  ).c;
  const items = [...followupItems(25), ...readyItems(25)];

  return {
    totals: {
      ready_to_send,
      needs_review,
      followups_due
    },
    items,
    current: items[0] || null
  };
}

function logQueueOutreach(item: QueueItem, status: string) {
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO outreach_logs (lead_id, message_id, channel, contact, status, opened_at, sent_at, message_text, note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      item.lead_id,
      item.message_id,
      item.channel,
      item.contact,
      status,
      status === "opened" ? now : null,
      status === "sent" ? now : null,
      item.body || null,
      null,
      now,
      now
    );
}

function getQueueItem(type: QueueItemType, leadId: number, followupId?: number | null) {
  const items = type === "followup" ? followupItems(500) : readyItems(500);
  return items.find((item) => item.lead_id === leadId && (type === "initial" || item.followup_id === followupId)) || null;
}

export function openQueueItem(type: QueueItemType, leadId: number, followupId?: number | null) {
  const item = getQueueItem(type, leadId, followupId);
  if (!item) throw new Error("Elemento queue non trovato");

  const db = getDb();
  const lead = db.prepare("SELECT * FROM leads WHERE id = ?").get(item.lead_id) as LeadRow;
  const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(item.message_id) as MessageRow;
  const messageForOpen: MessageRow = item.type === "followup" ? { ...message, body: item.body } : message;
  const result = buildOutreachOpen(lead, messageForOpen, item.channel);

  logQueueOutreach(item, "opened");
  if (item.type === "initial") {
    const changedAt = nowIso();
    db.prepare("UPDATE leads SET status = 'opened', updated_at = ? WHERE id = ? AND status NOT IN ('sent', 'contacted')").run(changedAt, item.lead_id);
    if (!["sent", "contacted"].includes(lead.status)) logLeadStatusChange(item.lead_id, lead.status, "opened", changedAt, "Canale aperto dalla queue.");
  }

  return {
    ...result,
    item,
    safety: "Apertura assistita: il sistema compila il canale, ma non invia mai il messaggio."
  };
}

export function updateQueueItem(type: QueueItemType, leadId: number, action: "sent" | "skipped" | "rejected" | "opened_not_sent", followupId?: number | null) {
  const db = getDb();
  const item =
    getQueueItem(type, leadId, followupId) ||
    (db
      .prepare(
        `SELECT
          ? AS id,
          ? AS type,
          leads.id AS lead_id,
          messages.id AS message_id,
          ? AS followup_id,
          leads.company_name,
          leads.score,
          leads.score_reason AS reason,
          leads.score_breakdown,
          messages.channel,
          messages.subject,
          messages.body,
          messages.followup_body,
          leads.source_url,
          leads.website,
          leads.whatsapp,
          leads.email,
          leads.instagram,
          leads.status,
          NULL AS due_at
        FROM leads
        JOIN messages ON messages.lead_id = leads.id
        WHERE leads.id = ?
        ORDER BY messages.updated_at DESC, messages.id DESC
        LIMIT 1`
      )
      .get(`${type}:${followupId || leadId}`, type, followupId || null, leadId) as QueueItem | undefined);

  if (!item) throw new Error("Elemento queue non trovato");
  item.contact = contactForChannel(item);
  const previousStatus = (db.prepare("SELECT status FROM leads WHERE id = ?").get(item.lead_id) as { status: string } | undefined)?.status || item.status;

  if (item.type === "followup") {
    if (action === "sent") {
      markFollowupSent(Number(item.followup_id));
      logQueueOutreach(item, "sent");
    } else if (action === "rejected") {
      const changedAt = nowIso();
      db.prepare("UPDATE followups SET status = 'skipped' WHERE id = ?").run(item.followup_id);
      db.prepare("UPDATE leads SET status = 'rejected', updated_at = ? WHERE id = ?").run(changedAt, item.lead_id);
      logLeadStatusChange(item.lead_id, previousStatus, "rejected", changedAt, "Follow-up rifiutato dalla queue.");
      syncSuppressionForLeadId(item.lead_id);
    } else {
      db.prepare("UPDATE followups SET status = 'skipped' WHERE id = ?").run(item.followup_id);
    }
    return { ok: true };
  }

  if (action === "sent") {
    const changedAt = nowIso();
    db.prepare("UPDATE leads SET status = 'contacted', updated_at = ? WHERE id = ?").run(changedAt, item.lead_id);
    db.prepare("UPDATE messages SET status = 'sent', updated_at = ? WHERE id = ?").run(changedAt, item.message_id);
    logLeadStatusChange(item.lead_id, previousStatus, "contacted", changedAt, "Messaggio segnato inviato manualmente dalla queue.");
    logQueueOutreach(item, "sent");
    scheduleFollowupOne(item.lead_id, item.message_id);
  } else if (action === "skipped") {
    const changedAt = nowIso();
    db.prepare("UPDATE leads SET status = 'skipped', updated_at = ? WHERE id = ?").run(changedAt, item.lead_id);
    logLeadStatusChange(item.lead_id, previousStatus, "skipped", changedAt, "Lead saltato dalla queue.");
  } else if (action === "rejected") {
    const changedAt = nowIso();
    db.prepare("UPDATE leads SET status = 'rejected', updated_at = ? WHERE id = ?").run(changedAt, item.lead_id);
    logLeadStatusChange(item.lead_id, previousStatus, "rejected", changedAt, "Lead rifiutato dalla queue.");
    syncSuppressionForLeadId(item.lead_id);
  } else {
    const changedAt = nowIso();
    db.prepare("UPDATE leads SET status = 'opened_not_sent', updated_at = ? WHERE id = ?").run(changedAt, item.lead_id);
    logLeadStatusChange(item.lead_id, previousStatus, "opened_not_sent", changedAt, "Canale aperto, invio non confermato.");
    logQueueOutreach(item, "opened_not_sent");
  }

  return { ok: true };
}

function followupCandidatesForDailyQueue(limit: number): DailyCandidate[] {
  if (limit <= 0) return [];
  return getDb()
    .prepare(
      `SELECT
        'followup' AS item_type,
        leads.campaign_id,
        leads.id AS lead_id,
        messages.id AS message_id,
        followups.id AS followup_id,
        leads.company_name,
        leads.score,
        messages.channel,
        followups.due_at AS updated_at,
        leads.website,
        leads.whatsapp,
        leads.email,
        leads.instagram,
        leads.source_url,
        leads.public_text
      FROM followups
      JOIN leads ON leads.id = followups.lead_id
      JOIN messages ON messages.id = followups.message_id
      WHERE followups.status = 'due'
        AND followups.due_at <= ?
        AND leads.status IN ('contacted', 'sent', 'follow_up')
        AND leads.merged_into_lead_id IS NULL
      ORDER BY followups.due_at ASC, leads.score DESC
      LIMIT ?`
    )
    .all(nowIso(), limit) as DailyCandidate[];
}

function applyDailySafetyLimits(candidates: DailyCandidate[], settings: AutomationSettings, overrideSafety: boolean) {
  const safety = emptySafety(settings, overrideSafety);
  const selected: DailyCandidate[] = [];

  for (const candidate of candidates) {
    const channel = trackedChannel(candidate.channel);
    if (!channel) {
      selected.push(candidate);
      continue;
    }

    if (!overrideSafety && safety.selected[channel] >= safety.limits[channel]) {
      safety.skipped[channel] += 1;
      safety.overrideRequired = true;
      continue;
    }

    safety.selected[channel] += 1;
    selected.push(candidate);
  }

  const warnings = (Object.keys(safety.skipped) as Array<keyof typeof safety.skipped>)
    .filter((channel) => safety.skipped[channel] > 0)
    .map(
      (channel) =>
        `Limite ${channel} raggiunto (${safety.limits[channel]}/giorno): ${safety.skipped[channel]} lead esclusi dalla daily queue. Conferma manualmente per superarli.`
    );

  if (overrideSafety) {
    const exceeded = (Object.keys(safety.selected) as Array<keyof typeof safety.selected>).filter(
      (channel) => safety.selected[channel] > safety.limits[channel]
    );
    for (const channel of exceeded) {
      warnings.push(`Override manuale attivo: ${safety.selected[channel]} ${channel} inseriti oltre il limite ${safety.limits[channel]}.`);
    }
  }

  if (selected.length > settings.cooldown_after_batch) {
    warnings.push(`Cooldown consigliato: fai una pausa ogni ${settings.cooldown_after_batch} aperture assistite.`);
  }

  return { selected, warnings, safety };
}

function dailyCandidatesForCampaign(campaignId: number, limit: number) {
  return getDb()
    .prepare(
      `WITH latest_messages AS (
        SELECT messages.*,
               row_number() OVER (
                 PARTITION BY messages.lead_id
                 ORDER BY messages.updated_at DESC, messages.id DESC
               ) AS rn
        FROM messages
      )
      SELECT
        'initial' AS item_type,
        leads.campaign_id,
        leads.id AS lead_id,
        latest_messages.id AS message_id,
        NULL AS followup_id,
        leads.company_name,
        leads.score,
        latest_messages.channel,
        leads.updated_at,
        leads.website,
        leads.whatsapp,
        leads.email,
        leads.instagram,
        leads.source_url,
        leads.public_text
      FROM leads
      JOIN campaigns ON campaigns.id = leads.campaign_id
      JOIN latest_messages ON latest_messages.lead_id = leads.id AND latest_messages.rn = 1
      WHERE campaigns.id = ?
        AND campaigns.status = 'active'
        AND leads.status IN ('ready_to_contact', 'ready_to_send')
        AND leads.merged_into_lead_id IS NULL
        AND leads.score >= campaigns.min_score
        AND latest_messages.channel IN ('whatsapp', 'email', 'instagram')
        AND latest_messages.status NOT IN ('sent', 'rejected')
        AND (
          (latest_messages.channel = 'whatsapp' AND leads.whatsapp IS NOT NULL)
          OR (latest_messages.channel = 'email' AND leads.email IS NOT NULL)
          OR (latest_messages.channel = 'instagram' AND leads.instagram IS NOT NULL)
        )
      ORDER BY
        CASE latest_messages.channel
          WHEN 'email' THEN 1
          WHEN 'whatsapp' THEN 2
          WHEN 'instagram' THEN 3
          ELSE 9
        END,
        leads.score DESC,
        leads.updated_at DESC
      LIMIT ?`
    )
    .all(campaignId, limit) as DailyCandidate[];
}

export function prepareDailySendingQueue(date = todayIsoDate(), force = false, overrideSafety = false, campaignId?: number) {
  const db = getDb();
  runFollowupAutomation();
  refreshSuppressionFromLeads();
  refreshLeadReadinessForQueue(campaignId);
  const existing = campaignId
    ? (db.prepare("SELECT COUNT(*) AS c FROM daily_sending_queue WHERE queue_date = ? AND campaign_id = ?").get(date, campaignId) as { c: number }).c
    : (db.prepare("SELECT COUNT(*) AS c FROM daily_sending_queue WHERE queue_date = ?").get(date) as { c: number }).c;
  if (existing > 0 && !force) {
    return getTodayQueueState(date);
  }

  dedupeDatabase();
  if (force && campaignId) db.prepare("DELETE FROM daily_sending_queue WHERE queue_date = ? AND campaign_id = ?").run(date, campaignId);
  else if (force) db.prepare("DELETE FROM daily_sending_queue WHERE queue_date = ?").run(date);

  const settings = getAutomationSettings();
  const campaigns = campaignId
    ? (db.prepare("SELECT id FROM campaigns WHERE id = ? AND status = 'active' ORDER BY id ASC").all(campaignId) as Array<{ id: number }>)
    : (db.prepare("SELECT id FROM campaigns WHERE status = 'active' ORDER BY id ASC").all() as Array<{ id: number }>);
  const outboundCandidates = campaigns
    .flatMap((campaign) => {
      const row = db.prepare("SELECT daily_outreach_limit FROM campaigns WHERE id = ?").get(campaign.id) as { daily_outreach_limit?: number } | undefined;
      return dailyCandidatesForCampaign(campaign.id, row?.daily_outreach_limit || settings.max_daily_ready_per_campaign);
    })
    .filter(
      (candidate) =>
        !checkLeadSuppression(candidate, {
          ignoreLeadId: candidate.lead_id,
          includeDuplicates: true,
          includeRecentContact: true,
          duplicateMode: "lower_id"
        }).suppressed
    );
  const followupLimit = Number(process.env.QUEUE_MAX_FOLLOWUPS_PER_DAY || 10);
  const followupCandidates = followupCandidatesForDailyQueue(followupLimit).filter(
    (candidate) =>
      !checkLeadSuppression(candidate, {
        ignoreLeadId: candidate.lead_id,
        includeDuplicates: true,
        includeRecentContact: true,
        duplicateMode: "lower_id"
      }).suppressed
  );

  const seen = new Set<string>();
  const uniqueOutbound = [...outboundCandidates, ...followupCandidates]
    .filter((candidate) => {
      const key = `${candidate.item_type}:${candidate.lead_id}:${candidate.message_id}:${candidate.followup_id || 0}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  const unique = balanceCandidatesAcrossCampaigns(uniqueOutbound);
  const limited = applyDailySafetyLimits(unique, settings, overrideSafety);
  if (unique.length === 0) {
    limited.warnings.push("Nessun lead disponibile per la coda di oggi: servono lead ready_to_contact con bozza draft, canale valido e nessun contatto già effettuato.");
  }

  const insert = db.prepare(
    `INSERT OR IGNORE INTO daily_sending_queue
      (queue_date, campaign_id, lead_id, message_id, item_type, followup_id, position, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  );
  const now = nowIso();
  const positionOffset = campaignId
    ? (db.prepare("SELECT coalesce(max(position), 0) AS c FROM daily_sending_queue WHERE queue_date = ?").get(date) as { c: number }).c
    : 0;
  const run = db.transaction(() => {
    limited.selected.forEach((candidate, index) => {
      insert.run(
        date,
        candidate.campaign_id,
        candidate.lead_id,
        candidate.message_id,
        candidate.item_type,
        candidate.followup_id,
        positionOffset + index + 1,
        now,
        now
      );
    });
  });
  run();

  return buildTodayQueueState(date, limited.warnings, limited.safety);
}

function dailyItems(date: string): DailyQueueItem[] {
  return getDb()
    .prepare(
      `SELECT
        daily_sending_queue.id AS daily_queue_id,
        daily_sending_queue.queue_date,
        daily_sending_queue.position,
        daily_sending_queue.status AS queue_status,
        daily_sending_queue.item_type,
        daily_sending_queue.item_type || ':' || coalesce(daily_sending_queue.followup_id, leads.id) AS id,
        daily_sending_queue.item_type AS type,
        leads.id AS lead_id,
        messages.id AS message_id,
        daily_sending_queue.followup_id AS followup_id,
        leads.company_name,
        leads.score,
        leads.score_reason AS reason,
        leads.score_breakdown,
        messages.channel,
        messages.subject,
        CASE
          WHEN daily_sending_queue.item_type = 'followup' THEN coalesce(messages.followup_body, messages.body)
          ELSE messages.body
        END AS body,
        messages.followup_body,
        leads.source_url,
        leads.website,
        leads.whatsapp,
        leads.email,
        leads.instagram,
        leads.status,
        NULL AS due_at,
        leads.campaign_id,
        campaigns.sector AS campaign_sector
      FROM daily_sending_queue
      JOIN leads ON leads.id = daily_sending_queue.lead_id
      JOIN campaigns ON campaigns.id = leads.campaign_id
      JOIN messages ON messages.id = daily_sending_queue.message_id
      LEFT JOIN followups ON followups.id = daily_sending_queue.followup_id
      WHERE daily_sending_queue.queue_date = ?
      ORDER BY daily_sending_queue.position ASC`
    )
    .all(date)
    .map((item) => ({ ...(item as DailyQueueItem), contact: dailyContactForChannel(item as DailyQueueItem) }));
}

function safetyFromItems(items: DailyQueueItem[]) {
  const settings = getAutomationSettings();
  const safety = emptySafety(settings, false);
  for (const item of items) {
    const channel = trackedChannel(item.channel);
    if (channel) safety.selected[channel] += 1;
  }
  safety.overrideRequired = (Object.keys(safety.selected) as Array<keyof typeof safety.selected>).some(
    (channel) => safety.selected[channel] > safety.limits[channel]
  );
  return safety;
}

function buildTodayQueueState(date: string, warnings: string[] = [], safety?: DailySafetySummary): DailyQueueState {
  const items = dailyItems(date);
  const pendingItems = items.filter((item) => item.queue_status === "pending");
  const completed = items.length - pendingItems.length;
  const currentSafety = safety || safetyFromItems(items);

  return {
    queue_date: date,
    total: items.length,
    pending: pendingItems.length,
    completed,
    progress_current: completed,
    warnings,
    safety: currentSafety,
    items: pendingItems,
    current: pendingItems[0] || null
  };
}

function refreshLeadReadinessForQueue(campaignId?: number) {
  const db = getDb();
  const campaigns = campaignId
    ? (db.prepare("SELECT id FROM campaigns WHERE id = ? AND status = 'active'").all(campaignId) as Array<{ id: number }>)
    : (db.prepare("SELECT id FROM campaigns WHERE status = 'active'").all() as Array<{ id: number }>);

  for (const campaign of campaigns) {
    applyAutoApprovalForCampaign(campaign.id);
  }
}

function emptyQueueWarnings(date: string) {
  const db = getDb();
  const warnings: string[] = [];
  const previousQueue = db
    .prepare(
      `SELECT queue_date, COUNT(*) AS c
       FROM daily_sending_queue
       WHERE queue_date < ?
       GROUP BY queue_date
       ORDER BY queue_date DESC
       LIMIT 1`
    )
    .get(date) as { queue_date: string; c: number } | undefined;
  const qualified = (
    db.prepare("SELECT COUNT(*) AS c FROM leads WHERE status = 'qualified' AND merged_into_lead_id IS NULL").get() as { c: number }
  ).c;
  const needsReview = (
    db.prepare("SELECT COUNT(*) AS c FROM leads WHERE status = 'needs_review' AND merged_into_lead_id IS NULL").get() as { c: number }
  ).c;

  if (previousQueue) {
    warnings.push(
      `Esiste una coda precedente del ${previousQueue.queue_date} (${previousQueue.c} elementi): prepara quella di oggi o archivia la precedente.`
    );
  }
  if (qualified > 0) warnings.push(`${qualified} lead qualificati hanno bisogno di una bozza valida prima di entrare in Today Queue.`);
  if (needsReview > 0) warnings.push(`${needsReview} lead sono ancora in needs_review: controlla dati dubbi o rigenera bozze bloccate.`);

  return warnings;
}

export function getTodayQueueState(date = todayIsoDate()): DailyQueueState {
  const db = getDb();
  const total = (db.prepare("SELECT COUNT(*) AS c FROM daily_sending_queue WHERE queue_date = ?").get(date) as { c: number }).c;
  if (total === 0) {
    return buildTodayQueueState(date, emptyQueueWarnings(date));
  }

  return buildTodayQueueState(date);
}

function getDailyQueueItem(dailyQueueId: number) {
  const row = getDb()
    .prepare("SELECT queue_date FROM daily_sending_queue WHERE id = ?")
    .get(dailyQueueId) as { queue_date: string } | undefined;
  if (!row) return null;
  return dailyItems(row.queue_date).find((item) => item.daily_queue_id === dailyQueueId) || null;
}

export function openDailyQueueItem(dailyQueueId: number) {
  const item = getDailyQueueItem(dailyQueueId);
  if (!item || item.queue_status !== "pending") throw new Error("Elemento daily queue non trovato");

  const db = getDb();
  const lead = db.prepare("SELECT * FROM leads WHERE id = ?").get(item.lead_id) as LeadRow;
  const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(item.message_id) as MessageRow;
  const messageForOpen: MessageRow = item.type === "followup" ? { ...message, body: item.body } : message;
  const result = buildOutreachOpen(lead, messageForOpen, item.channel);

  logQueueOutreach(item, "opened");
  if (item.type === "initial") {
    const changedAt = nowIso();
    db.prepare("UPDATE leads SET status = 'opened', updated_at = ? WHERE id = ? AND status NOT IN ('sent', 'contacted')").run(changedAt, item.lead_id);
    if (!["sent", "contacted"].includes(lead.status)) logLeadStatusChange(item.lead_id, lead.status, "opened", changedAt, "Canale aperto dalla daily queue.");
  }

  return {
    ...result,
    item,
    safety: "Apertura assistita: il sistema compila il canale, ma non invia mai il messaggio."
  };
}

export function updateDailyQueueItem(dailyQueueId: number, action: "sent" | "skipped" | "rejected" | "opened_not_sent") {
  const db = getDb();
  const item = getDailyQueueItem(dailyQueueId);
  if (!item) throw new Error("Elemento daily queue non trovato");
  const now = nowIso();
  const previousStatus = (db.prepare("SELECT status FROM leads WHERE id = ?").get(item.lead_id) as { status: string } | undefined)?.status || item.status;

  if (item.type === "followup") {
    if (action === "sent") {
      db.prepare("UPDATE daily_sending_queue SET status = 'sent', updated_at = ? WHERE id = ?").run(now, dailyQueueId);
      markFollowupSent(Number(item.followup_id));
      logQueueOutreach(item, "sent");
    } else if (action === "skipped") {
      db.prepare("UPDATE daily_sending_queue SET status = 'skipped', updated_at = ? WHERE id = ?").run(now, dailyQueueId);
      db.prepare("UPDATE followups SET status = 'skipped' WHERE id = ?").run(item.followup_id);
    } else {
      db.prepare("UPDATE daily_sending_queue SET status = 'rejected', updated_at = ? WHERE id = ?").run(now, dailyQueueId);
      db.prepare("UPDATE followups SET status = 'skipped' WHERE id = ?").run(item.followup_id);
      db.prepare("UPDATE leads SET status = 'rejected', updated_at = ? WHERE id = ?").run(now, item.lead_id);
      logLeadStatusChange(item.lead_id, previousStatus, "rejected", now, "Follow-up rifiutato dalla daily queue.");
      syncSuppressionForLeadId(item.lead_id);
    }
    return { ok: true };
  }

  if (action === "sent") {
    db.prepare("UPDATE daily_sending_queue SET status = 'sent', updated_at = ? WHERE id = ?").run(now, dailyQueueId);
    db.prepare("UPDATE leads SET status = 'contacted', updated_at = ? WHERE id = ?").run(now, item.lead_id);
    db.prepare("UPDATE messages SET status = 'sent', updated_at = ? WHERE id = ?").run(now, item.message_id);
    logLeadStatusChange(item.lead_id, previousStatus, "contacted", now, "Messaggio segnato inviato manualmente dalla daily queue.");
    logQueueOutreach(item, "sent");
    scheduleFollowupOne(item.lead_id, item.message_id, now);
  } else if (action === "opened_not_sent") {
    db.prepare("UPDATE leads SET status = 'opened_not_sent', updated_at = ? WHERE id = ?").run(now, item.lead_id);
    logLeadStatusChange(item.lead_id, previousStatus, "opened_not_sent", now, "Canale aperto, invio non confermato.");
    logQueueOutreach(item, "opened_not_sent");
  } else if (action === "skipped") {
    db.prepare("UPDATE daily_sending_queue SET status = 'skipped', updated_at = ? WHERE id = ?").run(now, dailyQueueId);
    db.prepare("UPDATE leads SET status = 'skipped', updated_at = ? WHERE id = ?").run(now, item.lead_id);
    logLeadStatusChange(item.lead_id, previousStatus, "skipped", now, "Lead saltato dalla daily queue.");
  } else {
    db.prepare("UPDATE daily_sending_queue SET status = 'rejected', updated_at = ? WHERE id = ?").run(now, dailyQueueId);
    db.prepare("UPDATE leads SET status = 'rejected', updated_at = ? WHERE id = ?").run(now, item.lead_id);
    logLeadStatusChange(item.lead_id, previousStatus, "rejected", now, "Lead rifiutato dalla daily queue.");
    syncSuppressionForLeadId(item.lead_id);
  }

  return { ok: true };
}

export function markDailyQueueSentAndGetState(dailyQueueId: number, date?: string) {
  updateDailyQueueItem(dailyQueueId, "sent");
  return getTodayQueueState(date);
}

export function exportTodayQueueSession(date?: string) {
  const state = getTodayQueueState(date);
  const pending = state.items.filter((item) => item.queue_status === "pending");
  const lines = pending.map((item, index) => {
    const contact =
      item.channel === "whatsapp" && item.whatsapp
        ? formatItalianPhoneForDisplay(item.whatsapp)
        : item.contact || item.email || item.instagram || "n/d";
    return [
      `${index + 1}. ${item.company_name}`,
      `   Canale: ${item.channel}`,
      `   Contatto: ${contact}`,
      item.instagram ? `   Instagram: ${item.instagram}` : null,
      `   Score: ${item.score}`
    ]
      .filter(Boolean)
      .join("\n");
  });

  const header = `Sessione invio Soreya — ${state.queue_date}\n${pending.length} contatti da inviare`;
  return {
    queue_date: state.queue_date,
    count: pending.length,
    text: lines.length ? `${header}\n\n${lines.join("\n\n")}` : header
  };
}
