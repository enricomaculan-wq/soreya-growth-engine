import type { LeadRow, MessageRow } from "./db";
import { getDb, nowIso } from "./db";
import {
  extractValidWhatsappFromText,
  isDirectWebsiteUrl,
  isDirectorySourceUrl,
  isValidEmail,
  isValidWhatsapp,
  normalizeItalianPhone,
  pickBestChannel,
  scoreLead
} from "./scoring";
import { asText } from "./text";

type LeadWithCampaign = LeadRow & {
  campaign_sector: string;
  campaign_city: string;
};

export type DedupeSummary = {
  scannedLeads: number;
  duplicateGroupsFound: number;
  mergedLeads: number;
  duplicatesMarked: number;
  contactsRecovered: number;
  removedMessages: number;
};

const statusPriority: Record<string, number> = {
  customer: 100,
  call_booked: 90,
  interested: 85,
  replied: 80,
  contacted: 75,
  sent: 70,
  opened: 60,
  ready_to_contact: 55,
  qualified: 45,
  approved: 50,
  draft_ready: 40,
  needs_review: 35,
  discovered: 30,
  not_qualified: 20,
  low_score: 20,
  skipped: 10,
  duplicate: 0,
  invalid: 0,
  do_not_contact: 0,
  rejected: 0,
  not_interested: 0
};

const channelPriority: Record<string, number> = {
  whatsapp: 4,
  email: 3,
  instagram: 2,
  copy_only: 1
};

const genericEmailDomains = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.it",
  "hotmail.com",
  "hotmail.it",
  "outlook.com",
  "outlook.it",
  "live.com",
  "live.it",
  "icloud.com",
  "libero.it",
  "virgilio.it",
  "tin.it",
  "alice.it",
  "aruba.it",
  "pec.it"
]);

function normalizeBusinessStem(value: string | null | undefined) {
  const stem = asText(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  return stem.length >= 6 ? stem : null;
}

export function businessStemsFromLead(lead: Pick<LeadRow, "website" | "instagram" | "email">) {
  const stems = new Set<string>();
  const instagram = normalizeInstagram(lead.instagram);
  if (instagram) {
    const stem = normalizeBusinessStem(instagram);
    if (stem) stems.add(stem);
  }

  const email = normalizeEmail(lead.email);
  if (email) {
    const domain = email.split("@")[1];
    if (domain && !genericEmailDomains.has(domain)) {
      const hostStem = normalizeBusinessStem(domain.split(".")[0]);
      if (hostStem) stems.add(hostStem);
      const compactDomain = normalizeBusinessStem(domain.replace(/\./g, ""));
      if (compactDomain) stems.add(compactDomain);
    }
  }

  const website = normalizeWebsite(lead.website) || normalizeDomainLoose(lead.website);
  if (website) {
    const hostStem = normalizeBusinessStem(website.split(".")[0]);
    if (hostStem) stems.add(hostStem);
  }

  return Array.from(stems);
}

function normalizeText(value: unknown) {
  return asText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " e ")
    .replace(/\bs\.?\s*r\.?\s*l\.?\b/g, " srl ")
    .replace(/\bs\.?\s*n\.?\s*c\.?\b/g, " snc ")
    .replace(/\bs\.?\s*a\.?\s*s\.?\b/g, " sas ")
    .replace(/\bs\.?\s*p\.?\s*a\.?\b/g, " spa ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(value: string) {
  return normalizeText(value).split(" ").filter(Boolean);
}

export function normalizeCompanyNameForDedupe(value: string | null | undefined) {
  const genericWords = new Set([
    "srl",
    "snc",
    "sas",
    "spa",
    "studio",
    "studi",
    "salon",
    "centro",
    "centri",
    "estetico",
    "estetica",
    "estetici",
    "estetiche",
    "beauty",
    "profumeria",
    "benessere",
    "salone",
    "saloni",
    "spa",
    "di",
    "da",
    "del",
    "della",
    "delle",
    "dei",
    "provincia",
    "veneto",
    "vicenza",
    "verona",
    "padova",
    "treviso",
    "venezia",
    "mestre",
    "official",
    "instagram",
    "facebook",
    "photos",
    "photo",
    "videos",
    "video",
    "and",
    "e",
    "a",
    "in",
    "per",
    "il",
    "la",
    "lo",
    "l",
    "un",
    "una"
  ]);

  return normalizeText(value)
    .split(" ")
    .filter((word) => word.length > 1 && !genericWords.has(word))
    .join(" ")
    .trim();
}

function normalizeCity(value: string | null | undefined) {
  return normalizeText(value);
}

function normalizeWebsite(value: string | null | undefined) {
  if (!isDirectWebsiteUrl(value)) return null;
  try {
    const url = new URL(asText(value));
    return url.hostname.replace(/^www\./, "").replace(/\.$/, "").toLowerCase();
  } catch {
    return null;
  }
}

function normalizeDomainLoose(value: string | null | undefined) {
  const text = asText(value).trim();
  if (!text) return null;
  const candidate = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    const host = url.hostname.replace(/^www\./, "").replace(/\.$/, "").toLowerCase();
    if (!host || host.includes("instagram.com") || host.includes("facebook.com") || host.includes("google.") || host.includes("linktr.ee")) return null;
    return host;
  } catch {
    return null;
  }
}

function normalizeGoogleMapsKey(value: string | null | undefined) {
  const textValue = asText(value).trim();
  if (!textValue) return null;
  try {
    const url = new URL(textValue);
    const host = url.hostname.replace(/^www\./, "").toLowerCase();
    const path = decodeURIComponent(url.pathname).replace(/\/+$/, "").toLowerCase();
    const text = decodeURIComponent(textValue).toLowerCase();
    const placeId = url.searchParams.get("place_id") || url.searchParams.get("cid") || url.searchParams.get("ftid");
    if (placeId) return `maps:${placeId.toLowerCase()}`;
    if ((host.includes("google.") || host.includes("goo.gl") || host.includes("maps.app.goo.gl")) && (path.includes("/maps") || path.includes("/place") || text.includes("google.com/maps"))) {
      const cleanPath = path.replace(/\/@[-0-9.,z]+.*/, "").replace(/\/data=.*/, "");
      return `maps:${host}${cleanPath}`;
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeSourceUrl(value: string | null | undefined) {
  const textValue = asText(value).trim();
  if (!textValue) return null;
  const mapsKey = normalizeGoogleMapsKey(textValue);
  if (mapsKey) return mapsKey;
  if (isDirectorySourceUrl(textValue)) return null;
  try {
    const url = new URL(textValue);
    const params = new URLSearchParams(url.search);
    for (const key of Array.from(params.keys())) {
      if (/^(utm_|fbclid|gclid|hl$|sa$|ved$)/i.test(key)) params.delete(key);
    }
    const query = params.toString();
    return `${url.hostname.replace(/^www\./, "").toLowerCase()}${url.pathname.replace(/\/$/, "")}${query ? `?${query}` : ""}`.toLowerCase();
  } catch {
    return normalizeText(textValue);
  }
}

function normalizeInstagram(value: string | null | undefined) {
  const raw = asText(value).trim().toLowerCase().replace(/^@/, "");
  if (!raw) return null;
  try {
    const url = raw.includes("instagram.com") ? new URL(raw.startsWith("http") ? raw : `https://${raw}`) : null;
    const handle = url ? url.pathname.split("/").filter(Boolean)[0] : raw.split(/[/?#]/)[0];
    if (!handle || ["p", "reel", "stories", "explore"].includes(handle)) return null;
    return /^[a-z0-9_.]{3,30}$/.test(handle) ? handle : null;
  } catch {
    const handle = raw.split(/[/?#]/)[0];
    return /^[a-z0-9_.]{3,30}$/.test(handle) ? handle : null;
  }
}

function normalizeEmail(value: string | null | undefined) {
  const text = asText(value).trim().toLowerCase();
  return isValidEmail(text) ? text : null;
}

function normalizeWhatsapp(value: string | null | undefined, publicText?: string | null) {
  if (isValidWhatsapp(value, publicText)) return normalizeItalianPhone(value);
  const loose = normalizeItalianPhone(value);
  return loose && /^39[30]\d{5,}$/.test(loose) ? loose : extractValidWhatsappFromText(asText(publicText)) || null;
}

function partialPhoneKey(value: string | null | undefined, publicText?: string | null) {
  const phone = normalizeWhatsapp(value, publicText);
  return phone && phone.length >= 9 ? phone.slice(-8) : null;
}

function contactCompleteness(lead: LeadRow) {
  return [
    normalizeWebsite(lead.website) || normalizeDomainLoose(lead.website),
    normalizeInstagram(lead.instagram),
    normalizeWhatsapp(lead.whatsapp, lead.public_text),
    normalizeEmail(lead.email),
    lead.source_url,
    lead.public_text && lead.public_text.length > 80
  ].filter(Boolean).length;
}

function bestStatus(leads: LeadRow[]) {
  return leads
    .slice()
    .sort((a, b) => (statusPriority[b.status] ?? 20) - (statusPriority[a.status] ?? 20) || b.score - a.score || a.id - b.id)[0].status;
}

function preserveMergedStatus(status: string) {
  if (["sent", "contacted", "replied", "interested", "follow_up", "not_interested", "call_booked", "customer"].includes(status)) return status;
  if (["invalid", "duplicate", "do_not_contact", "rejected", "skipped"].includes(status)) return "needs_review";
  return status;
}

function readableNameScore(name: string) {
  const normalized = normalizeText(name);
  const words = normalized.split(" ").filter(Boolean).length;
  const text = asText(name);
  const length = text.trim().length;
  const allCapsPenalty = text === text.toUpperCase() && /[A-Z]/.test(text) ? 10 : 0;
  return Math.min(length, 70) + words * 8 - allCapsPenalty;
}

function bestCompanyName(leads: LeadRow[]) {
  return leads
    .map((lead) => lead.company_name)
    .filter(Boolean)
    .sort((a, b) => readableNameScore(b) - readableNameScore(a))[0];
}

function bestLeadFor<T>(leads: LeadWithCampaign[], getter: (lead: LeadWithCampaign) => T, predicate: (value: T, lead: LeadWithCampaign) => boolean) {
  return (
    leads
      .slice()
      .sort((a, b) => b.score - a.score || contactCompleteness(b) - contactCompleteness(a) || a.id - b.id)
      .map((lead) => ({ lead, value: getter(lead) }))
      .find(({ lead, value }) => predicate(value, lead))?.value || null
  );
}

function combineText(values: Array<string | null | undefined>, maxLength = 6000) {
  const seen = new Set<string>();
  const lines: string[] = [];

  for (const value of values) {
    for (const line of asText(value).split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push(trimmed);
    }
  }

  return lines.join("\n").slice(0, maxLength) || null;
}

class UnionFind {
  private parent = new Map<number, number>();

  add(id: number) {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }

  find(id: number): number {
    const parent = this.parent.get(id);
    if (parent === undefined || parent === id) return id;
    const root = this.find(parent);
    this.parent.set(id, root);
    return root;
  }

  union(a: number, b: number) {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA !== rootB) this.parent.set(rootB, rootA);
  }
}

function leadDedupKeys(lead: LeadRow) {
  const keys: string[] = [];
  const website = normalizeWebsite(lead.website) || normalizeDomainLoose(lead.website);
  const source = normalizeSourceUrl(lead.source_url);
  const instagram = normalizeInstagram(lead.instagram);
  const whatsapp = normalizeWhatsapp(lead.whatsapp, lead.public_text);
  const email = normalizeEmail(lead.email);
  const name = normalizeCompanyNameForDedupe(lead.company_name);
  const city = normalizeCity(lead.city);

  if (website) keys.push(`website:${website}`);
  if (source) keys.push(`source:${source}`);
  if (instagram) keys.push(`instagram:${instagram}`);
  if (whatsapp) keys.push(`whatsapp:${whatsapp}`);
  if (email) keys.push(`email:${email}`);
  for (const stem of businessStemsFromLead(lead)) {
    keys.push(`stem:${stem}`);
  }
  if (name.length >= 4 && name !== city) keys.push(`name:${city}:${name}`);

  return keys;
}

function leadStrongKeys(lead: LeadRow) {
  return leadDedupKeys(lead).filter((key) => !key.startsWith("name:"));
}

function areaLooksSame(a: LeadRow, b: LeadRow) {
  if (a.campaign_id === b.campaign_id) return true;
  const cityA = normalizeCity(a.city);
  const cityB = normalizeCity(b.city);
  if (!cityA || !cityB) return true;
  if (cityA === cityB || cityA.includes(cityB) || cityB.includes(cityA)) return true;
  const tokensA = new Set(cityA.split(" ").filter((word) => word.length > 3));
  return cityB.split(" ").some((word) => word.length > 3 && tokensA.has(word));
}

function sectorLooksSame(a: LeadWithCampaign, b: LeadWithCampaign) {
  const sectorA = normalizeText(a.sector || a.campaign_sector);
  const sectorB = normalizeText(b.sector || b.campaign_sector);
  if (!sectorA || !sectorB) return true;
  const tokensA = new Set(words(sectorA).filter((word) => word.length > 3));
  return words(sectorB).some((word) => word.length > 3 && tokensA.has(word));
}

function tokenSimilarity(a: string, b: string) {
  const tokensA = new Set(a.split(" ").filter(Boolean));
  const tokensB = new Set(b.split(" ").filter(Boolean));
  if (!tokensA.size || !tokensB.size) return 0;
  let intersection = 0;
  for (const token of tokensA) {
    if (tokensB.has(token)) intersection += 1;
  }
  return (2 * intersection) / (tokensA.size + tokensB.size);
}

function levenshtein(a: string, b: string) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = Array.from({ length: b.length + 1 }, () => 0);
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      current[j] =
        a[i - 1] === b[j - 1]
          ? previous[j - 1]
          : Math.min(previous[j - 1] + 1, previous[j] + 1, current[j - 1] + 1);
    }
    previous.splice(0, previous.length, ...current);
  }
  return previous[b.length];
}

function fuzzySimilarity(a: string, b: string) {
  const max = Math.max(a.length, b.length);
  if (!max) return 0;
  return 1 - levenshtein(a, b) / max;
}

function hasPartialContactMatch(a: LeadRow, b: LeadRow) {
  const websiteA = normalizeWebsite(a.website) || normalizeDomainLoose(a.website);
  const websiteB = normalizeWebsite(b.website) || normalizeDomainLoose(b.website);
  if (websiteA && websiteB && websiteA === websiteB) return true;
  const emailA = normalizeEmail(a.email);
  const emailB = normalizeEmail(b.email);
  if (emailA && emailB && emailA.split("@")[1] === emailB.split("@")[1]) return true;
  const phoneA = partialPhoneKey(a.whatsapp, a.public_text);
  const phoneB = partialPhoneKey(b.whatsapp, b.public_text);
  if (phoneA && phoneB && phoneA === phoneB) return true;
  const instaA = normalizeInstagram(a.instagram);
  const instaB = normalizeInstagram(b.instagram);
  if (instaA && instaB && (instaA.includes(instaB) || instaB.includes(instaA))) return true;
  const stemsA = new Set(businessStemsFromLead(a));
  return businessStemsFromLead(b).some((stem) => stemsA.has(stem));
}

function nameSimilarity(a: LeadRow, b: LeadRow) {
  const nameA = normalizeCompanyNameForDedupe(a.company_name);
  const nameB = normalizeCompanyNameForDedupe(b.company_name);
  if (nameA.length < 4 || nameB.length < 4) return 0;
  if (nameA === nameB || nameA.includes(nameB) || nameB.includes(nameA)) return 1;
  return Math.max(tokenSimilarity(nameA, nameB), fuzzySimilarity(nameA, nameB));
}

function nameLooksSame(a: LeadWithCampaign, b: LeadWithCampaign) {
  if (!areaLooksSame(a, b)) return false;
  const similarity = nameSimilarity(a, b);
  if (similarity >= 0.86) return true;
  return similarity >= 0.74 && sectorLooksSame(a, b) && hasPartialContactMatch(a, b);
}

function selectKeepLead(leads: LeadWithCampaign[]) {
  return leads
    .slice()
    .sort(
      (a, b) =>
        b.score - a.score ||
        contactCompleteness(b) - contactCompleteness(a) ||
        (statusPriority[b.status] ?? 20) - (statusPriority[a.status] ?? 20) ||
        (channelPriority[b.best_channel || "copy_only"] ?? 0) - (channelPriority[a.best_channel || "copy_only"] ?? 0) ||
        a.id - b.id
    )[0];
}

function buildMergedLead(leads: LeadWithCampaign[], keep: LeadWithCampaign) {
  const name = bestCompanyName(leads) || keep.company_name;
  const publicText = combineText(leads.map((lead) => lead.public_text));
  const website = bestLeadFor(leads, (lead) => lead.website, (value) => Boolean(normalizeWebsite(value) || normalizeDomainLoose(value)));
  const instagram = bestLeadFor(leads, (lead) => lead.instagram, (value) => Boolean(normalizeInstagram(value)));
  const whatsapp = bestLeadFor(leads, (lead) => lead.whatsapp, (value, lead) => Boolean(normalizeWhatsapp(value, lead.public_text || publicText)));
  const email = bestLeadFor(leads, (lead) => lead.email, (value) => Boolean(normalizeEmail(value)));
  const sourceUrl = combineText(leads.map((lead) => lead.source_url), 2000);
  const scoreReasons = combineText(leads.map((lead) => lead.score_reason), 1200);
  const merged = {
    ...keep,
    company_name: name,
    website: website || null,
    instagram: instagram || null,
    whatsapp: whatsapp ? normalizeWhatsapp(whatsapp, publicText) : null,
    email: email ? normalizeEmail(email) : null,
    source_url: sourceUrl,
    public_text: publicText,
    score: keep.score,
    status: preserveMergedStatus(bestStatus(leads))
  };
  const scored = scoreLead(merged, { sector: keep.campaign_sector, city: keep.campaign_city });

  return {
    ...merged,
    score: scored.score,
    score_reason: [scored.reason, scoreReasons ? `merge: ${scoreReasons}` : null].filter(Boolean).join(", "),
    score_breakdown: JSON.stringify(scored.breakdown),
    best_channel: pickBestChannel(merged, scored.normalizedWhatsapp)
  };
}

function contactsRecoveredByMerge(before: LeadWithCampaign, after: ReturnType<typeof buildMergedLead>) {
  const fields: Array<keyof Pick<LeadRow, "website" | "instagram" | "whatsapp" | "email">> = ["website", "instagram", "whatsapp", "email"];
  return fields.filter((field) => !before[field] && Boolean(after[field])).length;
}

export function dedupeMessagesForLead(leadId: number, bestChannel: string) {
  const db = getDb();
  const messages = db
    .prepare("SELECT * FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC")
    .all(leadId) as MessageRow[];
  if (messages.length === 0) return { removedMessages: 0 };

  const keep = messages
    .slice()
    .sort(
      (a, b) =>
        (a.channel === bestChannel ? -100 : 0) -
          (b.channel === bestChannel ? -100 : 0) ||
        (channelPriority[b.channel] ?? 0) - (channelPriority[a.channel] ?? 0) ||
        b.updated_at.localeCompare(a.updated_at) ||
        b.id - a.id
    )[0];
  const duplicateIds = messages.filter((message) => message.id !== keep.id).map((message) => message.id);
  const subject = bestChannel === "email" ? keep.subject || "Richieste clienti da gestire meglio" : null;

  db.prepare("UPDATE messages SET channel = ?, subject = ?, updated_at = ? WHERE id = ?").run(bestChannel, subject, nowIso(), keep.id);

  for (const duplicateId of duplicateIds) {
    db.prepare("UPDATE outreach_logs SET message_id = ? WHERE message_id = ?").run(keep.id, duplicateId);
    db.prepare("UPDATE followups SET message_id = ? WHERE message_id = ?").run(keep.id, duplicateId);
    db.prepare("DELETE FROM messages WHERE id = ?").run(duplicateId);
  }

  return { removedMessages: duplicateIds.length };
}

export function dedupeDatabase() {
  const db = getDb();
  const leads = db
    .prepare(
      `SELECT leads.*, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE leads.status != 'duplicate'
       ORDER BY leads.id ASC`
    )
    .all() as LeadWithCampaign[];
  const unionFind = new UnionFind();
  const keyOwner = new Map<string, number>();

  for (const lead of leads) {
    unionFind.add(lead.id);
    for (const key of leadDedupKeys(lead)) {
      const owner = keyOwner.get(key);
      if (owner) unionFind.union(owner, lead.id);
      else keyOwner.set(key, lead.id);
    }
  }

  for (const lead of leads) {
    for (const key of leadStrongKeys(lead)) {
      const owners = leads.filter((candidate) => candidate.id !== lead.id && leadStrongKeys(candidate).includes(key));
      for (const owner of owners) unionFind.union(lead.id, owner.id);
    }
  }

  const nameBuckets = new Map<string, LeadWithCampaign[]>();
  for (const lead of leads) {
    const city = normalizeText(lead.city || lead.campaign_city);
    const firstToken = normalizeCompanyNameForDedupe(lead.company_name).split(" ")[0] || "";
    const bucketKey = `${city}|${firstToken.slice(0, 4)}`;
    nameBuckets.set(bucketKey, [...(nameBuckets.get(bucketKey) || []), lead]);
  }
  for (const bucket of nameBuckets.values()) {
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        if (nameLooksSame(bucket[i], bucket[j])) unionFind.union(bucket[i].id, bucket[j].id);
      }
    }
  }

  const groups = new Map<number, LeadWithCampaign[]>();
  for (const lead of leads) {
    const root = unionFind.find(lead.id);
    groups.set(root, [...(groups.get(root) || []), lead]);
  }

  let mergedLeads = 0;
  let contactsRecovered = 0;
  let duplicateGroupsFound = 0;
  let removedMessages = 0;
  const now = nowIso();

  const run = db.transaction(() => {
    for (const group of groups.values()) {
      if (group.length === 1) continue;
      duplicateGroupsFound += 1;
      const keep = selectKeepLead(group);
      const merged = buildMergedLead(group, keep);
      contactsRecovered += contactsRecoveredByMerge(keep, merged);

      db.prepare(
        `UPDATE leads
         SET company_name = ?, website = ?, instagram = ?, whatsapp = ?, email = ?,
             source_url = ?, public_text = ?, score = ?, score_reason = ?,
             score_breakdown = ?, best_channel = ?, status = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        merged.company_name,
        merged.website,
        merged.instagram,
        merged.whatsapp,
        merged.email,
        merged.source_url,
        merged.public_text,
        merged.score,
        merged.score_reason,
        merged.score_breakdown,
        merged.best_channel,
        merged.status,
        now,
        keep.id
      );

      for (const duplicate of group) {
        if (duplicate.id === keep.id) continue;
        db.prepare("UPDATE messages SET lead_id = ? WHERE lead_id = ?").run(keep.id, duplicate.id);
        db.prepare("UPDATE outreach_logs SET lead_id = ? WHERE lead_id = ?").run(keep.id, duplicate.id);
        db.prepare("UPDATE followups SET lead_id = ? WHERE lead_id = ?").run(keep.id, duplicate.id);
        db.prepare("UPDATE replies SET lead_id = ? WHERE lead_id = ?").run(keep.id, duplicate.id);
        const keepPrep = db.prepare("SELECT id FROM call_preps WHERE lead_id = ?").get(keep.id) as { id: number } | undefined;
        const duplicatePrep = db.prepare("SELECT id FROM call_preps WHERE lead_id = ?").get(duplicate.id) as { id: number } | undefined;
        if (duplicatePrep && !keepPrep) {
          db.prepare("UPDATE call_preps SET lead_id = ?, updated_at = ? WHERE lead_id = ?").run(keep.id, now, duplicate.id);
        } else if (duplicatePrep) {
          db.prepare("DELETE FROM call_preps WHERE lead_id = ?").run(duplicate.id);
        }
        const keepProposal = db.prepare("SELECT id FROM proposals WHERE lead_id = ?").get(keep.id) as { id: number } | undefined;
        const duplicateProposal = db.prepare("SELECT id FROM proposals WHERE lead_id = ?").get(duplicate.id) as { id: number } | undefined;
        if (duplicateProposal && !keepProposal) {
          db.prepare("UPDATE proposals SET lead_id = ?, updated_at = ? WHERE lead_id = ?").run(keep.id, now, duplicate.id);
        } else if (duplicateProposal) {
          db.prepare("DELETE FROM proposals WHERE lead_id = ?").run(duplicate.id);
        }
        db.prepare("INSERT INTO lead_events (lead_id, type, title, detail, metadata, created_at) VALUES (?, 'dedupe', 'Lead duplicato fuso', ?, ?, ?)")
          .run(
            keep.id,
            `Record duplicato ${duplicate.id} unito in ${keep.id}.`,
            JSON.stringify({
              duplicateLeadId: duplicate.id,
              keptLeadId: keep.id,
              duplicateKeys: leadDedupKeys(duplicate),
              keptKeys: leadDedupKeys(keep),
              nameSimilarity: nameSimilarity(duplicate, keep)
            }),
            now
          );
        db.prepare("INSERT INTO lead_events (lead_id, type, title, detail, metadata, created_at) VALUES (?, 'dedupe', 'Lead marcato duplicato', ?, ?, ?)")
          .run(duplicate.id, `Lead fuso nel record ${keep.id}.`, JSON.stringify({ duplicateLeadId: duplicate.id, keptLeadId: keep.id }), now);
        db.prepare(
          `UPDATE leads
           SET status = 'duplicate',
               merged_into_lead_id = ?,
               merged_at = ?,
               duplicate_reason = ?,
               updated_at = ?
           WHERE id = ?`
        ).run(keep.id, now, `Fuso nel lead ${keep.id}`, now, duplicate.id);
        mergedLeads += 1;
      }
    }

    const remainingLeads = db.prepare("SELECT id, best_channel FROM leads").all() as Array<{ id: number; best_channel: string | null }>;
    for (const lead of remainingLeads) {
      const result = dedupeMessagesForLead(lead.id, lead.best_channel || "copy_only");
      removedMessages += result.removedMessages;
    }
  });

  run();

  return {
    scannedLeads: leads.length,
    duplicateGroupsFound,
    mergedLeads,
    duplicatesMarked: mergedLeads,
    contactsRecovered,
    removedMessages
  };
}
