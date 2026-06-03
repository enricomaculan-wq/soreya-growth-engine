import type { CampaignRow } from "./db";
import { getDb } from "./db";
import { hasMultiLocalityTarget, targetAreaBroadLabels, targetAreaLocalities } from "./area-target";
import { inferLocalityFromQuery } from "./discovery/locality";
import { cleanCompanyName, leadFromLocalPlace, sanitizeDiscoveredLead } from "./discovery/lead-mapping";
import {
  discoveryProviderName,
  googleMapsApiKey,
  searchGooglePlaces,
  serpEnrichmentEnabled
} from "./discovery/places-provider";
import type { DiscoveredLead, DiscoveryMode, DiscoveryOptions, DiscoveryStats } from "./discovery/types";
import { consumeSerpQuery, serpBudgetExhausted, serpBudgetInitial, serpBudgetRemaining } from "./serp-budget";
import { loadLocalEnv } from "./env";
import { ollamaJson, ollamaModelFor } from "./ollama";
import { extractInstagramHandle } from "./instagram-outreach";
import { asText } from "./text";
import { enrichFromWebsite } from "./website-enrichment";
import {
  extractValidWhatsappFromText,
  isDirectWebsiteUrl,
  isDirectoryLikeLead,
  isLikelyBusinessName,
  isValidEmail,
  isValidInstagram,
  isValidWhatsapp,
  normalizeItalianPhone,
  pickBestChannel,
  scoreLead
} from "./scoring";

loadLocalEnv();

export type { DiscoveredLead, DiscoveryMode, DiscoveryOptions, DiscoveryStats } from "./discovery/types";

type SerpApiOrganicResult = {
  title?: string;
  link?: string;
  snippet?: string;
  displayed_link?: string;
};

type SerpApiPlace = {
  title?: string;
  website?: string;
  phone?: string;
  address?: string;
  type?: string;
  types?: string[];
  links?: { website?: string };
};

type SerpApiResponse = {
  organic_results?: SerpApiOrganicResult[];
  local_results?: {
    places?: SerpApiPlace[];
  };
};

const querySuffixes = ["WhatsApp appuntamenti", "prenotazioni", "contatti", "Instagram"];
const deepQuerySuffixes = [
  "WhatsApp appuntamenti",
  "prenotazioni",
  "contatti",
  "telefono email",
  "sito ufficiale",
  "Google Maps",
  "Instagram",
  "orari appuntamenti",
  "prenota appuntamento"
];
const maxExpandedAreaQueries = 10;
const maxExpandedAreaLocalities = 9;
const maxDeepExpandedAreaQueries = 24;
const maxDeepExpandedAreaLocalities = 10;

export function getQueryRotationOffset(campaignId: number) {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS c FROM nightly_runs WHERE status IN ('completed', 'completed_with_warnings')")
    .get() as { c: number };
  return (row.c + campaignId) % 997;
}

function rotateQueries(values: string[], offset: number) {
  if (!values.length) return values;
  const shift = ((offset % values.length) + values.length) % values.length;
  return [...values.slice(shift), ...values.slice(0, shift)];
}

export function buildCampaignQueries(campaign: Pick<CampaignRow, "sector" | "city" | "id">, options: DiscoveryOptions = {}) {
  const deep = options.mode === "deep";
  const suffixes = rotateQueries(deep ? deepQuerySuffixes : querySuffixes, options.queryRotationOffset ?? 0);
  const expandedAreaQueryLimit = deep ? maxDeepExpandedAreaQueries : maxExpandedAreaQueries;
  const expandedAreaLocalityLimit = deep ? maxDeepExpandedAreaLocalities : maxExpandedAreaLocalities;

  if (hasMultiLocalityTarget(campaign.city)) {
    const queries = new Set<string>();
    const broadArea = targetAreaBroadLabels(campaign.city)[0] || campaign.city.split(",")[0]?.trim();
    if (broadArea) queries.add(`${campaign.sector} ${broadArea} contatti`);
    if (deep && broadArea) {
      queries.add(`${campaign.sector} ${broadArea} telefono email`);
      queries.add(`${campaign.sector} ${broadArea} Google Maps`);
      queries.add(`${campaign.sector} ${broadArea} sito ufficiale`);
    }

    targetAreaLocalities(campaign.city, expandedAreaLocalityLimit).forEach((locality, index) => {
      queries.add(`${campaign.sector} ${locality} ${suffixes[index % suffixes.length]}`);
      if (deep) queries.add(`${campaign.sector} ${locality} contatti`);
    });

    return Array.from(queries).slice(0, expandedAreaQueryLimit);
  }

  return suffixes.map((suffix) => `${campaign.sector} ${campaign.city} ${suffix}`).slice(0, deep ? 14 : suffixes.length);
}

function firstEmail(text: string) {
  return asText(text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || null;
}

function firstPhone(text: string) {
  return extractValidWhatsappFromText(asText(text));
}

function firstInstagram(text: string) {
  const safeText = asText(text);
  const url = safeText.match(/https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.]+\/?/i)?.[0];
  if (url) return url.replace(/\?.*$/, "");
  const handle = safeText.match(/(?:instagram|ig)\s*[:@]\s*([A-Za-z0-9_.]{3,30})/i)?.[1];
  return handle ? `https://instagram.com/${handle}` : null;
}

function firstWebsite(text: string) {
  const urls = asText(text).match(/https?:\/\/[^\s)>"']+/gi) || [];
  for (const url of urls) {
    const cleaned = url.replace(/[),.;]+$/, "");
    if (isDirectWebsiteUrl(cleaned)) return cleaned;
  }
  return null;
}

function sanitizeCandidate(lead: DiscoveredLead): DiscoveredLead {
  return sanitizeDiscoveredLead(lead);
}

function sourceIsInstagram(lead: DiscoveredLead) {
  return asText(lead.source_url).toLowerCase().includes("instagram.com");
}

function hasPriorityContact(lead: DiscoveredLead) {
  return isValidWhatsapp(lead.whatsapp, lead.public_text) || isValidEmail(lead.email);
}

function needsContactEnrichment(lead: DiscoveredLead) {
  const sanitized = sanitizeCandidate(lead);
  const bestChannel = pickBestChannel(sanitized, isValidWhatsapp(sanitized.whatsapp, sanitized.public_text) ? normalizeItalianPhone(sanitized.whatsapp) : null);
  const instagramOnly = Boolean(sanitized.instagram) && !sanitized.whatsapp && !sanitized.email && !sanitized.website;
  const instagramWouldBeMain = bestChannel === "instagram" && !hasPriorityContact(sanitized);

  return instagramOnly || instagramWouldBeMain || sourceIsInstagram(sanitized);
}

function companyNameLooksWeak(companyName: string, handle: string | null) {
  const name = asText(companyName);
  if (!name) return true;
  if (name.includes("@")) return true;
  if (/instagram|facebook|photos|videos|reels?/i.test(name)) return true;
  if (handle) {
    const normalizedName = normalizeComparableText(name);
    const normalizedHandle = normalizeComparableText(handle);
    if (normalizedName.includes(normalizedHandle)) return false;
  }
  const tokens = normalizeComparableText(name).split(" ").filter((token) => token.length >= 3);
  return tokens.length <= 1;
}

function websiteDomainStem(website: string | null | undefined) {
  if (!isDirectWebsiteUrl(website)) return null;
  try {
    const host = new URL(asText(website)).hostname.replace(/^www\./, "").toLowerCase();
    const stem = host.split(".")[0]?.replace(/[^a-z0-9]/g, "");
    return stem && stem.length >= 4 ? stem : null;
  } catch {
    return null;
  }
}

function buildEnrichmentQueries(lead: DiscoveredLead, campaign: Pick<CampaignRow, "city">, options: DiscoveryOptions = {}) {
  const deep = options.mode === "deep";
  const sanitized = sanitizeCandidate(lead);
  const city = lead.city || campaign.city;
  const company = lead.company_name;
  const handle = extractInstagramHandle(sanitized.instagram || sanitized.source_url);
  const weakName = companyNameLooksWeak(company, handle);
  const searchLabel = weakName && handle ? handle : company;
  const queries = new Set<string>();

  if (sourceIsInstagram(sanitized)) {
    queries.add(`${searchLabel} ${city} sito ufficiale`);
    queries.add(`${searchLabel} ${city} WhatsApp`);
    if (handle) {
      queries.add(`${handle} ${city} email contatti`);
      queries.add(`@${handle} ${city} sito email`);
    }
  }
  if (handle && needsContactEnrichment(sanitized)) {
    queries.add(`${handle} instagram ${city} sito`);
    queries.add(`${handle} ${city} email`);
    const domainStem = websiteDomainStem(sanitized.website);
    if (domainStem) queries.add(`${domainStem} ${city} contatti email`);
  }
  if (!sanitized.website) queries.add(`${searchLabel} ${city} sito ufficiale`);
  if (!sanitized.whatsapp) queries.add(`${searchLabel} ${city} WhatsApp`);
  if (!sanitized.email) queries.add(`${searchLabel} ${city} email contatti`);

  if (needsContactEnrichment(sanitized)) {
    queries.add(`${searchLabel} ${city} WhatsApp contatti`);
    queries.add(`${searchLabel} ${city} WhatsApp`);
    queries.add(`${searchLabel} ${city} contatti`);
    queries.add(`${searchLabel} ${city} telefono`);
    queries.add(`${searchLabel} ${city} sito`);
  }

  if (deep) {
    queries.add(`${searchLabel} ${city} Google Maps`);
    queries.add(`${searchLabel} ${city} prenotazioni`);
    queries.add(`${searchLabel} ${city} orari`);
    queries.add(`${searchLabel} ${city} Instagram`);
  }

  return Array.from(queries).slice(0, deep ? 14 : 9);
}

function millisecondsLeft(deadlineMs: number | null, fallbackMs: number) {
  if (!deadlineMs) return fallbackMs;
  return Math.max(0, Math.min(fallbackMs, deadlineMs - Date.now()));
}

async function searchSerpApi(query: string, campaign: Pick<CampaignRow, "country" | "language">, apiKey: string, num = 5, timeoutMs?: number) {
  if (!apiKey || !consumeSerpQuery()) return null;

  const effectiveTimeout = timeoutMs ?? Number(process.env.SERPAPI_TIMEOUT_MS || 8000);
  if (effectiveTimeout <= 0) return null;

  const url = new URL("https://serpapi.com/search.json");
  url.searchParams.set("engine", "google");
  url.searchParams.set("q", query);
  url.searchParams.set("hl", campaign.language || "it");
  const country = asText(campaign.country).toLowerCase();
  url.searchParams.set("gl", country.startsWith("ital") ? "it" : country || "it");
  url.searchParams.set("num", String(num));
  url.searchParams.set("api_key", apiKey);

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), effectiveTimeout);

  try {
    const response = await fetch(url, { headers: { Accept: "application/json" }, signal: controller.signal });
    if (!response.ok) return null;
    return (await response.json()) as SerpApiResponse;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function mergeEnrichment(base: DiscoveredLead, found: Partial<DiscoveredLead> & { public_text?: string | null; source_url?: string | null }) {
  const publicText = [base.public_text, found.public_text].filter(Boolean).join("\n");
  const whatsapp = found.whatsapp && isValidWhatsapp(found.whatsapp, publicText) ? normalizeItalianPhone(found.whatsapp) : base.whatsapp;
  const email = !base.email && isValidEmail(found.email) ? found.email || null : base.email;
  const website = !base.website && isDirectWebsiteUrl(found.website) ? found.website || null : base.website;
  const instagram = !base.instagram && isValidInstagram(found.instagram) ? found.instagram || null : base.instagram;

  return sanitizeCandidate({
    ...base,
    website,
    instagram,
    whatsapp,
    email,
    source_url: base.source_url || found.source_url || null,
    public_text: publicText || base.public_text
  });
}

function normalizeComparableText(value: string | null | undefined) {
  return asText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function companyTokens(companyName: string, city?: string | null) {
  const stopWords = new Set([
    "centro",
    "centri",
    "estetico",
    "estetica",
    "studio",
    "clinica",
    "salone",
    "beauty",
    "benessere",
    "srl",
    "snc",
    "sas",
    "spa",
    "di",
    "del",
    "della",
    "de",
    "la",
    "il",
    "lo",
    "le",
    "gli"
  ]);
  for (const token of normalizeComparableText(city).split(" ")) {
    if (token.length >= 3) stopWords.add(token);
  }
  const tokens = normalizeComparableText(companyName)
    .split(" ")
    .filter((token) => token.length >= 3 && !stopWords.has(token));

  return tokens.length ? tokens : normalizeComparableText(companyName).split(" ").filter((token) => token.length >= 3);
}

function instagramHandle(value: string | null | undefined) {
  if (!isValidInstagram(value)) return null;
  try {
    return new URL(asText(value)).pathname.replace(/^\/|\/$/g, "").toLowerCase();
  } catch {
    return null;
  }
}

function enrichmentResultMatchesLead(base: DiscoveredLead, text: string, sourceUrl?: string | null) {
  const normalizedText = normalizeComparableText([text, sourceUrl].filter(Boolean).join(" "));
  const normalizedCompany = normalizeComparableText(base.company_name);
  if (!normalizedText) return false;
  if (normalizedCompany && normalizedText.includes(normalizedCompany)) return true;

  const tokens = companyTokens(base.company_name, base.city);
  if (!tokens.length) return false;
  const matchedTokens = tokens.filter((token) => normalizedText.includes(token)).length;
  if (tokens.length === 1) return tokens[0].length >= 4 && matchedTokens === 1;
  if (matchedTokens >= Math.min(2, tokens.length)) return true;

  const handle = instagramHandle(base.instagram || base.source_url);
  return Boolean(handle && normalizedText.includes(normalizeComparableText(handle)));
}

function enrichmentFromOrganicResult(result: SerpApiOrganicResult, campaign: CampaignRow): Partial<DiscoveredLead> {
  const publicText = [result.title, result.snippet, result.displayed_link, result.link].filter(Boolean).join("\n");
  return {
    website: isDirectWebsiteUrl(result.link) ? result.link || null : firstWebsite(publicText),
    whatsapp: firstPhone(publicText),
    email: firstEmail(publicText),
    instagram: firstInstagram(publicText),
    source_url: result.link || null,
    public_text: publicText,
    sector: campaign.sector,
    city: campaign.city,
    country: campaign.country
  };
}

function enrichmentFromPlace(place: SerpApiPlace, campaign: CampaignRow): Partial<DiscoveredLead> {
  const website = place.website || place.links?.website || null;
  const publicText = [place.title, place.type, place.types?.join(", "), place.address, place.phone, website].filter(Boolean).join("\n");
  return {
    website: isDirectWebsiteUrl(website) ? website : firstWebsite(publicText),
    whatsapp: firstPhone(publicText),
    email: firstEmail(publicText),
    instagram: firstInstagram(publicText),
    source_url: isDirectWebsiteUrl(website) ? website : null,
    public_text: publicText,
    sector: campaign.sector,
    city: campaign.city,
    country: campaign.country
  };
}

export type ContactEnrichmentResult = {
  lead: DiscoveredLead;
  attempted: boolean;
  whatsappFound: boolean;
  emailFound: boolean;
  websiteFound: boolean;
  websiteCrawlAttempted: boolean;
};

async function crawlWebsiteContacts(lead: DiscoveredLead, deadlineMs: number | null) {
  const website = lead.website || (isDirectWebsiteUrl(lead.source_url) ? lead.source_url : null);
  if (!website || (lead.email && lead.whatsapp)) {
    return { lead, attempted: false };
  }

  const timeoutMs = millisecondsLeft(deadlineMs, Number(process.env.WEBSITE_ENRICHMENT_TIMEOUT_MS || 10000));
  if (timeoutMs <= 0) return { lead, attempted: false };

  const found = await enrichFromWebsite(website, timeoutMs, {
    emailOnly: Boolean(lead.whatsapp && !lead.email),
    allowGenericEmail: Boolean(lead.whatsapp && !lead.email)
  });
  if (!found.email && !found.whatsapp && !found.public_text) {
    return { lead, attempted: true };
  }

  return {
    lead: mergeEnrichment(lead, {
      website: found.website,
      email: found.email,
      whatsapp: found.whatsapp,
      public_text: found.public_text || undefined,
      source_url: found.source_url
    }),
    attempted: true
  };
}

async function enrichLeadWithSerpApi(lead: DiscoveredLead, campaign: CampaignRow, apiKey: string, deadlineMs: number | null = null, options: DiscoveryOptions = {}) {
  const deep = options.mode === "deep";
  let enriched = sanitizeCandidate(lead);
  const hadWhatsapp = Boolean(enriched.whatsapp);
  const hadEmail = Boolean(enriched.email);
  const hadWebsite = Boolean(enriched.website);

  const crawl = await crawlWebsiteContacts(enriched, deadlineMs);
  enriched = crawl.lead;

  const queries = buildEnrichmentQueries(enriched, campaign, options);
  const attempted = crawl.attempted || queries.length > 0;
  const missingTargetsFilled = () => Boolean(enriched.website) && Boolean(enriched.whatsapp) && Boolean(enriched.email);

  if (apiKey && serpEnrichmentEnabled() && !missingTargetsFilled() && needsContactEnrichment(enriched)) {
    for (const query of queries) {
      if (serpBudgetExhausted()) break;
      const fallbackTimeout = deep ? Number(process.env.SERPAPI_DEEP_TIMEOUT_MS || 20000) : Number(process.env.SERPAPI_TIMEOUT_MS || 8000);
      const queryTimeout = millisecondsLeft(deadlineMs, fallbackTimeout);
      if (queryTimeout <= 0) break;
      const data = await searchSerpApi(query, campaign, apiKey, deep ? 10 : 5, queryTimeout);
      if (!data) continue;

      for (const place of data.local_results?.places || []) {
        const found = enrichmentFromPlace(place, campaign);
        if (enrichmentResultMatchesLead(enriched, found.public_text || "", found.source_url)) {
          enriched = mergeEnrichment(enriched, found);
        }
      }
      for (const result of data.organic_results || []) {
        const found = enrichmentFromOrganicResult(result, campaign);
        if (enrichmentResultMatchesLead(enriched, found.public_text || "", found.source_url)) {
          enriched = mergeEnrichment(enriched, found);
        }
      }

      if (missingTargetsFilled()) break;
    }
  }

  if (!enriched.email && !enriched.whatsapp && enriched.website) {
    const secondCrawl = await crawlWebsiteContacts(enriched, deadlineMs);
    enriched = secondCrawl.lead;
  }

  return {
    lead: enriched,
    attempted,
    whatsappFound: !hadWhatsapp && Boolean(enriched.whatsapp),
    emailFound: !hadEmail && Boolean(enriched.email),
    websiteFound: !hadWebsite && Boolean(enriched.website),
    websiteCrawlAttempted: crawl.attempted
  };
}

export async function enrichDiscoveredLeadContacts(
  lead: DiscoveredLead,
  campaign: CampaignRow,
  options: DiscoveryOptions & { deadlineMs?: number | null } = {}
): Promise<ContactEnrichmentResult> {
  const apiKey = process.env.SERPAPI_API_KEY || "";
  if (!needsContactEnrichment(sanitizeCandidate(lead))) {
    const crawl = await crawlWebsiteContacts(sanitizeCandidate(lead), options.deadlineMs ?? null);
    return {
      lead: crawl.lead,
      attempted: crawl.attempted,
      whatsappFound: !lead.whatsapp && Boolean(crawl.lead.whatsapp),
      emailFound: !lead.email && Boolean(crawl.lead.email),
      websiteFound: !lead.website && Boolean(crawl.lead.website),
      websiteCrawlAttempted: crawl.attempted
    };
  }

  return enrichLeadWithSerpApi(lead, campaign, apiKey, options.deadlineMs ?? null, options);
}

function hasCompleteRegexExtraction(lead: DiscoveredLead, campaign: CampaignRow) {
  const sanitized = sanitizeCandidate(lead);
  if (!isLikelyBusinessName(sanitized.company_name, campaign)) return false;
  if (!asText(sanitized.company_name)) return false;
  return Boolean(sanitized.website) || hasPriorityContact(sanitized);
}

function provisionalScore(lead: DiscoveredLead, campaign: CampaignRow) {
  return scoreLead(sanitizeCandidate(lead), campaign);
}

function shouldSkipEnrichment(lead: DiscoveredLead, campaign: CampaignRow) {
  if (!shouldKeepCandidate(lead, campaign)) return true;
  const scored = provisionalScore(lead, campaign);
  return scored.breakdown.finalDecision === "auto_rejected";
}

function rankAndCapLeads(leads: DiscoveredLead[], campaign: CampaignRow, deep: boolean) {
  const cap = deep ? Math.max(campaign.limit_count, campaign.limit_count * 2) : campaign.limit_count;
  return leads
    .map((lead) => ({ lead, score: provisionalScore(lead, campaign).score }))
    .sort((a, b) => b.score - a.score || a.lead.company_name.localeCompare(b.lead.company_name))
    .slice(0, cap)
    .map((item) => item.lead);
}

async function extractDirectoryLeadsBatchWithOllama(
  sources: DiscoveredLead[],
  campaign: Pick<CampaignRow, "sector" | "city" | "country">,
  timeoutMs = 12000
) {
  if (!sources.length || timeoutMs <= 0) return [] as DiscoveredLead[];
  const prompt = `Questi risultati sembrano directory o liste. Non creare lead per le directory.
Estrai solo attivita' reali citate nei testi, usando solo informazioni presenti.

Campagna:
settore: ${campaign.sector}
area target: ${campaign.city}
paese: ${campaign.country}

${sources
  .map(
    (source, index) => `--- Sorgente ${index + 1} ---
company_hint: ${source.company_name}
url: ${source.source_url || "n/d"}
testo:
${source.public_text.slice(0, 1400)}`
  )
  .join("\n\n")}

Rispondi solo JSON:
{
  "leads": [
    {
      "source_index": 1,
      "company_name": "...",
      "website": null,
      "instagram": null,
      "whatsapp": null,
      "email": null
    }
  ]
}`;

  const parsed = await ollamaJson<{ leads?: Array<Partial<DiscoveredLead> & { source_index?: number }> }>(prompt, {
    timeoutMs,
    temperature: 0.1,
    model: ollamaModelFor("fast")
  });
  const extracted = parsed?.leads || [];

  return extracted
    .map((lead): DiscoveredLead | null => {
      const sourceIndex = Number(lead.source_index || 1) - 1;
      const source = sources[sourceIndex] || sources[0];
      const companyName = asText(lead.company_name);
      if (!companyName || !isLikelyBusinessName(companyName, campaign)) return null;
      const candidate: DiscoveredLead = {
        company_name: cleanCompanyName(companyName, campaign.sector),
        sector: campaign.sector,
        city: campaign.city,
        country: campaign.country,
        website: isDirectWebsiteUrl(lead.website) ? lead.website || null : null,
        instagram: isValidInstagram(lead.instagram) ? lead.instagram || null : null,
        whatsapp: asText(lead.whatsapp) ? normalizeItalianPhone(asText(lead.whatsapp)) : null,
        email: asText(lead.email) || null,
        source_url: source.source_url,
        public_text: `${source.public_text}\nEstratto da risultato directory: ${source.company_name}`,
        source_kind: "directory_extracted"
      };
      return sanitizeCandidate(candidate);
    })
    .filter((lead): lead is DiscoveredLead => Boolean(lead));
}

async function extractLeadWithOllama(source: DiscoveredLead, campaign: Pick<CampaignRow, "sector" | "city" | "country">, timeoutMs = 12000) {
  if (timeoutMs <= 0) return source;
  const prompt = `Estrai un lead commerciale da questo risultato pubblico.
Rispondi solo JSON con chiavi:
company_name, website, instagram, whatsapp, email.
Se un campo non e' presente usa null.
Settore campagna: ${campaign.sector}
Area target campagna: ${campaign.city}
Paese: ${campaign.country}
Testo pubblico:
${source.public_text}`;

  const parsed = await ollamaJson<Partial<DiscoveredLead>>(prompt, { timeoutMs, model: ollamaModelFor("fast") });
  if (!parsed?.company_name) return source;

  return {
    ...source,
    company_name: asText(parsed.company_name) || source.company_name,
    website: isDirectWebsiteUrl(parsed.website) ? parsed.website || null : source.website,
    instagram: isValidInstagram(parsed.instagram) ? parsed.instagram || null : source.instagram,
    whatsapp: asText(parsed.whatsapp) ? normalizeItalianPhone(asText(parsed.whatsapp)) : source.whatsapp,
    email: asText(parsed.email) || source.email
  };
}

function fromOrganicResult(result: SerpApiOrganicResult, campaign: CampaignRow): DiscoveredLead {
  const publicText = [result.title, result.snippet, result.displayed_link, result.link].filter(Boolean).join("\n");
  const sourceUrl = result.link || null;
  const instagram = firstInstagram(publicText) || (sourceUrl?.includes("instagram.com") ? sourceUrl : null);
  const directWebsite = isDirectWebsiteUrl(sourceUrl) && !sourceUrl?.includes("instagram.com") ? sourceUrl : null;

  return {
    company_name: cleanCompanyName(result.title, campaign.sector),
    sector: campaign.sector,
    city: campaign.city,
    country: campaign.country,
    website: directWebsite,
    instagram: isValidInstagram(instagram) ? instagram : null,
    whatsapp: firstPhone(publicText),
    email: firstEmail(publicText),
    source_url: sourceUrl,
    public_text: publicText,
    source_kind: "organic"
  };
}

function shouldKeepCandidate(lead: DiscoveredLead, campaign: CampaignRow) {
  const sanitized = sanitizeCandidate(lead);
  if (isDirectoryLikeLead(sanitized)) return false;
  if (!isLikelyBusinessName(sanitized.company_name, campaign)) return false;
  return true;
}

function dedupeCandidates(leads: DiscoveredLead[]) {
  const seen = new Set<string>();
  const unique: DiscoveredLead[] = [];

  for (const lead of leads) {
    const key = [
      asText(lead.google_place_id),
      asText(lead.website).replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, ""),
      asText(lead.email).toLowerCase(),
      lead.whatsapp,
      asText(lead.company_name).toLowerCase(),
      asText(lead.city).toLowerCase()
    ]
      .filter(Boolean)
      .join("|");

    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(lead);
  }

  return unique;
}

export async function discoverLeadsForCampaign(campaign: CampaignRow, options: DiscoveryOptions = {}) {
  const deep = options.mode === "deep";
  const provider = discoveryProviderName();
  const googleKey = googleMapsApiKey();
  const serpKey = process.env.SERPAPI_API_KEY || "";
  const usePlaces = (provider === "places" || provider === "hybrid") && Boolean(googleKey);
  const useSerp = (provider === "serpapi" || provider === "hybrid") && Boolean(serpKey);
  const maxDurationMs = deep ? Number(process.env.DISCOVERY_DEEP_MAX_MS || 3600000) : Number(process.env.DISCOVERY_MAX_MS || 45000);
  const deadlineMs = Date.now() + maxDurationMs;
  const hasTimeLeft = () => Date.now() < deadlineMs;
  const emptyStats: DiscoveryStats = {
    leadsFound: 0,
    candidatesReturned: 0,
    instagramOnlyLeads: 0,
    enrichmentAttempted: 0,
    whatsappFoundAfterEnrichment: 0,
    emailFoundAfterEnrichment: 0,
    finalLeadsSaved: 0
  };

  if (provider === "places" && !googleKey) {
    return {
      leads: [] as DiscoveredLead[],
      warning: "GOOGLE_MAPS_API_KEY mancante in .env.local",
      stats: emptyStats
    };
  }

  if (provider === "serpapi" && !serpKey) {
    return {
      leads: [] as DiscoveredLead[],
      warning: "SERPAPI_API_KEY mancante in .env.local",
      stats: emptyStats
    };
  }

  if (!usePlaces && !useSerp) {
    return {
      leads: [] as DiscoveredLead[],
      warning: "Nessun provider discovery configurato (places/serpapi/hybrid)",
      stats: emptyStats
    };
  }

  const candidates: DiscoveredLead[] = [];
  const directoryCandidates: DiscoveredLead[] = [];
  const stats: DiscoveryStats = { ...emptyStats };
  const queryRotationOffset = options.queryRotationOffset ?? getQueryRotationOffset(campaign.id);
  const queries = buildCampaignQueries(campaign, { ...options, queryRotationOffset });
  const targetResultBatch = deep ? Math.max(campaign.limit_count * 3, 80) : campaign.limit_count;
  const perQuery = Math.min(deep ? 20 : 10, Math.max(deep ? 8 : 3, Math.ceil(targetResultBatch / Math.max(queries.length, 1))));
  let providerWarning: string | null = null;

  for (const query of queries) {
    if (!hasTimeLeft() || serpBudgetExhausted()) break;
    const fallbackTimeout = deep ? Number(process.env.SERPAPI_DEEP_TIMEOUT_MS || 20000) : Number(process.env.SERPAPI_TIMEOUT_MS || 8000);
    const queryTimeout = millisecondsLeft(deadlineMs, fallbackTimeout);

    if (usePlaces) {
      const locality = inferLocalityFromQuery(query, campaign);
      const placesResult = await searchGooglePlaces(query, campaign, locality, { deep, timeoutMs: queryTimeout });
      if (placesResult.error && !providerWarning) providerWarning = placesResult.error;
      for (const candidate of placesResult.places) {
        if (isDirectoryLikeLead(candidate)) directoryCandidates.push(candidate);
        else candidates.push(candidate);
      }
    }

    if (useSerp && provider !== "places") {
      const data = await searchSerpApi(query, campaign, serpKey, perQuery, queryTimeout);
      if (!data) continue;

      for (const place of data.local_results?.places || []) {
        const candidate = leadFromLocalPlace(place, campaign, inferLocalityFromQuery(query, campaign));
        if (isDirectoryLikeLead(candidate)) directoryCandidates.push(candidate);
        else candidates.push(candidate);
      }
      for (const result of data.organic_results || []) {
        const candidate = fromOrganicResult(result, campaign);
        if (isDirectoryLikeLead(candidate)) directoryCandidates.push(candidate);
        else candidates.push(candidate);
      }
    }
  }
  stats.leadsFound = candidates.length + directoryCandidates.length;

  const skipInlineEnrichment =
    options.skipInlineEnrichment ??
    (usePlaces && !deep && process.env.DISCOVERY_SKIP_INLINE_ENRICHMENT !== "false");

  const extractedFromDirectories: DiscoveredLead[] = [];
  if (!skipInlineEnrichment) {
    const directoryBatch = dedupeCandidates(directoryCandidates).slice(0, deep ? 10 : 4);
    const batchSize = deep ? 3 : 2;
    for (let index = 0; index < directoryBatch.length; index += batchSize) {
      if (!hasTimeLeft()) break;
      const batch = directoryBatch.slice(index, index + batchSize);
      extractedFromDirectories.push(
        ...(await extractDirectoryLeadsBatchWithOllama(batch, campaign, millisecondsLeft(deadlineMs, deep ? 30000 : 12000)))
      );
    }
  }

  const unique = dedupeCandidates([...candidates, ...extractedFromDirectories]);
  const enriched: DiscoveredLead[] = [];
  for (const lead of unique) {
    const sanitizedLead = sanitizeCandidate(lead);
    if (shouldSkipEnrichment(sanitizedLead, campaign)) continue;
    if (!shouldKeepCandidate(sanitizedLead, campaign)) continue;

    if (skipInlineEnrichment) {
      if (sanitizedLead.instagram && !sanitizedLead.whatsapp && !sanitizedLead.email && !sanitizedLead.website) {
        stats.instagramOnlyLeads += 1;
      }
      enriched.push(sanitizedLead);
      continue;
    }

    if (!hasTimeLeft()) {
      enriched.push(sanitizedLead);
      continue;
    }

    let workingLead = sanitizedLead;
    if (!hasCompleteRegexExtraction(sanitizedLead, campaign)) {
      workingLead = sanitizeCandidate(
        await extractLeadWithOllama(sanitizedLead, campaign, millisecondsLeft(deadlineMs, deep ? 20000 : 8000))
      );
    }

    if (shouldSkipEnrichment(workingLead, campaign)) continue;

    if (workingLead.instagram && !workingLead.whatsapp && !workingLead.email && !workingLead.website) stats.instagramOnlyLeads += 1;

    let finalLead = workingLead;
    if (hasTimeLeft() && (needsContactEnrichment(workingLead) || Boolean(workingLead.website))) {
      const enrichment = await enrichLeadWithSerpApi(workingLead, campaign, serpKey, deadlineMs, options);
      if (enrichment.attempted) stats.enrichmentAttempted += 1;
      if (enrichment.whatsappFound) stats.whatsappFoundAfterEnrichment += 1;
      if (enrichment.emailFound) stats.emailFoundAfterEnrichment += 1;
      finalLead = enrichment.lead;
    }

    const enrichedLead = sanitizeCandidate(finalLead);
    if (shouldKeepCandidate(enrichedLead, campaign) && !shouldSkipEnrichment(enrichedLead, campaign)) enriched.push(enrichedLead);
  }

  const capped = rankAndCapLeads(enriched, campaign, deep);
  stats.candidatesReturned = capped.length;
  stats.finalLeadsSaved = capped.length;
  stats.queriesUsed = Math.max(0, serpBudgetInitial() - serpBudgetRemaining());
  const providerLabel = usePlaces && useSerp ? "hybrid" : usePlaces ? "google_places" : "serpapi";
  stats.provider = providerLabel;
  const warnings = [
    skipInlineEnrichment ? "Discovery fast: enrichment differito al backlog post-run." : null,
    hasTimeLeft() ? null : `Discovery interrotta dopo ${maxDurationMs}ms: risultati parziali salvati in modo sicuro.`,
    providerWarning ? `Places: ${providerWarning}` : null
  ].filter(Boolean);
  const warning = warnings.length ? warnings.join(" ") : null;

  return { leads: capped, warning, stats, provider: providerLabel };
}
