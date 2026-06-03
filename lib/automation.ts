import type { LeadRow, MessageRow } from "./db";
import { getDb, nowIso } from "./db";
import { normalizeCompanyNameForDedupe } from "./dedupe";
import { validateSendableDraftMessage } from "./messages";
import {
  assessLeadQuality,
  isDirectWebsiteUrl,
  isValidEmail,
  isValidInstagram,
  isValidWhatsapp,
  normalizeItalianPhone,
  scoreLead,
  type ScoreBreakdown
} from "./scoring";
import { asText } from "./text";
import { logLeadScoreChange, logLeadStatusChange } from "./timeline";

type LeadWithCampaign = LeadRow & {
  campaign_sector: string;
  campaign_city: string;
  min_score: number;
};

const terminalStatuses = new Set([
  "sent",
  "contacted",
  "replied",
  "interested",
  "follow_up",
  "not_interested",
  "call_booked",
  "customer",
  "no_response",
  "rejected",
  "skipped",
  "invalid",
  "duplicate",
  "merged",
  "do_not_contact",
  "opened",
  "opened_not_sent"
]);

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

function getLatestMessage(leadId: number) {
  return getDb()
    .prepare("SELECT * FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1")
    .get(leadId) as MessageRow | undefined;
}

function countDuplicateSignals(lead: LeadRow) {
  const db = getDb();
  const leads = db.prepare("SELECT * FROM leads WHERE id != ?").all(lead.id) as LeadRow[];
  const website = normalizeWebsiteKey(lead.website);
  const email = normalizeEmailKey(lead.email);
  const whatsapp = normalizeWhatsappKey(lead.whatsapp, lead.public_text);
  const instagram = normalizeInstagramKey(lead.instagram);
  const name = normalizeCompanyNameForDedupe(lead.company_name);
  const city = asText(lead.city).toLowerCase();

  return leads.filter((other) => {
    if (website && normalizeWebsiteKey(other.website) === website) return true;
    if (email && normalizeEmailKey(other.email) === email) return true;
    if (whatsapp && normalizeWhatsappKey(other.whatsapp, other.public_text) === whatsapp) return true;
    if (instagram && normalizeInstagramKey(other.instagram) === instagram) return true;

    const otherName = normalizeCompanyNameForDedupe(other.company_name);
    const otherCity = asText(other.city).toLowerCase();
    return Boolean(name.length >= 5 && otherName.length >= 5 && city && city === otherCity && (name === otherName || name.includes(otherName) || otherName.includes(name)));
  }).length;
}

function withFinalDecision(breakdown: ScoreBreakdown, finalDecision: string, reason?: string) {
  const shouldAddReason = Boolean(reason && !["ready_to_send", "ready_to_contact", "qualified"].includes(finalDecision));
  return {
    ...breakdown,
    finalDecision,
    blockingReasons: shouldAddReason && !breakdown.blockingReasons.includes(reason!) ? [...breakdown.blockingReasons, reason!] : breakdown.blockingReasons
  };
}

export function evaluateAutoApproval(
  lead: LeadWithCampaign,
  message: MessageRow | undefined
) {
  const campaign = { sector: lead.campaign_sector, city: lead.campaign_city };
  const scored = scoreLead(lead, campaign);
  const quality = assessLeadQuality(lead, campaign);
  const hasWhatsapp = Boolean(scored.normalizedWhatsapp);
  const hasEmail = isValidEmail(lead.email);
  const hasInstagram = isValidInstagram(lead.instagram);
  const hasSendableChannel = hasWhatsapp || hasEmail || hasInstagram;
  const onlyInstagram = hasInstagram && !hasWhatsapp && !hasEmail;
  const hasMessageBody = Boolean(message?.body);
  const messageUsableStatus = !message || !["rejected", "skipped", "sent"].includes(message.status);
  const messageValid = Boolean(message?.body && messageUsableStatus && validateSendableDraftMessage(message.body, lead.company_name));
  const duplicated = countDuplicateSignals(lead) > 0;
  const qualificationThreshold = lead.min_score;
  let status = scored.breakdown.finalDecision === "ready_to_send" ? "ready_to_contact" : scored.breakdown.finalDecision;
  let reason = `decisione score deterministico: ${status}`;

  if (duplicated) {
    status = "duplicate";
    reason = "duplicato";
  } else if (quality.directoryLike) {
    status = "invalid";
    reason = "directory/listicle/articolo";
  } else if (!quality.sectorMatch) {
    status = "invalid";
    reason = "settore non coerente";
  } else if (!quality.cityMatch) {
    status = "needs_review";
    reason = "area target non coerente con campagna";
  } else if (!hasSendableChannel) {
    status = scored.score < lead.min_score ? "low_score" : "missing_contact";
    reason = "nessun canale valido";
  } else if (onlyInstagram) {
    status = "needs_review";
    reason = "solo Instagram: canale debole da verificare";
  } else if (scored.score < qualificationThreshold) {
    status = "low_score";
    reason = `score ${scored.score} sotto soglia campagna ${qualificationThreshold}`;
  } else if (!hasMessageBody) {
    status = "qualified";
    reason = "qualificato: score e canale validi, bozza da generare";
  } else if (!messageValid) {
    status = "needs_review";
    reason = "messaggio generato non valido: rigenerare bozza";
  } else if (!quality.businessName) {
    status = "needs_review";
    reason = "nome attività incerto";
  } else if (scored.score >= qualificationThreshold) {
    status = "ready_to_contact";
    reason = "ready_to_contact: score, canale e bozza validi";
  } else {
    status = "low_score";
    reason = `score ${scored.score} sotto soglia campagna ${qualificationThreshold}`;
  }
  return { status, reason, scored, breakdown: withFinalDecision(scored.breakdown, status, reason) };
}

export function applyAutoApprovalForCampaign(campaignId: number) {
  const db = getDb();
  const leads = db
    .prepare(
      `SELECT leads.*, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city, campaigns.min_score
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE leads.campaign_id = ?
       ORDER BY leads.score DESC, leads.updated_at DESC`
    )
    .all(campaignId) as LeadWithCampaign[];
  const update = db.prepare(
    `UPDATE leads
     SET score = ?, score_reason = ?, score_breakdown = ?, best_channel = ?, whatsapp = coalesce(?, whatsapp), status = ?, updated_at = ?
     WHERE id = ?`
  );

  const summary = { ready_to_contact: 0, qualified: 0, needs_review: 0, low_score: 0, missing_contact: 0, invalid: 0, duplicate: 0, skipped_terminal: 0 };

  for (const lead of leads) {
    if (terminalStatuses.has(lead.status)) {
      summary.skipped_terminal += 1;
      continue;
    }

    const message = getLatestMessage(lead.id);
    const result = evaluateAutoApproval(lead, message);
    if (result.status in summary) summary[result.status as keyof typeof summary] += 1;

    const scoreReason = [result.scored.reason, result.reason].filter(Boolean).join(", ");
    const changedAt = nowIso();
    update.run(
      result.scored.score,
      scoreReason,
      JSON.stringify(result.breakdown),
      result.scored.bestChannel,
      result.scored.normalizedWhatsapp,
      result.status,
      changedAt,
      lead.id
    );
    logLeadScoreChange(lead.id, lead.score, result.scored.score, lead.best_channel, result.scored.bestChannel, scoreReason, null, changedAt);
    logLeadStatusChange(lead.id, lead.status, result.status, changedAt, result.reason);
  }

  return summary;
}

export function applyAutoApprovalForLead(leadId: number) {
  const db = getDb();
  const lead = db
    .prepare(
      `SELECT leads.*, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city, campaigns.min_score
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE leads.id = ?`
    )
    .get(leadId) as LeadWithCampaign | undefined;
  if (!lead || terminalStatuses.has(lead.status)) return null;

  const message = getLatestMessage(lead.id);
  const result = evaluateAutoApproval(lead, message);
  const scoreReason = [result.scored.reason, result.reason].filter(Boolean).join(", ");
  const changedAt = nowIso();

  db.prepare(
    `UPDATE leads
     SET score = ?, score_reason = ?, score_breakdown = ?, best_channel = ?, whatsapp = coalesce(?, whatsapp), status = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    result.scored.score,
    scoreReason,
    JSON.stringify(result.breakdown),
    result.scored.bestChannel,
    result.scored.normalizedWhatsapp,
    result.status,
    changedAt,
    lead.id
  );
  logLeadScoreChange(lead.id, lead.score, result.scored.score, lead.best_channel, result.scored.bestChannel, scoreReason, null, changedAt);
  logLeadStatusChange(lead.id, lead.status, result.status, changedAt, result.reason);

  return result;
}
