import type { CampaignRow, LeadRow } from "./db";
import { getDb, nowIso } from "./db";
import { businessStemsFromLead } from "./dedupe";
import { extractInstagramHandle } from "./instagram-outreach";
import { enrichDiscoveredLeadContacts, type DiscoveredLead } from "./serpapi";
import {
  isValidEmail,
  isValidInstagram,
  isValidWhatsapp,
  normalizeItalianPhone,
  pickBestChannel,
  scoreLead
} from "./scoring";
import { logLeadEvent, logLeadScoreChange, logLeadStatusChange } from "./timeline";
import { asText } from "./text";

export type LeadEnrichmentResult = {
  lead: LeadRow;
  attempted: boolean;
  emailFound: boolean;
  whatsappFound: boolean;
  websiteFound: boolean;
  mergedIntoLeadId: number | null;
  skippedDraft: boolean;
};

function leadToDiscovered(lead: LeadRow, campaign: CampaignRow): DiscoveredLead {
  return {
    company_name: lead.company_name,
    sector: lead.sector || campaign.sector,
    city: lead.city || campaign.city,
    country: lead.country || campaign.country,
    website: lead.website,
    instagram: lead.instagram,
    whatsapp: lead.whatsapp,
    email: lead.email,
    source_url: lead.source_url,
    public_text: lead.public_text || ""
  };
}

function hasPriorityContact(lead: Pick<LeadRow, "whatsapp" | "email" | "public_text">) {
  return isValidWhatsapp(lead.whatsapp, lead.public_text) || isValidEmail(lead.email);
}

export function leadNeedsPreDraftEnrichment(lead: LeadRow) {
  if (lead.merged_into_lead_id) return false;
  const validWhatsapp = isValidWhatsapp(lead.whatsapp, lead.public_text) ? normalizeItalianPhone(lead.whatsapp) : null;
  const bestChannel = pickBestChannel(lead, validWhatsapp);
  if (bestChannel !== "instagram") return false;
  return Boolean(isValidInstagram(lead.instagram)) && !hasPriorityContact(lead);
}

const backlogEnrichmentStatuses = new Set(["missing_contact", "low_score", "needs_review", "qualified", "draft_ready", "approved"]);

export function leadNeedsBacklogEnrichment(lead: LeadRow) {
  if (lead.merged_into_lead_id) return false;
  if (!backlogEnrichmentStatuses.has(lead.status)) return false;
  if (hasPriorityContact(lead)) return false;
  return Boolean(asText(lead.website)) || Boolean(isValidInstagram(lead.instagram));
}

function statusAfterContactEnrichment(lead: LeadRow, mergedLead: LeadRow, campaign: CampaignRow, scored: ReturnType<typeof scoreLead>) {
  const terminal = new Set([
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
  if (terminal.has(lead.status)) return lead.status;
  if (scored.score < campaign.min_score) return "low_score";
  if (pickBestChannel(mergedLead, scored.normalizedWhatsapp) === "instagram" && !hasPriorityContact(mergedLead)) return "needs_review";
  if (!hasPriorityContact(mergedLead) || scored.bestChannel === "copy_only") return "missing_contact";
  return "qualified";
}

function normalizeInstagramKey(value: string | null | undefined) {
  const handle = extractInstagramHandle(value);
  return handle ? handle.toLowerCase() : null;
}

function normalizeEmailKey(value: string | null | undefined) {
  const text = asText(value).trim().toLowerCase();
  return isValidEmail(text) ? text : null;
}

function normalizeWebsiteKey(value: string | null | undefined) {
  try {
    const url = new URL(asText(value).startsWith("http") ? asText(value) : `https://${asText(value)}`);
    return `${url.hostname.replace(/^www\./, "")}${url.pathname.replace(/\/$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
}

function stemsOverlap(a: LeadRow, b: LeadRow) {
  const stemsA = new Set(businessStemsFromLead(a));
  return businessStemsFromLead(b).some((stem) => stemsA.has(stem));
}

function findDuplicateLeadForEnrichment(candidate: DiscoveredLead, leadId: number) {
  const db = getDb();
  const existingLeads = db
    .prepare("SELECT * FROM leads WHERE id != ? AND status != 'duplicate' AND merged_into_lead_id IS NULL ORDER BY id ASC")
    .all(leadId) as LeadRow[];

  const website = normalizeWebsiteKey(candidate.website);
  const email = normalizeEmailKey(candidate.email);
  const instagram = normalizeInstagramKey(candidate.instagram);
  const whatsapp = isValidWhatsapp(candidate.whatsapp, candidate.public_text) ? normalizeItalianPhone(candidate.whatsapp) : null;

  const contactMatch = existingLeads.find((lead) => {
    return (
      (website && normalizeWebsiteKey(lead.website) === website) ||
      (email && normalizeEmailKey(lead.email) === email) ||
      (instagram && normalizeInstagramKey(lead.instagram) === instagram) ||
      (whatsapp && isValidWhatsapp(lead.whatsapp, lead.public_text) && normalizeItalianPhone(lead.whatsapp) === whatsapp)
    );
  });
  if (contactMatch) return contactMatch;

  const candidateStems = new Set(businessStemsFromLead(candidate));
  if (candidateStems.size) {
    const stemMatch = existingLeads.find((lead) => stemsOverlap(lead, candidate as LeadRow));
    if (stemMatch) return stemMatch;
  }

  return null;
}

function mergeLeadIntoExisting(sourceId: number, keep: LeadRow, enriched: DiscoveredLead, campaign: CampaignRow) {
  const db = getDb();
  const now = nowIso();
  const scored = scoreLead(
    {
      ...keep,
      website: keep.website || enriched.website,
      instagram: keep.instagram || enriched.instagram,
      whatsapp: keep.whatsapp || enriched.whatsapp,
      email: keep.email || enriched.email,
      source_url: keep.source_url || enriched.source_url,
      public_text: [keep.public_text, enriched.public_text].filter(Boolean).join("\n").slice(0, 6000)
    },
    campaign
  );

  db.prepare(
    `UPDATE leads
     SET website = coalesce(?, website),
         instagram = coalesce(?, instagram),
         whatsapp = coalesce(?, whatsapp),
         email = coalesce(?, email),
         source_url = coalesce(?, source_url),
         public_text = trim(coalesce(public_text, '') || char(10) || ?),
         score = max(score, ?),
         score_reason = ?,
         score_breakdown = ?,
         best_channel = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    enriched.website,
    enriched.instagram,
    scored.normalizedWhatsapp,
    enriched.email,
    enriched.source_url,
    enriched.public_text,
    scored.score,
    scored.reason,
    JSON.stringify(scored.breakdown),
    scored.bestChannel,
    now,
    keep.id
  );

  db.prepare("UPDATE messages SET lead_id = ? WHERE lead_id = ?").run(keep.id, sourceId);
  db.prepare("UPDATE outreach_logs SET lead_id = ? WHERE lead_id = ?").run(keep.id, sourceId);
  db.prepare("UPDATE followups SET lead_id = ? WHERE lead_id = ?").run(keep.id, sourceId);
  db.prepare("UPDATE replies SET lead_id = ? WHERE lead_id = ?").run(keep.id, sourceId);

  const source = db.prepare("SELECT status FROM leads WHERE id = ?").get(sourceId) as { status: string } | undefined;
  db.prepare(
    `UPDATE leads
     SET status = 'duplicate',
         merged_into_lead_id = ?,
         merged_at = ?,
         duplicate_reason = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(keep.id, now, `Fuso nel lead ${keep.id} dopo enrichment contatti`, now, sourceId);

  logLeadEvent(keep.id, "enrichment", "Lead unito dopo enrichment", `Lead ${sourceId} fuso in ${keep.id} per contatto condiviso.`, {
    sourceLeadId: sourceId,
    emailFound: enriched.email,
    whatsappFound: enriched.whatsapp
  });
  if (source?.status && source.status !== "duplicate") {
    logLeadStatusChange(sourceId, source.status, "duplicate", now, "Lead duplicato dopo enrichment contatti.");
  }

  return db.prepare("SELECT * FROM leads WHERE id = ?").get(keep.id) as LeadRow;
}

function applyEnrichmentToLead(lead: LeadRow, enriched: DiscoveredLead, campaign: CampaignRow) {
  const db = getDb();
  const now = nowIso();
  const mergedLead = {
    ...lead,
    website: lead.website || enriched.website,
    instagram: lead.instagram || enriched.instagram,
    whatsapp: lead.whatsapp || enriched.whatsapp,
    email: lead.email || enriched.email,
    source_url: lead.source_url || enriched.source_url,
    public_text: [lead.public_text, enriched.public_text].filter(Boolean).join("\n").slice(0, 6000) || lead.public_text
  };
  const scored = scoreLead(mergedLead, campaign);
  const nextStatus = statusAfterContactEnrichment(lead, mergedLead as LeadRow, campaign, scored);

  db.prepare(
    `UPDATE leads
     SET website = ?, instagram = ?, whatsapp = coalesce(?, whatsapp), email = ?, source_url = ?, public_text = ?,
         score = ?, score_reason = ?, score_breakdown = ?, best_channel = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    mergedLead.website,
    mergedLead.instagram,
    scored.normalizedWhatsapp,
    mergedLead.email,
    mergedLead.source_url,
    mergedLead.public_text,
    scored.score,
    scored.reason,
    JSON.stringify(scored.breakdown),
    scored.bestChannel,
    nextStatus,
    now,
    lead.id
  );

  logLeadScoreChange(lead.id, lead.score, scored.score, lead.best_channel, scored.bestChannel, scored.reason, {
    enrichment: true,
    emailFound: !lead.email && Boolean(enriched.email),
    whatsappFound: !lead.whatsapp && Boolean(enriched.whatsapp)
  });
  if (nextStatus !== lead.status) {
    logLeadStatusChange(lead.id, lead.status, nextStatus, now, "Aggiornato dopo enrichment contatti pre-bozze.");
  }

  return db.prepare("SELECT * FROM leads WHERE id = ?").get(lead.id) as LeadRow;
}

export async function enrichExistingLeadContacts(lead: LeadRow, campaign: CampaignRow): Promise<LeadEnrichmentResult> {
  const discovered = leadToDiscovered(lead, campaign);
  const enrichment = await enrichDiscoveredLeadContacts(discovered, campaign, { mode: "standard" });
  let workingLead = applyEnrichmentToLead(lead, enrichment.lead, campaign);

  const duplicate = findDuplicateLeadForEnrichment(enrichment.lead, lead.id);
  if (duplicate) {
    const keep = duplicate.id < lead.id ? duplicate : workingLead;
    const mergeSourceId = duplicate.id < lead.id ? lead.id : duplicate.id;
    if (mergeSourceId !== keep.id) {
      workingLead = mergeLeadIntoExisting(mergeSourceId, keep, enrichment.lead, campaign);
      return {
        lead: workingLead,
        attempted: enrichment.attempted,
        emailFound: enrichment.emailFound,
        whatsappFound: enrichment.whatsappFound,
        websiteFound: enrichment.websiteFound,
        mergedIntoLeadId: mergeSourceId === lead.id ? keep.id : lead.id,
        skippedDraft: mergeSourceId === lead.id
      };
    }
  }

  const validWhatsapp = isValidWhatsapp(workingLead.whatsapp, workingLead.public_text)
    ? normalizeItalianPhone(workingLead.whatsapp)
    : null;
  const skippedDraft = pickBestChannel(workingLead, validWhatsapp) === "instagram" && !hasPriorityContact(workingLead);

  if (enrichment.attempted) {
    logLeadEvent(workingLead.id, "enrichment", "Enrichment backlog", "Crawl sito / contatti senza nuova discovery Serp.", {
      emailFound: enrichment.emailFound,
      whatsappFound: enrichment.whatsappFound,
      websiteFound: enrichment.websiteFound,
      websiteCrawlAttempted: enrichment.websiteCrawlAttempted,
      skippedDraft
    });
  }

  return {
    lead: workingLead,
    attempted: enrichment.attempted,
    emailFound: enrichment.emailFound,
    whatsappFound: enrichment.whatsappFound,
    websiteFound: enrichment.websiteFound,
    mergedIntoLeadId: null,
    skippedDraft
  };
}

export async function enrichLeadBeforeDrafts(lead: LeadRow, campaign: CampaignRow): Promise<LeadEnrichmentResult> {
  const discovered = leadToDiscovered(lead, campaign);
  const enrichment = await enrichDiscoveredLeadContacts(discovered, campaign, { mode: "standard" });
  let workingLead = applyEnrichmentToLead(lead, enrichment.lead, campaign);

  const duplicate = findDuplicateLeadForEnrichment(enrichment.lead, lead.id);
  if (duplicate) {
    const keep = duplicate.id < lead.id ? duplicate : workingLead;
    const mergeSourceId = duplicate.id < lead.id ? lead.id : duplicate.id;
    if (mergeSourceId !== keep.id) {
      workingLead = mergeLeadIntoExisting(mergeSourceId, keep, enrichment.lead, campaign);
      return {
        lead: workingLead,
        attempted: enrichment.attempted,
        emailFound: enrichment.emailFound,
        whatsappFound: enrichment.whatsappFound,
        websiteFound: enrichment.websiteFound,
        mergedIntoLeadId: mergeSourceId === lead.id ? keep.id : lead.id,
        skippedDraft: mergeSourceId === lead.id
      };
    }
  }

  const validWhatsapp = isValidWhatsapp(workingLead.whatsapp, workingLead.public_text)
    ? normalizeItalianPhone(workingLead.whatsapp)
    : null;
  const skippedDraft = pickBestChannel(workingLead, validWhatsapp) === "instagram" && !hasPriorityContact(workingLead);

  if (enrichment.attempted) {
    logLeadEvent(workingLead.id, "enrichment", "Enrichment pre-bozze", "Ricerca email/sito/WhatsApp prima della generazione bozze.", {
      emailFound: enrichment.emailFound,
      whatsappFound: enrichment.whatsappFound,
      websiteFound: enrichment.websiteFound,
      websiteCrawlAttempted: enrichment.websiteCrawlAttempted,
      skippedDraft
    });
  }

  return {
    lead: workingLead,
    attempted: enrichment.attempted,
    emailFound: enrichment.emailFound,
    whatsappFound: enrichment.whatsappFound,
    websiteFound: enrichment.websiteFound,
    mergedIntoLeadId: null,
    skippedDraft
  };
}
