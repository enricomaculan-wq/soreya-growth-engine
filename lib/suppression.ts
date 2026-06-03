import type { LeadRow, SuppressionRow } from "./db";
import { getDb, nowIso } from "./db";
import { normalizeCompanyNameForDedupe } from "./dedupe";
import {
  isDirectWebsiteUrl,
  isDirectoryLikeLead,
  isDirectorySourceUrl,
  isValidEmail,
  isValidInstagram,
  isValidWhatsapp,
  normalizeItalianPhone
} from "./scoring";
import { asText } from "./text";

export type SuppressionLeadInput = {
  id?: number | null;
  company_name: string;
  website?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  source_url?: string | null;
  public_text?: string | null;
  status?: string | null;
  updated_at?: string | null;
};

export type SuppressionCheckOptions = {
  ignoreLeadId?: number | null;
  includeDuplicates?: boolean;
  includeRecentContact?: boolean;
  duplicateMode?: "any" | "lower_id";
};

export type SuppressionCheck = {
  suppressed: boolean;
  reasons: string[];
};

const suppressionStatuses = new Set(["rejected", "not_interested", "do_not_contact", "invalid", "duplicate", "merged"]);
const noResponseStatus = "no_response";
const recentContactDays = 90;

function cutoffIso(days: number) {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

function normalizeWebsiteKey(value: string | null | undefined) {
  if (!isDirectWebsiteUrl(value)) return null;
  try {
    const url = new URL(asText(value));
    return url.hostname.replace(/^www\./, "").toLowerCase();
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

function normalizeCompanyKey(value: string | null | undefined) {
  const normalized = normalizeCompanyNameForDedupe(value);
  return normalized.length >= 4 ? normalized : null;
}

export function suppressionKeys(lead: SuppressionLeadInput) {
  const keys: Array<{ type: string; value: string }> = [];
  const website = normalizeWebsiteKey(lead.website);
  const email = normalizeEmailKey(lead.email);
  const whatsapp = normalizeWhatsappKey(lead.whatsapp, lead.public_text);
  const instagram = normalizeInstagramKey(lead.instagram);
  const company = normalizeCompanyKey(lead.company_name);

  if (website) keys.push({ type: "website", value: website });
  if (email) keys.push({ type: "email", value: email });
  if (whatsapp) keys.push({ type: "whatsapp", value: whatsapp });
  if (instagram) keys.push({ type: "instagram", value: instagram });
  if (company) keys.push({ type: "company_name", value: company });

  return keys;
}

function directorySuppressionReason(lead: SuppressionLeadInput) {
  if (
    isDirectoryLikeLead({
      company_name: lead.company_name,
      website: lead.website || null,
      source_url: lead.source_url || null,
      public_text: lead.public_text || null
    })
  ) {
    return "directory/listicle";
  }
  if (isDirectorySourceUrl(lead.website) || isDirectorySourceUrl(lead.source_url)) return "dominio directory/listicle";
  return null;
}

function activeSuppressionRows(lead: SuppressionLeadInput) {
  const db = getDb();
  const now = nowIso();
  const rows: SuppressionRow[] = [];
  for (const key of suppressionKeys(lead)) {
    rows.push(
      ...(db
        .prepare(
          `SELECT *
           FROM suppression_list
           WHERE type = ?
             AND value = ?
             AND (expires_at IS NULL OR expires_at > ?)`
        )
        .all(key.type, key.value, now) as SuppressionRow[])
    );
  }
  return rows;
}

function suppressionRowBelongsToIgnoredLead(row: SuppressionRow, ignoreLeadId: number | null) {
  if (!ignoreLeadId || !row.lead_id) return false;
  if (row.lead_id === ignoreLeadId) return true;
  const lead = getDb().prepare("SELECT status, merged_into_lead_id FROM leads WHERE id = ?").get(row.lead_id) as
    | { status: string; merged_into_lead_id: number | null }
    | undefined;
  return Boolean(lead?.status === "duplicate" && lead.merged_into_lead_id === ignoreLeadId);
}

function keySet(lead: SuppressionLeadInput) {
  return new Set(suppressionKeys(lead).map((key) => `${key.type}:${key.value}`));
}

function leadSharesSuppressionKey(lead: SuppressionLeadInput, other: SuppressionLeadInput) {
  const keys = keySet(lead);
  return suppressionKeys(other).some((key) => keys.has(`${key.type}:${key.value}`));
}

function hasRecentlyContactedMatch(lead: SuppressionLeadInput, ignoreLeadId?: number | null) {
  const keys = suppressionKeys(lead);
  if (!keys.length) return false;
  const cutoff = cutoffIso(recentContactDays);
  const rows = getDb()
    .prepare(
      `SELECT DISTINCT leads.*
       FROM leads
       JOIN outreach_logs ON outreach_logs.lead_id = leads.id
       WHERE outreach_logs.status = 'sent'
         AND coalesce(outreach_logs.sent_at, outreach_logs.created_at) >= ?`
    )
    .all(cutoff) as LeadRow[];

  return rows.some((row) => row.id !== ignoreLeadId && leadSharesSuppressionKey(lead, row));
}

function hasDuplicateMatch(lead: SuppressionLeadInput, ignoreLeadId?: number | null, mode: "any" | "lower_id" = "any") {
  const keys = suppressionKeys(lead);
  if (!keys.length) return false;

  const rows = getDb().prepare("SELECT * FROM leads WHERE id != ?").all(ignoreLeadId || -1) as LeadRow[];
  return rows.some((row) => {
    if (row.status === "duplicate" && row.merged_into_lead_id === ignoreLeadId) return false;
    if (mode === "lower_id" && ignoreLeadId && row.id > ignoreLeadId) return false;
    return leadSharesSuppressionKey(lead, row);
  });
}

export function checkLeadSuppression(lead: SuppressionLeadInput, options: SuppressionCheckOptions = {}): SuppressionCheck {
  const reasons: string[] = [];
  const directoryReason = directorySuppressionReason(lead);
  const includeDuplicates = options.includeDuplicates ?? true;
  const includeRecentContact = options.includeRecentContact ?? true;
  const ignoreLeadId = options.ignoreLeadId ?? lead.id ?? null;

  if (directoryReason) reasons.push(directoryReason);

  const rows = activeSuppressionRows(lead).filter((row) => !suppressionRowBelongsToIgnoredLead(row, ignoreLeadId));
  for (const row of rows) {
    if (!reasons.includes(row.reason)) reasons.push(row.reason);
  }

  if (includeRecentContact && hasRecentlyContactedMatch(lead, ignoreLeadId)) {
    reasons.push(`azienda già contattata negli ultimi ${recentContactDays} giorni`);
  }

  if (includeDuplicates && hasDuplicateMatch(lead, ignoreLeadId, options.duplicateMode || "any")) {
    reasons.push("duplicato già presente");
  }

  return { suppressed: reasons.length > 0, reasons };
}

function upsertSuppressionKey(type: string, value: string, reason: string, leadId: number | null, expiresAt: string | null = null) {
  const now = nowIso();
  getDb()
    .prepare(
      `INSERT INTO suppression_list (type, value, reason, lead_id, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(type, value) DO UPDATE SET
         reason = excluded.reason,
         lead_id = coalesce(excluded.lead_id, suppression_list.lead_id),
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`
    )
    .run(type, value, reason, leadId, expiresAt, now, now);
}

function noResponseAfterTwoFollowups(leadId: number) {
  const row = getDb()
    .prepare("SELECT max(followup_number) AS max_followup FROM followups WHERE lead_id = ? AND status = 'sent'")
    .get(leadId) as { max_followup: number | null } | undefined;
  return (row?.max_followup || 0) >= 2;
}

function suppressionReasonForLead(lead: SuppressionLeadInput) {
  if (lead.status && suppressionStatuses.has(lead.status)) return `lead ${lead.status}`;
  if (lead.status === noResponseStatus && lead.id && noResponseAfterTwoFollowups(lead.id)) return "no_response dopo 2 follow-up";
  return null;
}

export function syncSuppressionForLead(lead: SuppressionLeadInput) {
  const reason = suppressionReasonForLead(lead);
  if (!reason) return { inserted: 0, reason: null };

  const keys = suppressionKeys(lead);
  for (const key of keys) {
    upsertSuppressionKey(key.type, key.value, reason, lead.id || null);
  }

  return { inserted: keys.length, reason };
}

export function syncSuppressionForLeadId(leadId: number) {
  const lead = getDb().prepare("SELECT * FROM leads WHERE id = ?").get(leadId) as LeadRow | undefined;
  return lead ? syncSuppressionForLead(lead) : { inserted: 0, reason: null };
}

export function refreshSuppressionFromLeads() {
  const leads = getDb()
    .prepare("SELECT * FROM leads WHERE status IN ('rejected', 'not_interested', 'do_not_contact', 'invalid', 'duplicate', 'merged', 'no_response') ORDER BY updated_at DESC")
    .all() as LeadRow[];
  let inserted = 0;
  for (const lead of leads) {
    inserted += syncSuppressionForLead(lead).inserted;
  }
  return { checked: leads.length, inserted };
}
