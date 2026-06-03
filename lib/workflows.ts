import type { CampaignRow, LeadRow, MessageRow, NightlyRunRow } from "./db";
import { getDb, nowIso } from "./db";
import { localIsoDate } from "./dates";
import { discoverLeadsForCampaign, type DiscoveredLead, type DiscoveryMode } from "./serpapi";
import { discoveryProviderName } from "./discovery/places-provider";
import { pickCampaignForDiscovery } from "./discovery/campaign-rotation";
import {
  extractValidWhatsappFromText,
  isDirectWebsiteUrl,
  isValidEmail,
  isValidInstagram,
  isValidWhatsapp,
  normalizeItalianPhone,
  pickBestChannel,
  scoreLead
} from "./scoring";
import { generateMessagesForLead, validateOutboundMessage, validateSendableDraftMessage } from "./messages";
import { normalizeMessageVariantId, variantForNewOrExistingMessage, type MessageVariantId } from "./message-variants";
import { writeDailyReport } from "./report";
import { writeMorningDigest, morningDigestSummaryLine } from "./digest/morning-digest";
import { dedupeDatabase, dedupeMessagesForLead, normalizeCompanyNameForDedupe, businessStemsFromLead, type DedupeSummary } from "./dedupe";
import { enrichExistingLeadContacts, enrichLeadBeforeDrafts, leadNeedsBacklogEnrichment, leadNeedsPreDraftEnrichment } from "./lead-enrichment";
import { resetSerpBudget, serpBudgetInitial, serpBudgetRemaining } from "./serp-budget";
import { applyAutoApprovalForCampaign, applyAutoApprovalForLead } from "./automation";
import { prepareDailySendingQueue } from "./queue";
import { runFollowupAutomation } from "./followup-automation";
import { checkLeadSuppression, refreshSuppressionFromLeads, syncSuppressionForLead, syncSuppressionForLeadId } from "./suppression";
import { asText } from "./text";
import { logLeadEvent, logLeadScoreChange, logLeadStatusChange } from "./timeline";

export type DiscoverySummary = {
  campaignId: number;
  found: number;
  created: number;
  deduped: number;
  leadsFound: number;
  candidatesSavedToCrm: number;
  qualified: number;
  readyToContact: number;
  lowScore: number;
  missingContact: number;
  duplicateSuppressed: number;
  instagramOnlyLeads: number;
  enrichmentAttempted: number;
  whatsappFoundAfterEnrichment: number;
  emailFoundAfterEnrichment: number;
  finalLeadsSaved: number;
  suppressed: number;
  provider: string | null;
  queriesUsed: number;
  logs: string[];
  warning: string | null;
};

export type CampaignAutomationReport = {
  campaignId: number;
  status: "completed" | "failed";
  started_at: string;
  finished_at: string;
  discovered: number;
  saved_to_crm: number;
  duplicates_merged: number;
  rescored: number;
  classified: number;
  qualified: number;
  ready_to_contact: number;
  missing_contact: number;
  low_score: number;
  duplicate: number;
  invalid: number;
  contacted: number;
  replied: number;
  interested: number;
  follow_up: number;
  drafts_generated: number;
  messages_ready: number;
  queue_prepared: number;
  queue_date: string | null;
  next_actions: string[];
  warnings: string[];
  errors: string[];
  logs: string[];
};

export type NightlyMachineReport = {
  status: "running" | "completed" | "completed_with_warnings" | "failed";
  mode: "manual" | "nightly" | "deep";
  campaigns: number;
  campaignsProcessed: number;
  discovery: DiscoverySummary[];
  draftMessages: number;
  dedupe: ReturnType<typeof dedupeDatabase>;
  qualified: number;
  readyToContact: number;
  leadsFound: number;
  candidatesSaved: number;
  duplicatesMerged: number;
  queueItems: number;
  followupAutomation: ReturnType<typeof runFollowupAutomation>;
  dueFollowups: number;
  dailyQueue: {
    total: number;
    pending: number;
    date: string;
  };
  warnings: string[];
  errors: string[];
  technicalErrors: string[];
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  reportPath: string;
};

export type RunNightlyOptions = {
  campaignId?: number;
  mode?: "manual" | "nightly" | "deep";
  force?: boolean;
};

function nullable(value: unknown) {
  const text = asText(value).trim();
  return text ? text : null;
}

const channelPriority: Record<string, number> = {
  whatsapp: 4,
  email: 3,
  instagram: 2,
  copy_only: 1
};

const manualLeadStatuses = new Set([
  "ready_to_contact",
  "ready_to_send",
  "opened",
  "opened_not_sent",
  "contacted",
  "sent",
  "replied",
  "interested",
  "follow_up",
  "not_interested",
  "call_booked",
  "customer",
  "no_response",
  "skipped",
  "rejected",
  "do_not_contact",
  "duplicate",
  "merged"
]);

function bestChannel(current: string | null | undefined, incoming: string | null | undefined) {
  const currentChannel = current || "copy_only";
  const incomingChannel = incoming || "copy_only";
  return (channelPriority[incomingChannel] ?? 0) > (channelPriority[currentChannel] ?? 0) ? incomingChannel : currentChannel;
}

function normalizeWebsiteKey(value: string | null | undefined) {
  if (!isDirectWebsiteUrl(value)) return null;
  try {
    const url = new URL(asText(value));
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
}

function normalizeInstagramKey(value: string | null | undefined) {
  if (!isValidInstagram(value)) return null;
  try {
    const url = new URL(asText(value));
    return url.pathname.replace(/^\/|\/$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

function normalizeEmailKey(value: string | null | undefined) {
  const text = asText(value).trim().toLowerCase();
  return isValidEmail(text) ? text : null;
}

function normalizeWhatsappKey(value: string | null | undefined, publicText?: string | null) {
  return isValidWhatsapp(value, publicText) ? normalizeItalianPhone(value) : null;
}

class DuplicateLeadIndex {
  private byWebsite = new Map<string, LeadRow>();
  private byEmail = new Map<string, LeadRow>();
  private byWhatsapp = new Map<string, LeadRow>();
  private byInstagram = new Map<string, LeadRow>();
  private byStem = new Map<string, LeadRow>();
  private byNameCity = new Map<string, LeadRow>();

  constructor() {
    const existingLeads = getDb().prepare("SELECT * FROM leads ORDER BY id ASC").all() as LeadRow[];
    for (const lead of existingLeads) this.register(lead);
  }

  private register(lead: LeadRow) {
    const website = normalizeWebsiteKey(lead.website);
    const email = normalizeEmailKey(lead.email);
    const whatsapp = normalizeWhatsappKey(lead.whatsapp, lead.public_text);
    const instagram = normalizeInstagramKey(lead.instagram);
    if (website) this.byWebsite.set(website, lead);
    if (email) this.byEmail.set(email, lead);
    if (whatsapp) this.byWhatsapp.set(whatsapp, lead);
    if (instagram) this.byInstagram.set(instagram, lead);
    for (const stem of businessStemsFromLead(lead)) {
      this.byStem.set(stem, lead);
    }

    const candidateName = normalizeCompanyNameForDedupe(lead.company_name);
    if (candidateName.length >= 4) {
      const key = `${asText(lead.city).toLowerCase()}|${candidateName}`;
      this.byNameCity.set(key, lead);
    }
  }

  find(candidate: DiscoveredLead, campaignId: number) {
    const website = normalizeWebsiteKey(candidate.website);
    const email = normalizeEmailKey(candidate.email);
    const whatsapp = normalizeWhatsappKey(candidate.whatsapp, candidate.public_text);
    const instagram = normalizeInstagramKey(candidate.instagram);

    const contactMatch =
      (website && this.byWebsite.get(website)) ||
      (email && this.byEmail.get(email)) ||
      (whatsapp && this.byWhatsapp.get(whatsapp)) ||
      (instagram && this.byInstagram.get(instagram));
    if (contactMatch) return contactMatch;

    for (const stem of businessStemsFromLead(candidate as LeadRow)) {
      const stemMatch = this.byStem.get(stem);
      if (stemMatch) return stemMatch;
    }

    const candidateName = normalizeCompanyNameForDedupe(candidate.company_name);
    if (candidateName.length >= 4) {
      const exact = this.byNameCity.get(`${asText(candidate.city).toLowerCase()}|${candidateName}`);
      if (exact) return exact;

      for (const [key, lead] of this.byNameCity.entries()) {
        if (!key.startsWith(`${asText(candidate.city).toLowerCase()}|`)) continue;
        const leadName = key.split("|")[1] || "";
        if (leadName === candidateName || leadName.includes(candidateName) || candidateName.includes(leadName)) return lead;
      }
    }

    return getDb()
      .prepare("SELECT * FROM leads WHERE campaign_id = ? AND lower(company_name) = lower(?) AND lower(coalesce(city, '')) = lower(?) LIMIT 1")
      .get(campaignId, candidate.company_name, candidate.city || "") as LeadRow | undefined;
  }

  remember(lead: LeadRow) {
    this.register(lead);
  }
}

export function getCampaign(id: number) {
  return getDb().prepare("SELECT * FROM campaigns WHERE id = ?").get(id) as CampaignRow | undefined;
}

export function getLead(id: number) {
  return getDb().prepare("SELECT * FROM leads WHERE id = ?").get(id) as LeadRow | undefined;
}

export function getMessage(id: number) {
  return getDb().prepare("SELECT * FROM messages WHERE id = ?").get(id) as MessageRow | undefined;
}

function hasValidDirectContact(candidate: DiscoveredLead | LeadRow, scored: ReturnType<typeof scoreLead>) {
  return Boolean(scored.normalizedWhatsapp) || isValidEmail(candidate.email) || isValidInstagram(candidate.instagram);
}

function leadStatusFromScore(candidate: DiscoveredLead | LeadRow, campaign: CampaignRow, scored = scoreLead(candidate, campaign)) {
  const blockers = scored.breakdown.blockingReasons;
  if (blockers.some((reason) => reason.includes("directory") || reason.includes("settore non coerente") || reason.includes("area target non coerente"))) {
    return "invalid";
  }
  if (scored.score < campaign.min_score) return "low_score";
  if (blockers.some((reason) => reason.includes("solo Instagram"))) return "needs_review";
  if (!hasValidDirectContact(candidate, scored) || scored.bestChannel === "copy_only") return "missing_contact";
  return "qualified";
}

function findDuplicateLead(candidate: DiscoveredLead, campaignId: number, index?: DuplicateLeadIndex) {
  if (index) return index.find(candidate, campaignId);

  const db = getDb();
  const existingLeads = db.prepare("SELECT * FROM leads ORDER BY id ASC").all() as LeadRow[];
  const website = normalizeWebsiteKey(candidate.website);
  const email = normalizeEmailKey(candidate.email);
  const whatsapp = normalizeWhatsappKey(candidate.whatsapp, candidate.public_text);
  const instagram = normalizeInstagramKey(candidate.instagram);
  const googlePlaceId = asText(candidate.google_place_id).trim() || null;

  const contactMatch = existingLeads.find((lead) => {
    return (
      (googlePlaceId && asText(lead.google_place_id).trim() === googlePlaceId) ||
      (website && normalizeWebsiteKey(lead.website) === website) ||
      (email && normalizeEmailKey(lead.email) === email) ||
      (whatsapp && normalizeWhatsappKey(lead.whatsapp, lead.public_text) === whatsapp) ||
      (instagram && normalizeInstagramKey(lead.instagram) === instagram)
    );
  });
  if (contactMatch) return contactMatch;

  const candidateStems = new Set(businessStemsFromLead(candidate as LeadRow));
  if (candidateStems.size) {
    const stemMatch = existingLeads.find((lead) => businessStemsFromLead(lead).some((stem) => candidateStems.has(stem)));
    if (stemMatch) return stemMatch;
  }

  const candidateName = normalizeCompanyNameForDedupe(candidate.company_name);
  if (candidateName.length >= 4) {
    const found = existingLeads.find((lead) => {
      if (asText(lead.city).toLowerCase() !== asText(candidate.city).toLowerCase()) return false;
      const leadName = normalizeCompanyNameForDedupe(lead.company_name);
      return leadName.length >= 4 && (leadName === candidateName || leadName.includes(candidateName) || candidateName.includes(leadName));
    });
    if (found) return found;
  }

  return db
    .prepare("SELECT * FROM leads WHERE campaign_id = ? AND lower(company_name) = lower(?) AND lower(coalesce(city, '')) = lower(?) LIMIT 1")
    .get(campaignId, candidate.company_name, candidate.city || "") as LeadRow | undefined;
}

export function upsertDiscoveredLead(campaign: CampaignRow, candidate: DiscoveredLead, duplicateIndex?: DuplicateLeadIndex) {
  const db = getDb();
  const candidateSuppression = checkLeadSuppression(candidate, { includeDuplicates: false });
  if (candidateSuppression.suppressed) {
    return { leadId: null, created: false, suppressed: true, reason: candidateSuppression.reasons.join(", ") };
  }

  const scored = scoreLead(candidate, campaign);
  const now = nowIso();
  const duplicate = findDuplicateLead(candidate, campaign.id, duplicateIndex);

  if (duplicate) {
    const duplicateSync = syncSuppressionForLead(duplicate);
    const duplicateSuppression = checkLeadSuppression(candidate, { includeDuplicates: false });
    if (duplicateSync.reason || duplicateSuppression.suppressed) {
      return {
        leadId: duplicate.id,
        created: false,
        suppressed: true,
        reason: duplicateSync.reason || duplicateSuppression.reasons.join(", ")
      };
    }
    const finalScore = Math.max(duplicate.score, scored.score);
    const finalChannel = bestChannel(duplicate.best_channel, scored.bestChannel);

    db.prepare(
      `UPDATE leads
       SET website = coalesce(?, website),
           instagram = coalesce(?, instagram),
           whatsapp = coalesce(?, whatsapp),
           email = coalesce(?, email),
           source_url = coalesce(?, source_url),
           google_place_id = coalesce(?, google_place_id),
           public_text = trim(coalesce(public_text, '') || char(10) || ?),
           score = max(score, ?),
           score_reason = ?,
           score_breakdown = ?,
           best_channel = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nullable(candidate.website),
      nullable(candidate.instagram),
      nullable(scored.normalizedWhatsapp),
      nullable(candidate.email),
      nullable(candidate.source_url),
      nullable(candidate.google_place_id),
      candidate.public_text,
      scored.score,
      scored.reason,
      JSON.stringify(scored.breakdown),
      finalChannel,
      now,
      duplicate.id
    );
    logLeadEvent(duplicate.id, "discovery", "Discovery aggiornata", "Fonte deduplicata e fusa nel lead esistente.", {
      sourceUrl: candidate.source_url || null,
      companyName: candidate.company_name
    });
    logLeadScoreChange(duplicate.id, duplicate.score, finalScore, duplicate.best_channel, finalChannel, scored.reason, {
      sourceUrl: candidate.source_url || null
    });
    duplicateIndex?.remember(getLead(duplicate.id) || duplicate);
    return { leadId: duplicate.id, created: false, suppressed: false };
  }

  const status = leadStatusFromScore(candidate, campaign, scored);
  const result = db
    .prepare(
      `INSERT INTO leads (
        campaign_id, company_name, sector, city, country, website, instagram, whatsapp, email,
        source_url, google_place_id, public_text, score, score_reason, score_breakdown, best_channel, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      campaign.id,
      candidate.company_name,
      nullable(candidate.sector),
      nullable(candidate.city),
      nullable(candidate.country),
      nullable(candidate.website),
      nullable(candidate.instagram),
      nullable(scored.normalizedWhatsapp),
      nullable(candidate.email),
      nullable(candidate.source_url),
      nullable(candidate.google_place_id),
      candidate.public_text,
      scored.score,
      scored.reason,
      JSON.stringify(scored.breakdown),
      scored.bestChannel,
      status,
      now,
      now
    );

  const leadId = Number(result.lastInsertRowid);
  logLeadEvent(leadId, "discovery", "Discovery", "Lead scoperto da fonti pubbliche.", {
    campaignId: campaign.id,
    sourceUrl: candidate.source_url || null,
    status
  });
  const createdLead = getLead(leadId);
  if (createdLead) duplicateIndex?.remember(createdLead);
  return { leadId, created: true, suppressed: false };
}

export function classifyLeadsForCampaign(campaignId: number) {
  const campaign = getCampaign(campaignId);
  if (!campaign) return { updated: 0 };
  const db = getDb();
  const rows = db.prepare("SELECT * FROM leads WHERE campaign_id = ?").all(campaignId) as LeadRow[];
  const update = db.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE id = ?");
  let updated = 0;

  for (const lead of rows) {
    if (manualLeadStatuses.has(lead.status)) continue;
    const scored = scoreLead(lead, campaign);
    const nextStatus = leadStatusFromScore(lead, campaign, scored);
    if (nextStatus === lead.status) continue;
    const changedAt = nowIso();
    update.run(nextStatus, changedAt, lead.id);
    logLeadStatusChange(lead.id, lead.status, nextStatus, changedAt, "Classificazione CRM post-discovery.");
    updated += 1;
  }

  return { updated };
}

function campaignCrmStatusCounts(campaignId: number) {
  const rows = getDb()
    .prepare(
      `SELECT status, COUNT(*) AS count
       FROM leads
       WHERE campaign_id = ?
       GROUP BY status`
    )
    .all(campaignId) as Array<{ status: string; count: number }>;
  const count = (statuses: string[]) => rows.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row.count, 0);

  return {
    qualified: count(["qualified", "ready_to_contact", "ready_to_send"]),
    readyToContact: count(["ready_to_contact", "ready_to_send"]),
    lowScore: count(["low_score", "not_qualified"]),
    missingContact: count(["missing_contact"])
  };
}

function campaignAutomationCounts(campaignId: number) {
  const db = getDb();
  const count = (sql: string, ...args: Array<string | number>) => (db.prepare(sql).get(...args) as { c: number }).c;
  return {
    total: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ?", campaignId),
    qualified: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status IN ('qualified', 'approved', 'draft_ready', 'ready_to_contact', 'ready_to_send')", campaignId),
    readyToContact: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status IN ('ready_to_contact', 'ready_to_send')", campaignId),
    missingContact: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status = 'missing_contact'", campaignId),
    lowScore: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status IN ('low_score', 'not_qualified')", campaignId),
    duplicate: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status = 'duplicate'", campaignId),
    invalid: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status = 'invalid'", campaignId),
    contacted: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status IN ('contacted', 'sent')", campaignId),
    replied: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status = 'replied'", campaignId),
    interested: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status IN ('interested', 'call_booked', 'customer')", campaignId),
    followUp: count("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND status = 'follow_up'", campaignId),
    messagesReady: count(
      `SELECT COUNT(*) AS c
       FROM messages
       JOIN leads ON leads.id = messages.lead_id
       WHERE leads.campaign_id = ?
         AND messages.status NOT IN ('sent', 'rejected')
         AND leads.status IN ('draft_ready', 'ready_to_contact', 'ready_to_send', 'qualified', 'approved')`,
      campaignId
    )
  };
}

function nextCampaignActions(counts: ReturnType<typeof campaignAutomationCounts>, queuePrepared: number) {
  const actions: string[] = [];
  if (queuePrepared > 0 || counts.readyToContact > 0) actions.push("send today queue");
  if (counts.missingContact > 0) actions.push("review missing contacts");
  if (counts.qualified > counts.readyToContact && counts.messagesReady === 0) actions.push("generate drafts");
  if (counts.duplicate > 0) actions.push("review duplicates");
  if (!actions.length) actions.push("run automation");
  return actions;
}

export function rescoreExistingLeads(campaignId?: number) {
  const db = getDb();
  const rows = campaignId
    ? (db
        .prepare(
          `SELECT leads.*, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city
           FROM leads
           JOIN campaigns ON campaigns.id = leads.campaign_id
           WHERE leads.campaign_id = ?`
        )
        .all(campaignId) as Array<LeadRow & { campaign_sector: string; campaign_city: string }>)
    : (db
        .prepare(
          `SELECT leads.*, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city
           FROM leads
           JOIN campaigns ON campaigns.id = leads.campaign_id`
        )
        .all() as Array<LeadRow & { campaign_sector: string; campaign_city: string }>);

  const update = db.prepare(
    `UPDATE leads
     SET website = ?, instagram = ?, whatsapp = ?, email = ?, score = ?, score_reason = ?, score_breakdown = ?, best_channel = ?, updated_at = ?
     WHERE id = ?`
  );

  for (const lead of rows) {
    const now = nowIso();
    const instagram = isValidInstagram(lead.instagram) ? lead.instagram : isValidInstagram(lead.source_url) ? lead.source_url : null;
    const website = isDirectWebsiteUrl(lead.website) ? lead.website : isDirectWebsiteUrl(lead.source_url) ? lead.source_url : null;
    const extractedWhatsapp = extractValidWhatsappFromText([lead.whatsapp, lead.public_text, lead.source_url].filter(Boolean).join("\n"));
    const sanitized: LeadRow = {
      ...lead,
      website,
      instagram,
      whatsapp: extractedWhatsapp || (isValidWhatsapp(lead.whatsapp, lead.public_text) ? normalizeItalianPhone(lead.whatsapp) : null),
      email: isValidEmail(lead.email) ? lead.email : null
    };
    const scored = scoreLead(sanitized, { sector: lead.campaign_sector, city: lead.campaign_city });
    update.run(
      sanitized.website,
      sanitized.instagram,
      scored.normalizedWhatsapp,
      sanitized.email,
      scored.score,
      scored.reason,
      JSON.stringify(scored.breakdown),
      scored.bestChannel,
      now,
      lead.id
    );
    logLeadScoreChange(lead.id, lead.score, scored.score, lead.best_channel, scored.bestChannel, scored.reason, null, now);
  }

  return { rescored: rows.length };
}

export async function discoverForCampaign(
  campaignId: number,
  options: { discoveryMode?: DiscoveryMode; skipInlineEnrichment?: boolean } = {}
): Promise<DiscoverySummary> {
  const campaign = getCampaign(campaignId);
  if (!campaign) throw new Error("Campagna non trovata");

  refreshSuppressionFromLeads();
  const deep = options.discoveryMode === "deep";
  const skipInlineEnrichment = options.skipInlineEnrichment ?? !deep;
  const discovered = await discoverLeadsForCampaign(campaign, {
    mode: options.discoveryMode || "standard",
    skipInlineEnrichment
  });
  let created = 0;
  let deduped = 0;
  let suppressed = 0;
  let savedToCrm = 0;

  const duplicateIndex = new DuplicateLeadIndex();
  for (const lead of discovered.leads) {
    const result = upsertDiscoveredLead(campaign, lead, duplicateIndex);
    if (result.suppressed) suppressed += 1;
    else {
      savedToCrm += 1;
      if (result.created) created += 1;
      else deduped += 1;
    }
  }
  const databaseDedupe = dedupeDatabase();
  deduped += databaseDedupe.mergedLeads;
  rescoreExistingLeads(campaign.id);
  const classified = classifyLeadsForCampaign(campaign.id);
  const stats = discovered.stats || {
    leadsFound: discovered.leads.length,
    instagramOnlyLeads: 0,
    enrichmentAttempted: 0,
    whatsappFoundAfterEnrichment: 0,
    emailFoundAfterEnrichment: 0,
    candidatesReturned: discovered.leads.length,
    finalLeadsSaved: discovered.leads.length,
    suppressed
  };
  const statusCounts = campaignCrmStatusCounts(campaign.id);
  const finalLeadsSaved = savedToCrm;
  const duplicateSuppressed = deduped + suppressed;

  return {
    campaignId,
    found: discovered.leads.length,
    created,
    deduped,
    leadsFound: stats.leadsFound,
    candidatesSavedToCrm: savedToCrm,
    qualified: statusCounts.qualified,
    readyToContact: statusCounts.readyToContact,
    lowScore: statusCounts.lowScore,
    missingContact: statusCounts.missingContact,
    duplicateSuppressed,
    instagramOnlyLeads: stats.instagramOnlyLeads,
    enrichmentAttempted: stats.enrichmentAttempted,
    whatsappFoundAfterEnrichment: stats.whatsappFoundAfterEnrichment,
    emailFoundAfterEnrichment: stats.emailFoundAfterEnrichment,
    finalLeadsSaved,
    suppressed,
    logs: [
      `provider: ${stats.provider || "n/d"}`,
      `queries used: ${stats.queriesUsed ?? 0}`,
      `leads found: ${stats.leadsFound}`,
      `instagram-only leads: ${stats.instagramOnlyLeads}`,
      `enrichment attempted: ${stats.enrichmentAttempted}`,
      `whatsapp found after enrichment: ${stats.whatsappFoundAfterEnrichment}`,
      `email found after enrichment: ${stats.emailFoundAfterEnrichment}`,
      `candidates saved to CRM: ${savedToCrm}`,
      `qualified: ${statusCounts.qualified}`,
      `ready to contact: ${statusCounts.readyToContact}`,
      `low score: ${statusCounts.lowScore}`,
      `missing contact: ${statusCounts.missingContact}`,
      `duplicate/suppressed: ${duplicateSuppressed}`,
      `classified/kept for CRM review: ${classified.updated}`
    ],
    warning: discovered.warning,
    provider: stats.provider || null,
    queriesUsed: stats.queriesUsed ?? 0
  };
}

function dueDate(daysFromNow: number) {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString();
}

export function upsertMessage(
  leadId: number,
  channel: string,
  subject: string | null,
  body: string,
  followupBody: string,
  language: string,
  variantId: MessageVariantId | string
) {
  const db = getDb();
  const now = nowIso();
  const existing = db
    .prepare("SELECT * FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1")
    .get(leadId) as MessageRow | undefined;
  const finalVariantId = existing ? normalizeMessageVariantId(existing.variant_id) : normalizeMessageVariantId(variantId);

  if (existing) {
    db.prepare(
      `UPDATE messages
       SET variant_id = ?, channel = ?, subject = ?, body = ?, followup_body = ?, language = ?, status = 'draft', updated_at = ?
       WHERE id = ?`
    ).run(finalVariantId, channel, subject, body, followupBody, language, now, existing.id);
    dedupeMessagesForLead(leadId, channel);
    return existing.id;
  }

  const result = db
    .prepare(
      `INSERT INTO messages (lead_id, variant_id, channel, subject, body, followup_body, language, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
    )
    .run(leadId, finalVariantId, channel, subject, body, followupBody, language, now, now);
  dedupeMessagesForLead(leadId, channel);
  return Number(result.lastInsertRowid);
}

export async function generateDrafts(options: { campaignId?: number; leadId?: number; limit?: number }) {
  const db = getDb();
  let leads: LeadRow[] = [];

  if (options.leadId) {
    const lead = getLead(options.leadId);
    if (lead) leads = [lead];
  } else if (options.campaignId) {
    const limitClause = options.limit ? " LIMIT ?" : "";
    const params: Array<number> = [options.campaignId];
    if (options.limit) params.push(options.limit);
    leads = db
      .prepare(
        `SELECT leads.*
         FROM leads
         JOIN campaigns ON campaigns.id = leads.campaign_id
         WHERE leads.campaign_id = ?
           AND leads.score >= campaigns.min_score
           AND leads.status IN ('qualified', 'approved', 'draft_ready', 'ready_to_contact', 'ready_to_send', 'needs_review')
           AND (
             leads.whatsapp IS NOT NULL
             OR leads.email IS NOT NULL
             OR leads.instagram IS NOT NULL
           )
           AND leads.status NOT IN (
             'invalid',
             'duplicate',
             'merged',
             'do_not_contact',
             'not_qualified',
             'low_score',
             'rejected',
             'skipped',
             'not_interested',
             'no_response',
             'sent',
             'contacted',
             'replied',
             'interested',
             'follow_up',
             'call_booked',
             'customer',
             'opened',
             'opened_not_sent'
           )
         ORDER BY leads.score DESC, leads.created_at DESC${limitClause}`
      )
      .all(...params) as LeadRow[];
  }

  let generated = 0;
  for (const lead of leads) {
    const suppression = checkLeadSuppression(lead, { ignoreLeadId: lead.id, includeDuplicates: true, duplicateMode: "lower_id" });
    if (suppression.suppressed) continue;

    const campaign = getCampaign(lead.campaign_id);
    if (!campaign) continue;

    let workingLead = lead;
    if (leadNeedsPreDraftEnrichment(lead)) {
      const enrichment = await enrichLeadBeforeDrafts(lead, campaign);
      if (enrichment.mergedIntoLeadId && enrichment.skippedDraft) continue;
      workingLead = enrichment.lead;
      if (enrichment.skippedDraft) continue;
    }

    const variantId = variantForNewOrExistingMessage(workingLead.id, db);
    const language = campaign.language || "it";
    const scored = scoreLead(workingLead, campaign);
    const channel = scored.bestChannel;
    const existing = db
      .prepare("SELECT * FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1")
      .get(workingLead.id) as MessageRow | undefined;
    const canReuseExistingDraft =
      !options.leadId &&
      existing?.body &&
      existing.followup_body &&
      existing.channel === channel &&
      existing.language === language &&
      !["sent", "rejected", "skipped"].includes(existing.status) &&
      validateOutboundMessage(existing.body, workingLead.company_name);

    if (canReuseExistingDraft) {
      const updatedAt = nowIso();
      db.prepare(
        `UPDATE leads
         SET best_channel = ?, whatsapp = coalesce(?, whatsapp), score = ?, score_reason = ?, score_breakdown = ?, updated_at = ?
         WHERE id = ? AND status NOT IN ('sent', 'contacted', 'replied', 'interested', 'follow_up', 'call_booked', 'customer', 'opened', 'opened_not_sent')`
      ).run(channel, scored.normalizedWhatsapp, scored.score, scored.reason, JSON.stringify(scored.breakdown), updatedAt, workingLead.id);
      logLeadScoreChange(workingLead.id, workingLead.score, scored.score, workingLead.best_channel, channel, scored.reason, null, updatedAt);
      applyAutoApprovalForLead(workingLead.id);
      continue;
    }

    const messages = await generateMessagesForLead(workingLead, campaign, variantId, { channel });
    const body =
      channel === "email"
        ? messages.email_message
        : channel === "instagram"
          ? messages.instagram_message
          : messages.whatsapp_message;
    const subject = channel === "email" ? messages.email_subject : null;

    upsertMessage(workingLead.id, channel, subject, body, messages.followup_message, language, variantId);
    const updatedAt = nowIso();
    db.prepare(
      `UPDATE leads
       SET best_channel = ?, whatsapp = coalesce(?, whatsapp), score = ?, score_reason = ?, score_breakdown = ?, status = 'draft_ready', updated_at = ?
       WHERE id = ? AND status NOT IN ('sent', 'contacted', 'replied', 'interested', 'follow_up', 'call_booked', 'customer', 'opened', 'opened_not_sent')`
    ).run(channel, scored.normalizedWhatsapp, scored.score, scored.reason, JSON.stringify(scored.breakdown), updatedAt, workingLead.id);
    logLeadScoreChange(workingLead.id, workingLead.score, scored.score, workingLead.best_channel, channel, scored.reason, null, updatedAt);
    logLeadStatusChange(workingLead.id, workingLead.status, "draft_ready", updatedAt, "Bozza outbound generata.");
    applyAutoApprovalForLead(workingLead.id);
    generated += 1;
  }

  return { leads: leads.length, messages: generated };
}

const convertInstagramExcludeStatuses = [
  "sent",
  "contacted",
  "replied",
  "interested",
  "follow_up",
  "call_booked",
  "customer",
  "no_response",
  "not_interested",
  "rejected",
  "skipped",
  "do_not_contact",
  "invalid",
  "duplicate",
  "merged"
];

export type ConvertInstagramSummary = {
  dedupe: DedupeSummary;
  scanned: number;
  processed: number;
  emailFound: number;
  whatsappFound: number;
  merged: number;
  draftsGenerated: number;
  stillInstagram: number;
  skipped: number;
};

function hasPriorityContact(lead: Pick<LeadRow, "whatsapp" | "email" | "public_text">) {
  return isValidWhatsapp(lead.whatsapp, lead.public_text) || isValidEmail(lead.email);
}

export async function convertInstagramLeadsToEmail(options: { campaignId?: number; limit?: number } = {}): Promise<ConvertInstagramSummary> {
  const dedupe = dedupeDatabase();
  const db = getDb();
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
  const placeholders = convertInstagramExcludeStatuses.map(() => "?").join(", ");

  let sql = `
    SELECT leads.*
    FROM leads
    WHERE leads.merged_into_lead_id IS NULL
      AND leads.instagram IS NOT NULL
      AND leads.status NOT IN (${placeholders})
      AND (
        leads.best_channel = 'instagram'
        OR (leads.email IS NULL AND leads.whatsapp IS NULL)
      )
  `;
  const queryParams: Array<number> = [];

  if (options.campaignId) {
    sql += " AND leads.campaign_id = ?";
    queryParams.push(options.campaignId);
  }

  sql += " ORDER BY leads.score DESC, leads.id ASC LIMIT ?";
  queryParams.push(limit);

  const candidates = db.prepare(sql).all(...convertInstagramExcludeStatuses, ...queryParams) as LeadRow[];

  let processed = 0;
  let emailFound = 0;
  let whatsappFound = 0;
  let merged = 0;
  let draftsGenerated = 0;
  let stillInstagram = 0;
  let skipped = 0;

  for (const lead of candidates) {
    processed += 1;
    const campaign = getCampaign(lead.campaign_id);
    if (!campaign) {
      skipped += 1;
      continue;
    }

    const suppression = checkLeadSuppression(lead, { ignoreLeadId: lead.id, includeDuplicates: true, duplicateMode: "lower_id" });
    if (suppression.suppressed) {
      skipped += 1;
      continue;
    }

    const hadEmail = Boolean(lead.email);
    const hadWhatsapp = Boolean(lead.whatsapp);
    const result = await generateDrafts({ leadId: lead.id });
    draftsGenerated += result.messages;

    const updated = getLead(lead.id);
    if (!updated || updated.status === "duplicate" || updated.merged_into_lead_id) {
      merged += 1;
      const keepId = updated?.merged_into_lead_id;
      if (keepId) {
        const keepResult = await generateDrafts({ leadId: keepId });
        draftsGenerated += keepResult.messages;
        const keepLead = getLead(keepId);
        if (keepLead && !hadEmail && keepLead.email) emailFound += 1;
        if (keepLead && !hadWhatsapp && keepLead.whatsapp) whatsappFound += 1;
      }
      continue;
    }

    if (!hadEmail && updated.email) emailFound += 1;
    if (!hadWhatsapp && updated.whatsapp) whatsappFound += 1;

    const validWhatsapp = isValidWhatsapp(updated.whatsapp, updated.public_text) ? normalizeItalianPhone(updated.whatsapp) : null;
    if (pickBestChannel(updated, validWhatsapp) === "instagram" && !hasPriorityContact(updated)) {
      stillInstagram += 1;
    }
  }

  return {
    dedupe,
    scanned: candidates.length,
    processed,
    emailFound,
    whatsappFound,
    merged,
    draftsGenerated,
    stillInstagram,
    skipped
  };
}

export type PrepareMaximumSendingSummary = {
  dedupe: DedupeSummary;
  instagram: ConvertInstagramSummary;
  draftsGenerated: number;
  readyToContact: number;
  queueTotal: number;
  queuePending: number;
  warnings: string[];
};

export type EnrichBacklogSummary = {
  skippedInstagramReopened: number;
  scanned: number;
  processed: number;
  emailFound: number;
  whatsappFound: number;
  merged: number;
  stillMissingContact: number;
  prepare: PrepareMaximumSendingSummary;
};

export async function enrichBacklogLeads(options: { campaignId?: number; limit?: number } = {}): Promise<EnrichBacklogSummary> {
  resetSerpBudget(0);
  const db = getDb();
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 500);
  const now = nowIso();

  const reopenParams: Array<number | string> = [now];
  let reopenSql = `
    UPDATE leads
    SET status = 'needs_review', updated_at = ?
    WHERE merged_into_lead_id IS NULL
      AND status = 'skipped'
      AND instagram IS NOT NULL
      AND best_channel = 'instagram'
  `;
  if (options.campaignId) {
    reopenSql += " AND campaign_id = ?";
    reopenParams.push(options.campaignId);
  }
  const skippedInstagramReopened = db.prepare(reopenSql).run(...reopenParams).changes;

  let selectSql = `
    SELECT leads.*
    FROM leads
    JOIN campaigns ON campaigns.id = leads.campaign_id
    WHERE leads.merged_into_lead_id IS NULL
      AND leads.status IN ('missing_contact', 'low_score', 'needs_review', 'qualified', 'draft_ready', 'approved')
      AND (
        (leads.email IS NULL OR trim(leads.email) = '')
        AND (leads.whatsapp IS NULL OR trim(leads.whatsapp) = '')
      )
      AND (
        (leads.website IS NOT NULL AND trim(leads.website) != '')
        OR leads.instagram IS NOT NULL
      )
  `;
  const selectParams: Array<number> = [];
  if (options.campaignId) {
    selectSql += " AND leads.campaign_id = ?";
    selectParams.push(options.campaignId);
  }
  selectSql += " ORDER BY leads.score DESC, leads.id ASC LIMIT ?";
  selectParams.push(limit);

  const candidates = db.prepare(selectSql).all(...selectParams) as LeadRow[];
  let processed = 0;
  let emailFound = 0;
  let whatsappFound = 0;
  let merged = 0;
  let stillMissingContact = 0;

  for (const lead of candidates) {
    if (!leadNeedsBacklogEnrichment(lead)) continue;
    const campaign = getCampaign(lead.campaign_id);
    if (!campaign) continue;

    processed += 1;
    const hadEmail = Boolean(lead.email);
    const hadWhatsapp = Boolean(lead.whatsapp);
    const result = await enrichExistingLeadContacts(lead, campaign);

    if (result.mergedIntoLeadId) merged += 1;
    const updated = result.lead;
    if (!hadEmail && updated.email) emailFound += 1;
    if (!hadWhatsapp && updated.whatsapp) whatsappFound += 1;
    if (updated.status === "missing_contact" || updated.status === "low_score") stillMissingContact += 1;
  }

  const prepare = await prepareMaximumSending({ campaignId: options.campaignId });

  return {
    skippedInstagramReopened,
    scanned: candidates.length,
    processed,
    emailFound,
    whatsappFound,
    merged,
    stillMissingContact,
    prepare
  };
}

export async function prepareMaximumSending(options: { campaignId?: number } = {}): Promise<PrepareMaximumSendingSummary> {
  const db = getDb();
  const dedupe = dedupeDatabase();
  const instagram = await convertInstagramLeadsToEmail({ campaignId: options.campaignId, limit: 500 });

  const campaigns = options.campaignId
    ? (db.prepare("SELECT * FROM campaigns WHERE id = ? AND status = 'active'").all(options.campaignId) as CampaignRow[])
    : (db.prepare("SELECT * FROM campaigns WHERE status = 'active' ORDER BY id ASC").all() as CampaignRow[]);

  let draftsGenerated = instagram.draftsGenerated;
  for (const campaign of campaigns) {
    rescoreExistingLeads(campaign.id);
    classifyLeadsForCampaign(campaign.id);
    applyAutoApprovalForCampaign(campaign.id);
    const drafts = await generateDrafts({ campaignId: campaign.id, limit: Math.max(campaign.daily_outreach_limit * 2, 50) });
    draftsGenerated += drafts.messages;
  }

  dedupeDatabase();
  for (const campaign of campaigns) {
    applyAutoApprovalForCampaign(campaign.id);
  }

  const dailyQueue = prepareDailySendingQueue(undefined, true, false, options.campaignId);
  const readyToContact = (
    db.prepare("SELECT COUNT(*) AS c FROM leads WHERE status IN ('ready_to_contact', 'ready_to_send') AND merged_into_lead_id IS NULL").get() as { c: number }
  ).c;

  return {
    dedupe,
    instagram,
    draftsGenerated,
    readyToContact,
    queueTotal: dailyQueue.total,
    queuePending: dailyQueue.pending,
    warnings: dailyQueue.warnings
  };
}

function markCampaignDiscovered(campaignId: number) {
  getDb().prepare("UPDATE campaigns SET last_discovery_at = ?, updated_at = ? WHERE id = ?").run(nowIso(), nowIso(), campaignId);
}

const staleDraftExcludeLeadStatuses = new Set([
  "contacted",
  "sent",
  "replied",
  "interested",
  "follow_up",
  "call_booked",
  "customer",
  "no_response",
  "not_interested",
  "rejected",
  "skipped",
  "do_not_contact",
  "invalid",
  "duplicate",
  "merged"
]);

export async function regenerateStaleDrafts(limit = 100) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT messages.lead_id, messages.body, leads.company_name, leads.status AS lead_status
       FROM messages
       JOIN leads ON leads.id = messages.lead_id
       WHERE messages.status NOT IN ('sent', 'rejected')
         AND leads.merged_into_lead_id IS NULL
       ORDER BY messages.updated_at ASC`
    )
    .all() as Array<{ lead_id: number; body: string; company_name: string; lead_status: string }>;

  let stale = 0;
  let regenerated = 0;
  for (const row of rows) {
    if (staleDraftExcludeLeadStatuses.has(row.lead_status)) continue;
    if (validateSendableDraftMessage(row.body, row.company_name)) continue;
    stale += 1;
    if (regenerated >= limit) continue;
    await generateDrafts({ leadId: row.lead_id });
    regenerated += 1;
  }

  return { scanned: rows.length, stale, regenerated };
}

export function scheduleFollowup(leadId: number, messageId: number, daysFromNow = 3) {
  const db = getDb();
  const existing = db
    .prepare("SELECT id FROM followups WHERE lead_id = ? AND message_id = ? AND followup_number = 1 LIMIT 1")
    .get(leadId, messageId) as { id: number } | undefined;
  if (existing) return existing.id;

  const result = db
    .prepare("INSERT INTO followups (lead_id, message_id, due_at, followup_number, status, created_at) VALUES (?, ?, ?, 1, 'due', ?)")
    .run(leadId, messageId, dueDate(daysFromNow), nowIso());
  return Number(result.lastInsertRowid);
}

export function markLeadStatus(leadId: number, status: string) {
  const db = getDb();
  const previous = getLead(leadId);
  if (!previous) return;
  const changedAt = nowIso();
  const targetStatus = status === "sent" ? "contacted" : status;
  db.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE id = ?").run(targetStatus, changedAt, leadId);
  logLeadStatusChange(leadId, previous?.status, targetStatus, changedAt);
  syncSuppressionForLeadId(leadId);

  if (status === "sent" || status === "contacted") {
    const message = db
      .prepare("SELECT * FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1")
      .get(leadId) as MessageRow | undefined;
    if (message) {
      db.prepare("UPDATE messages SET status = 'sent', updated_at = ? WHERE id = ?").run(changedAt, message.id);
      const contact = message.channel === "whatsapp" ? previous.whatsapp : message.channel === "email" ? previous.email : message.channel === "instagram" ? previous.instagram : null;
      logOutreachEvent({
        leadId,
        messageId: message.id,
        channel: message.channel,
        contact,
        status: "sent",
        messageText: message.body,
        note: "Invio confermato manualmente."
      });
      scheduleFollowup(leadId, message.id, 3);
    }
  }
}

export function logOutreachEvent(input: {
  leadId: number;
  messageId?: number | null;
  channel: string;
  contact?: string | null;
  status: string;
  messageText?: string | null;
  note?: string | null;
}) {
  const db = getDb();
  const now = nowIso();
  db.prepare(
    `INSERT INTO outreach_logs (lead_id, message_id, channel, contact, status, opened_at, sent_at, message_text, note, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    input.leadId,
    input.messageId || null,
    input.channel,
    input.contact || null,
    input.status,
    input.status === "opened" ? now : null,
    input.status === "sent" ? now : null,
    input.messageText || null,
    input.note || null,
    now,
    now
  );
}

export function logOutreachOpen(leadId: number, messageId: number, channel: string, contact: string | null, status: string) {
  const message = getMessage(messageId);
  logOutreachEvent({ leadId, messageId, channel, contact, status, messageText: message?.body || null });
}

function saveCampaignAutomationRun(report: CampaignAutomationReport) {
  getDb()
    .prepare(
      `INSERT INTO campaign_automation_runs (campaign_id, status, report_json, created_at, finished_at)
       VALUES (?, ?, ?, ?, ?)`
    )
    .run(report.campaignId, report.status, JSON.stringify(report, null, 2), report.started_at, report.finished_at);
}

function emptyDedupeSummary(): ReturnType<typeof dedupeDatabase> {
  return {
    scannedLeads: 0,
    duplicateGroupsFound: 0,
    mergedLeads: 0,
    duplicatesMarked: 0,
    contactsRecovered: 0,
    removedMessages: 0
  };
}

function emptyFollowupAutomationSummary(): ReturnType<typeof runFollowupAutomation> {
  return {
    checked: 0,
    createdFollowup1: 0,
    createdFollowup2: 0,
    markedNoResponse: 0
  };
}

function parseJsonArray(value: string | null | undefined) {
  try {
    const parsed = JSON.parse(value || "[]");
    return Array.isArray(parsed) ? (parsed as string[]) : [];
  } catch {
    return [];
  }
}

function parseNightlyReport(value: string | null | undefined) {
  try {
    return value ? (JSON.parse(value) as NightlyMachineReport) : null;
  } catch {
    return null;
  }
}

function errorMessage(error: unknown) {
  if (error instanceof Error) return error.message || error.name;
  const text = asText(error).trim();
  return text || "errore sconosciuto";
}

function technicalError(error: unknown) {
  if (error instanceof Error) return error.stack || `${error.name}: ${error.message}`;
  return errorMessage(error);
}

function campaignErrorMessage(campaign: CampaignRow, phase: string, error: unknown) {
  return `Campagna #${campaign.id} (${campaign.product} · ${campaign.sector} · ${campaign.city}) ${phase}: ${errorMessage(error)}`;
}

function startNightlyRun(input: { mode: NightlyMachineReport["mode"]; campaigns: number; startedAt: string }) {
  const result = getDb()
    .prepare(
      `INSERT INTO nightly_runs (
        status, mode, campaigns, campaigns_processed, report_path, report_json, warnings_json, errors_json,
        started_at, finished_at, created_at, updated_at
      ) VALUES ('running', ?, ?, 0, NULL, ?, '[]', '[]', ?, '', ?, ?)`
    )
    .run(
      input.mode,
      input.campaigns,
      JSON.stringify({
        status: "running",
        mode: input.mode,
        campaigns: input.campaigns,
        campaignsProcessed: 0,
        startedAt: input.startedAt
      }),
      input.startedAt,
      input.startedAt,
      input.startedAt
    );
  return Number(result.lastInsertRowid);
}

function saveNightlyRun(report: NightlyMachineReport, runId?: number | null) {
  const payload = [
    report.status,
    report.mode,
    report.campaigns,
    report.campaignsProcessed,
    report.leadsFound,
    report.candidatesSaved,
    report.duplicatesMerged,
    report.qualified,
    report.readyToContact,
    report.draftMessages,
    report.queueItems,
    report.reportPath || null,
    JSON.stringify(report, null, 2),
    JSON.stringify(report.warnings),
    JSON.stringify(report.errors),
    report.errorMessage,
    report.startedAt,
    report.finishedAt || "",
    report.finishedAt || nowIso()
  ];

  if (runId) {
    getDb()
      .prepare(
        `UPDATE nightly_runs
         SET status = ?,
             mode = ?,
             campaigns = ?,
             campaigns_processed = ?,
             leads_found = ?,
             candidates_saved = ?,
             duplicates_merged = ?,
             qualified = ?,
             ready_to_contact = ?,
             drafts_generated = ?,
             queue_items = ?,
             report_path = ?,
             report_json = ?,
             warnings_json = ?,
             errors_json = ?,
             error_message = ?,
             started_at = ?,
             finished_at = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(...payload, runId);
    return;
  }

  getDb()
    .prepare(
      `INSERT INTO nightly_runs (
        status, mode, campaigns, campaigns_processed, leads_found, candidates_saved, duplicates_merged,
        qualified, ready_to_contact, drafts_generated, queue_items, report_path, report_json, warnings_json,
        errors_json, error_message, started_at, finished_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(...payload.slice(0, 18), report.startedAt, payload[18]);
}

function hydrateNightlyRun(row: NightlyRunRow | undefined) {
  if (!row) return null;
  const report = parseNightlyReport(row.report_json);
  const warnings = parseJsonArray(row.warnings_json);
  const errors = parseJsonArray(row.errors_json);
  return {
    id: row.id,
    status: row.status,
    mode: row.mode || report?.mode || "nightly",
    campaigns: row.campaigns,
    campaignsProcessed: row.campaigns_processed || report?.campaignsProcessed || row.campaigns,
    leadsFound: row.leads_found || report?.leadsFound || 0,
    candidatesSaved: row.candidates_saved || report?.candidatesSaved || 0,
    duplicatesMerged: row.duplicates_merged || report?.duplicatesMerged || 0,
    qualified: row.qualified || report?.qualified || 0,
    readyToContact: row.ready_to_contact || report?.readyToContact || 0,
    draftsGenerated: row.drafts_generated || report?.draftMessages || 0,
    queueItems: row.queue_items || report?.queueItems || report?.dailyQueue?.total || 0,
    reportPath: row.report_path || report?.reportPath || null,
    warnings,
    errors,
    technicalErrors: report?.technicalErrors || [],
    errorMessage: row.error_message || report?.errorMessage || null,
    startedAt: row.started_at,
    finishedAt: row.finished_at || null,
    updatedAt: row.updated_at || row.finished_at || row.started_at,
    report
  };
}

export function getRunningNightlyRun() {
  const row = getDb()
    .prepare("SELECT * FROM nightly_runs WHERE status = 'running' ORDER BY started_at DESC, id DESC LIMIT 1")
    .get() as NightlyRunRow | undefined;
  return hydrateNightlyRun(row);
}

export function getLatestNightlyRun() {
  const row = getDb()
    .prepare(
      `SELECT *
       FROM nightly_runs
       ORDER BY CASE WHEN status = 'running' THEN 0 ELSE 1 END,
                coalesce(nullif(finished_at, ''), updated_at, started_at) DESC,
                id DESC
       LIMIT 1`
    )
    .get() as NightlyRunRow | undefined;
  return hydrateNightlyRun(row);
}

function nightlyDraftLimit(campaign: CampaignRow) {
  return Math.max(campaign.daily_outreach_limit, Math.ceil(campaign.daily_outreach_limit * 1.5));
}

export async function runCampaignAutomation(campaignId: number): Promise<CampaignAutomationReport> {
  const campaign = getCampaign(campaignId);
  if (!campaign) throw new Error("Campagna non trovata");

  const startedAt = nowIso();
  const warnings: string[] = [];
  const errors: string[] = [];
  const logs: string[] = [];
  let discovered = 0;
  let savedToCrm = 0;
  let duplicatesMerged = 0;
  let rescored = 0;
  let classified = 0;
  let draftsGenerated = 0;
  let queuePrepared = 0;
  let queueDate: string | null = null;

  try {
    const discovery = await discoverForCampaign(campaignId);
    discovered = discovery.leadsFound;
    savedToCrm = discovery.candidatesSavedToCrm;
    duplicatesMerged += discovery.deduped;
    if (discovery.warning) warnings.push(discovery.warning);
    logs.push(...discovery.logs);

    const dedupe = dedupeDatabase();
    duplicatesMerged += dedupe.mergedLeads;
    logs.push(`dedupe: ${dedupe.mergedLeads} lead fusi, ${dedupe.removedMessages} messaggi duplicati rimossi`);

    const rescore = rescoreExistingLeads(campaignId);
    rescored += rescore.rescored;
    const statusUpdate = classifyLeadsForCampaign(campaignId);
    classified += statusUpdate.updated;
    logs.push(`rescore: ${rescore.rescored} lead`, `classificazione status: ${statusUpdate.updated} aggiornati`);

    applyAutoApprovalForCampaign(campaignId);
    const drafts = await generateDrafts({ campaignId, limit: nightlyDraftLimit(campaign) });
    draftsGenerated = drafts.messages;
    logs.push(`drafts generati: ${drafts.messages}/${drafts.leads} (limit ${nightlyDraftLimit(campaign)})`);

    const autoApproval = applyAutoApprovalForCampaign(campaignId);
    logs.push(`auto approval: ${JSON.stringify(autoApproval)}`);

    const queue = prepareDailySendingQueue(undefined, true, false, campaignId);
    queueDate = queue.queue_date;
    queuePrepared = (
      getDb()
        .prepare("SELECT COUNT(*) AS c FROM daily_sending_queue WHERE queue_date = ? AND campaign_id = ?")
        .get(queue.queue_date, campaignId) as { c: number }
    ).c;
    warnings.push(...queue.warnings);
    logs.push(`daily queue preparata: ${queuePrepared} elementi per la campagna`);
  } catch (error) {
    errors.push(error instanceof Error ? error.message : "Errore sconosciuto durante automazione campagna");
  }

  const counts = campaignAutomationCounts(campaignId);
  const finishedAt = nowIso();
  const report: CampaignAutomationReport = {
    campaignId,
    status: errors.length ? "failed" : "completed",
    started_at: startedAt,
    finished_at: finishedAt,
    discovered,
    saved_to_crm: savedToCrm,
    duplicates_merged: duplicatesMerged,
    rescored,
    classified,
    qualified: counts.qualified,
    ready_to_contact: counts.readyToContact,
    missing_contact: counts.missingContact,
    low_score: counts.lowScore,
    duplicate: counts.duplicate,
    invalid: counts.invalid,
    contacted: counts.contacted,
    replied: counts.replied,
    interested: counts.interested,
    follow_up: counts.followUp,
    drafts_generated: draftsGenerated,
    messages_ready: counts.messagesReady,
    queue_prepared: queuePrepared,
    queue_date: queueDate,
    next_actions: nextCampaignActions(counts, queuePrepared),
    warnings,
    errors,
    logs
  };

  saveCampaignAutomationRun(report);
  return report;
}

function countNightlyStatuses(campaignId?: number) {
  const db = getDb();
  const campaignFilter = campaignId ? "AND campaign_id = ?" : "";
  const args = campaignId ? [campaignId] : [];
  const count = (statuses: string[]) =>
    (
      db
        .prepare(
          `SELECT COUNT(*) AS c
           FROM leads
           WHERE status IN (${statuses.map(() => "?").join(",")})
             ${campaignFilter}`
        )
        .get(...statuses, ...args) as { c: number }
    ).c;
  return {
    qualified: count(["qualified", "approved", "draft_ready", "ready_to_contact", "ready_to_send"]),
    readyToContact: count(["ready_to_contact", "ready_to_send"])
  };
}

function normalizeRunNightlyInput(input?: number | RunNightlyOptions): { campaignId?: number; mode: NightlyMachineReport["mode"]; force: boolean } {
  if (typeof input === "number") {
    return { campaignId: input, mode: "nightly", force: false };
  }
  return {
    campaignId: input?.campaignId,
    mode: input?.mode || "nightly",
    force: Boolean(input?.force)
  };
}

function totalDiscoveryStats(discovery: DiscoverySummary[], dedupe: ReturnType<typeof dedupeDatabase>) {
  const totals = discovery.reduce(
    (acc, item) => {
      acc.leadsFound += item.leadsFound;
      acc.candidatesSaved += item.candidatesSavedToCrm;
      acc.discoveryDuplicates += item.deduped;
      return acc;
    },
    { leadsFound: 0, candidatesSaved: 0, discoveryDuplicates: 0 }
  );
  return {
    ...totals,
    duplicatesMerged: totals.discoveryDuplicates + dedupe.mergedLeads
  };
}

function finalNightlyStatus(campaignsProcessed: number, warnings: string[], errors: string[]): NightlyMachineReport["status"] {
  if (campaignsProcessed === 0 && errors.length > 0) return "failed";
  if (warnings.length > 0 || errors.length > 0) return "completed_with_warnings";
  return "completed";
}

export async function runNightly(input?: number | RunNightlyOptions): Promise<NightlyMachineReport> {
  const options = normalizeRunNightlyInput(input);
  const db = getDb();
  const startedAt = nowIso();

  const running = getRunningNightlyRun();
  if (running && !options.force) {
    throw new Error(`Nightly già in corso dal ${running.startedAt}. Usa force=true solo se sei sicuro che non stia lavorando.`);
  }

  let campaigns: CampaignRow[] = [];
  let runId: number | null = null;

  const discovery: DiscoverySummary[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];
  const technicalErrors: string[] = [];
  let draftMessages = 0;
  let dedupe = emptyDedupeSummary();
  let followupAutomation = emptyFollowupAutomationSummary();
  let dueFollowups = 0;
  let dailyQueue = {
    total: 0,
    pending: 0,
    queue_date: localIsoDate(),
    warnings: [] as string[]
  };

  try {
    campaigns = options.campaignId
      ? (db.prepare("SELECT * FROM campaigns WHERE id = ?").all(options.campaignId) as CampaignRow[])
      : (db.prepare("SELECT * FROM campaigns WHERE status = 'active' ORDER BY id ASC").all() as CampaignRow[]);

    runId = startNightlyRun({ mode: options.mode, campaigns: campaigns.length, startedAt });
    if (!campaigns.length) warnings.push(options.campaignId ? `Campagna #${options.campaignId} non trovata.` : "Nessuna campagna active da elaborare.");

    const discoveryMode: DiscoveryMode = options.mode === "deep" ? "deep" : "standard";
    resetSerpBudget();

    const rotation = options.campaignId
      ? { campaign: campaigns[0] || null, skippedSaturated: [] as number[], note: null as string | null }
      : pickCampaignForDiscovery(campaigns);
    const discoveryTargets = rotation.campaign ? [rotation.campaign] : [];

    if (rotation.skippedSaturated.length) {
      warnings.push(`Campagne in pausa discovery (saturate): ${rotation.skippedSaturated.map((id) => `#${id}`).join(", ")}.`);
    }
    if (rotation.note && !options.campaignId) warnings.push(rotation.note);

    if (!options.campaignId && discoveryTargets.length) {
      warnings.push(
        `Discovery ${discoveryProviderName()} (fast) su campagna #${discoveryTargets[0].id} (${discoveryTargets[0].sector}, ${discoveryTargets[0].city}). Budget: ${serpBudgetInitial()} query.`
      );
    }

    for (const campaign of discoveryTargets) {
      try {
        rescoreExistingLeads(campaign.id);
        const result = await discoverForCampaign(campaign.id, { discoveryMode, skipInlineEnrichment: discoveryMode !== "deep" });
        discovery.push(result);
        markCampaignDiscovered(campaign.id);
        if (result.warning) warnings.push(`Campagna #${campaign.id}: ${result.warning}`);
        warnings.push(
          `Campagna #${campaign.id}: provider ${result.provider || discoveryProviderName()}, query usate ${result.queriesUsed}/${serpBudgetInitial()}.`
        );
      } catch (error) {
        const readable = campaignErrorMessage(campaign, "discovery", error);
        warnings.push(readable);
        errors.push(readable);
        technicalErrors.push(`${readable}\n${technicalError(error)}`);
      }
    }

    const backlogEnrich = await enrichBacklogLeads({ campaignId: options.campaignId });
    dedupe = backlogEnrich.prepare.dedupe;
    draftMessages = backlogEnrich.prepare.draftsGenerated;
    warnings.push(...backlogEnrich.prepare.warnings);
    if (backlogEnrich.processed > 0) {
      warnings.push(
        `Enrichment backlog: ${backlogEnrich.processed} lead, ${backlogEnrich.emailFound} email, ${backlogEnrich.whatsappFound} WA recuperati.`
      );
    }
    if (backlogEnrich.prepare.instagram.emailFound > 0) {
      warnings.push(
        `IG→email: ${backlogEnrich.prepare.instagram.emailFound} email trovate, ${backlogEnrich.prepare.instagram.merged} duplicati fusi.`
      );
    }
    warnings.push(
      `Pronti da contattare: ${backlogEnrich.prepare.readyToContact}. Coda oggi: ${backlogEnrich.prepare.queuePending}/${backlogEnrich.prepare.queueTotal}.`
    );

    if (options.mode === "deep") {
      const secondDedupe = dedupeDatabase();
      dedupe = {
        scannedLeads: Math.max(dedupe.scannedLeads, secondDedupe.scannedLeads),
        duplicateGroupsFound: dedupe.duplicateGroupsFound + secondDedupe.duplicateGroupsFound,
        mergedLeads: dedupe.mergedLeads + secondDedupe.mergedLeads,
        duplicatesMarked: dedupe.duplicatesMarked + secondDedupe.duplicatesMarked,
        contactsRecovered: dedupe.contactsRecovered + secondDedupe.contactsRecovered,
        removedMessages: dedupe.removedMessages + secondDedupe.removedMessages
      };
    }

    followupAutomation = runFollowupAutomation();
    dueFollowups = (db.prepare("SELECT COUNT(*) AS c FROM followups WHERE status = 'due' AND due_at <= ?").get(nowIso()) as { c: number }).c;
    dailyQueue = {
      total: backlogEnrich.prepare.queueTotal,
      pending: backlogEnrich.prepare.queuePending,
      queue_date: localIsoDate(),
      warnings: backlogEnrich.prepare.warnings
    };
  } catch (error) {
    const readable = `Routine nightly: ${errorMessage(error)}`;
    errors.push(readable);
    technicalErrors.push(`${readable}\n${technicalError(error)}`);
  }

  const statusCounts = countNightlyStatuses(options.campaignId);
  const discoveryTotals = totalDiscoveryStats(discovery, dedupe);
  const finishedAt = nowIso();
  const campaignsProcessed = campaigns.length;
  const status = finalNightlyStatus(campaignsProcessed, warnings, errors);
  const reportContext = {
    status,
    mode: options.mode,
    campaigns: campaigns.length,
    campaignsProcessed,
    discovery,
    discoveryProvider: discovery[0]?.provider || discoveryProviderName(),
    draftMessages,
    dedupe,
    qualified: statusCounts.qualified,
    readyToContact: statusCounts.readyToContact,
    leadsFound: discoveryTotals.leadsFound,
    candidatesSaved: discoveryTotals.candidatesSaved,
    duplicatesMerged: discoveryTotals.duplicatesMerged,
    queueItems: dailyQueue.total,
    followupAutomation,
    dueFollowups,
    dailyQueue: {
      total: dailyQueue.total,
      pending: dailyQueue.pending,
      date: dailyQueue.queue_date
    },
    warnings,
    errors,
    technicalErrors,
    errorMessage: status === "failed" ? errors[0] || "Nightly fallita" : null,
    startedAt,
    finishedAt,
    durationMs: new Date(finishedAt).getTime() - new Date(startedAt).getTime()
  };
  const reportPath = writeDailyReport(undefined, reportContext);
  let morningDigestPath: string | null = null;
  try {
    const digest = writeMorningDigest({ date: localIsoDate() });
    morningDigestPath = digest.path;
    warnings.push(morningDigestSummaryLine(digest.data));
  } catch (error) {
    warnings.push(`Digest mattutino non scritto: ${errorMessage(error)}`);
  }
  const report = {
    ...reportContext,
    reportPath,
    morningDigestPath
  };
  saveNightlyRun(report, runId);
  return report;
}
