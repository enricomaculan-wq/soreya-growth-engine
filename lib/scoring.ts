import type { CampaignRow, LeadRow } from "./db";
import { targetAreaMatches } from "./area-target";
import { normalizePhoneForWaMe } from "./phone";
import { asText } from "./text";

export type LeadScoringInput = Pick<
  LeadRow,
  "company_name" | "sector" | "city" | "website" | "instagram" | "whatsapp" | "email" | "public_text" | "source_url"
> & {
  source_kind?: "local_place" | "organic" | "directory_extracted" | null;
};

export type ScoreResult = {
  score: number;
  reason: string;
  bestChannel: string;
  normalizedWhatsapp: string | null;
  breakdown: ScoreBreakdown;
};

export type ScoreDecision = "ready_to_send" | "needs_review" | "auto_rejected";

export type ScoreBreakdown = {
  sectorScore: number;
  channelScore: number;
  qualityScore: number;
  needScore: number;
  completenessScore: number;
  blockingReasons: string[];
  finalDecision: ScoreDecision;
  labels: {
    sector: string;
    channel: string;
    quality: string;
    need: string;
    completeness: string;
  };
};

const appointmentWords = [
  "appuntamento",
  "appuntamenti",
  "prenota",
  "prenotazioni",
  "booking",
  "agenda",
  "calendario",
  "orari",
  "trattamenti",
  "visita",
  "urgenze"
];

const needSignalWords = [
  "prenota",
  "prenotare",
  "prenotazioni",
  "appuntamento",
  "appuntamenti",
  "whatsapp",
  "trattamenti",
  "consulenza",
  "disponibilità",
  "disponibilita",
  "contatti",
  "prima visita",
  "richiedi informazioni",
  "agenda"
];

export const directoryLikePhrases = [
  "i migliori",
  "migliori",
  "classifica",
  "top",
  "lista",
  "directory",
  "pagine gialle",
  "tripadvisor",
  "treatwell",
  "trip",
  "booking",
  "reddit",
  "facebook search",
  "instagram explore"
] as const;

const directoryHosts = [
  "paginegialle.it",
  "paginebianche.it",
  "tripadvisor.",
  "treatwell.",
  "booking.",
  "reddit.",
  "yelp.",
  "fresha.com",
  "prontopro.it",
  "virgilio.it",
  "facebook.com/search",
  "instagram.com/explore"
];

export function normalizeItalianPhone(value: string | null | undefined) {
  return normalizePhoneForWaMe(value) || null;
}

export function looksLikeItalianFixedLine(value: string | null | undefined) {
  const normalized = normalizeItalianPhone(value);
  if (!normalized) return false;
  const local = normalized.startsWith("39") ? normalized.slice(2) : normalized;
  return /^0(2|6|4[459]|3|5|7|8|9)\d+/.test(local);
}

function italianLocalNumber(value: string | null | undefined) {
  const normalized = normalizeItalianPhone(value);
  if (!normalized) return null;
  return normalized.startsWith("39") ? normalized.slice(2) : normalized;
}

function looksLikeItalianMobile(value: string | null | undefined) {
  const local = italianLocalNumber(value);
  return Boolean(local && /^3\d{8,10}$/.test(local));
}

function hasWhatsappLabelImmediatelyBefore(text: string, index: number) {
  const before = text.slice(Math.max(0, index - 36), index);
  return /(?:whats\s?app|wa\.me|scrivici\s+su\s+whats\s?app|\bwa\b)\s*[:.\-–—/]?\s*$/i.test(before);
}

function phoneCandidatesFromText(text: string) {
  const matches: Array<{ normalized: string; mobile: boolean; explicitWhatsapp: boolean }> = [];
  const pattern = /(?:\+39|0039|39)?[\s./()_-]*(?:3\d{2}|0\d{1,4})[\s./()_-]*\d{2,4}[\s./()_-]*\d{2,4}(?:[\s./()_-]*\d{1,4})?/g;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text))) {
    const normalized = normalizeItalianPhone(match[0]);
    const local = italianLocalNumber(normalized);
    if (!normalized || !local || local.length < 8 || local.length > 11) continue;
    matches.push({
      normalized,
      mobile: looksLikeItalianMobile(normalized),
      explicitWhatsapp: hasWhatsappLabelImmediatelyBefore(text, match.index)
    });
  }

  return matches;
}

export function extractValidWhatsappFromText(text: string | null | undefined) {
  const candidates = phoneCandidatesFromText(asText(text));
  return candidates.find((candidate) => candidate.mobile)?.normalized || candidates.find((candidate) => candidate.explicitWhatsapp)?.normalized || null;
}

export function isValidWhatsapp(value: string | null | undefined, publicText?: string | null) {
  const normalized = normalizeItalianPhone(value);
  if (!normalized) return false;

  if (looksLikeItalianMobile(normalized)) return true;
  if (!publicText) return false;
  const bestNumberInText = extractValidWhatsappFromText(publicText);
  if (looksLikeItalianFixedLine(normalized) && bestNumberInText && bestNumberInText !== normalized && looksLikeItalianMobile(bestNumberInText)) {
    return false;
  }
  return phoneCandidatesFromText(publicText).some((candidate) => candidate.normalized === normalized && candidate.explicitWhatsapp);
}

export function isPecEmail(value: string | null | undefined) {
  const text = asText(value).trim().toLowerCase();
  if (!text.includes("@")) return false;
  const domain = text.split("@")[1] || "";
  return domain === "pec.it" || domain.endsWith(".pec.it") || domain.endsWith("legalmail.it");
}

export function isValidEmail(value: string | null | undefined) {
  const text = asText(value).trim();
  if (isPecEmail(text)) return false;
  return Boolean(text && /^[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}$/i.test(text));
}

export function isValidInstagram(value: string | null | undefined) {
  const normalized = asText(value).trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.includes("instagram.com/explore") || normalized.includes("instagram.com/p/")) return false;
  return /^https?:\/\/(?:www\.)?instagram\.com\/[a-z0-9_.]{3,30}\/?$/.test(normalized);
}

function cleanComparable(value: string | null | undefined) {
  return asText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function containsDirectoryPhrase(value: string | null | undefined) {
  const text = cleanComparable(value);
  if (!text) return false;
  return directoryLikePhrases.some((phrase) => text.includes(phrase));
}

export function isDirectorySourceUrl(value: string | null | undefined) {
  if (!value) return false;
  const normalized = cleanComparable(value);
  return directoryHosts.some((host) => normalized.includes(host));
}

export function isDirectWebsiteUrl(value: string | null | undefined) {
  const text = asText(value).trim();
  if (!text) return false;
  if (isDirectorySourceUrl(text)) return false;
  try {
    const url = new URL(text);
    if (!["http:", "https:"].includes(url.protocol)) return false;
    const host = url.hostname.toLowerCase();
    if (host.includes("instagram.com")) return false;
    if (host.includes("facebook.com") || host.includes("linkedin.com") || host.includes("tiktok.com")) return false;
    if (host.includes("linktr.ee") || host.includes("wa.me") || host.includes("whatsapp.com")) return false;
    if (host.includes("google.") || host.includes("bing.") || host.includes("yahoo.")) return false;
    return true;
  } catch {
    return false;
  }
}

export function isDirectoryLikeLead(lead: Pick<LeadScoringInput, "company_name" | "website" | "source_url" | "public_text">) {
  return (
    containsDirectoryPhrase(lead.company_name) ||
    isDirectorySourceUrl(lead.website) ||
    isDirectorySourceUrl(lead.source_url) ||
    containsDirectoryPhrase(lead.public_text?.split("\n").slice(0, 2).join(" "))
  );
}

export function isLikelyBusinessName(name: string | null | undefined, campaign?: Pick<CampaignRow, "sector" | "city">) {
  const text = cleanComparable(name);
  if (!text || text.length < 2 || text.length > 90) return false;
  if (containsDirectoryPhrase(text)) return false;
  if (/^https?:\/\//.test(text) || text.startsWith("www.")) return false;
  if (!/[a-z]/i.test(text)) return false;

  const sector = cleanComparable(campaign?.sector);
  const city = cleanComparable(campaign?.city);
  if (sector && (text === sector || text === `${sector} ${city}`.trim() || text === `${sector} a ${city}`.trim())) return false;
  if (sector && city && text.includes(sector) && text.includes(city) && text.split(" ").length <= sector.split(" ").length + city.split(" ").length + 2) {
    return false;
  }
  if (/^(centri|studi|saloni|negozi)\s+/.test(text) && city && text.endsWith(city)) return false;
  if (/^(risultati|ricerca|cerca|trova|prenota online|opinioni|recensioni)\b/.test(text)) return false;

  return true;
}

export function getChannelAvailability(lead: LeadScoringInput) {
  const whatsapp = isValidWhatsapp(lead.whatsapp, lead.public_text);
  return {
    website: isDirectWebsiteUrl(lead.website),
    whatsapp,
    email: isValidEmail(lead.email),
    instagram: isValidInstagram(lead.instagram)
  };
}

export function hasDirectContact(lead: LeadScoringInput) {
  const availability = getChannelAvailability(lead);
  return availability.website || availability.whatsapp || availability.email || availability.instagram;
}

export function pickBestChannel(lead: LeadScoringInput, validWhatsapp: string | null) {
  if (validWhatsapp) return "whatsapp";
  if (isValidEmail(lead.email)) return "email";
  if (isValidInstagram(lead.instagram)) return "instagram";
  return "copy_only";
}

function sectorSearchTerms(sector: string) {
  const terms = new Set<string>();
  for (const word of cleanComparable(sector).split(/\s+/)) {
    if (word.length <= 3) continue;
    terms.add(word);

    if (word.startsWith("centr")) {
      terms.add("centro");
      terms.add("centri");
    }
    if (word.startsWith("estetic")) {
      terms.add("estetic");
      terms.add("estetica");
      terms.add("estetico");
      terms.add("estetici");
      terms.add("estetiche");
    }
    if (word.endsWith("i")) {
      terms.add(`${word.slice(0, -1)}o`);
      terms.add(`${word.slice(0, -1)}a`);
    }
  }
  return Array.from(terms);
}

export function assessLeadQuality(lead: LeadScoringInput, campaign?: Pick<CampaignRow, "sector" | "city">) {
  const publicMatchText = [
    lead.company_name,
    lead.website,
    lead.instagram,
    lead.email,
    lead.source_url,
    lead.public_text
  ]
    .map(asText)
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  const campaignSector = asText(campaign?.sector).toLowerCase();
  const campaignCity = asText(campaign?.city);
  const sectorTerms = sectorSearchTerms(campaignSector);
  const sourceIsLocalPlace = lead.source_kind === "local_place";
  const sectorMatch =
    sectorTerms.length === 0 ||
    sectorTerms.some((word) => publicMatchText.includes(word)) ||
    (sourceIsLocalPlace && Boolean(campaignSector));
  const cityMatch = campaignCity ? targetAreaMatches(campaignCity, { text: publicMatchText, leadCity: lead.city, sourceIsLocalPlace }) : true;
  const appointmentMatch = appointmentWords.some((word) => publicMatchText.includes(word));
  const availability = getChannelAvailability(lead);
  const validWhatsapp = availability.whatsapp ? normalizeItalianPhone(lead.whatsapp) : null;
  const directContactCount = Object.values(availability).filter(Boolean).length;

  return {
    directoryLike: isDirectoryLikeLead(lead),
    businessName: isLikelyBusinessName(lead.company_name, campaign),
    sectorMatch,
    cityMatch,
    appointmentMatch,
    availability,
    directContactCount,
    hasDirectContact: directContactCount > 0,
    validWhatsapp
  };
}

function joinedLeadText(lead: LeadScoringInput, campaign?: Pick<CampaignRow, "sector" | "city">) {
  return cleanComparable(
    [
      lead.company_name,
      lead.sector,
      lead.city,
      lead.website,
      lead.instagram,
      lead.email,
      lead.source_url,
      lead.public_text,
      campaign?.sector,
      campaign?.city
    ]
      .map(asText)
      .filter(Boolean)
      .join(" ")
  );
}

function containsAny(text: string, terms: string[]) {
  return terms.some((term) => text.includes(cleanComparable(term)));
}

function deterministicSectorScore(lead: LeadScoringInput, campaign?: Pick<CampaignRow, "sector" | "city">) {
  const text = joinedLeadText(lead, campaign);
  const perfectTerms = [
    "centro estetico",
    "centri estetici",
    "estetica",
    "medicina estetica",
    "dentista",
    "dentisti",
    "studio dentistico",
    "fisioterapia",
    "fisioterapista",
    "poliambulatorio",
    "poliambulatori",
    "agenzia immobiliare",
    "immobiliare",
    "autoscuola",
    "officina",
    "gommista"
  ];
  const goodTerms = [
    "parrucchiere",
    "parrucchieri",
    "hair salon",
    "palestra boutique",
    "personal trainer",
    "consulente",
    "consulenza",
    "studio professionale",
    "commercialista",
    "avvocato",
    "architetto"
  ];
  const genericAgendaTerms = [
    "studio",
    "clinica",
    "salone",
    "centro",
    "ambulatorio",
    "agenzia",
    "appuntamento",
    "appuntamenti",
    "prenota",
    "orari",
    "contatti"
  ];

  if (containsAny(text, perfectTerms)) {
    return { score: 3, label: "settore perfetto per Soreya" };
  }
  if (containsAny(text, goodTerms)) {
    return { score: 2, label: "settore buono per Soreya" };
  }
  if (containsAny(text, genericAgendaTerms)) {
    return { score: 1, label: "attività generica con possibile agenda" };
  }
  return { score: 0, label: "settore non coerente" };
}

function hasAnyPhone(lead: LeadScoringInput) {
  const text = [lead.whatsapp, lead.public_text, lead.source_url].map(asText).filter(Boolean).join(" ");
  return /(?:\+39|0039|39)?[\s./()_-]*(?:3\d{2}|0\d{1,4})[\s./()_-]*\d{2,4}[\s./()_-]*\d{2,4}/.test(text);
}

function deterministicChannelScore(lead: LeadScoringInput, normalizedWhatsapp: string | null) {
  if (normalizedWhatsapp) return { score: 3, label: "WhatsApp valido" };
  if (isValidEmail(lead.email)) return { score: 2, label: "email diretta trovata" };
  if (isValidInstagram(lead.instagram)) return { score: 1, label: "solo Instagram" };
  return { score: 0, label: "nessun canale utile" };
}

function deterministicQualityScore(quality: ReturnType<typeof assessLeadQuality>) {
  if (quality.directoryLike) return { score: 0, label: "directory/listicle/articolo/generico" };
  if (quality.businessName && quality.cityMatch && quality.sectorMatch) return { score: 2, label: "attività reale, fonte e area target coerenti" };
  if (quality.businessName) return { score: 1, label: "nome plausibile ma dati parziali" };
  return { score: 0, label: "nome non affidabile" };
}

function deterministicNeedScore(lead: LeadScoringInput) {
  const text = cleanComparable([lead.public_text, lead.source_url, lead.website, lead.instagram].map(asText).filter(Boolean).join(" "));
  return containsAny(text, needSignalWords) ? { score: 1, label: "segnali appuntamento/richiesta" } : { score: 0, label: "nessun segnale di bisogno" };
}

function deterministicCompletenessScore(lead: LeadScoringInput, normalizedWhatsapp: string | null) {
  const count = [
    isDirectWebsiteUrl(lead.website),
    Boolean(normalizedWhatsapp),
    isValidEmail(lead.email),
    isValidInstagram(lead.instagram),
    hasAnyPhone(lead),
    Boolean(lead.city)
  ].filter(Boolean).length;

  return count >= 2 ? { score: 1, label: "dati completi" } : { score: 0, label: "dati incompleti" };
}

function reasonFromBreakdown(breakdown: ScoreBreakdown) {
  const lines = [
    `+${breakdown.sectorScore} ${breakdown.labels.sector}`,
    `+${breakdown.channelScore} ${breakdown.labels.channel}`,
    `+${breakdown.qualityScore} ${breakdown.labels.quality}`,
    `+${breakdown.needScore} ${breakdown.labels.need}`,
    `+${breakdown.completenessScore} ${breakdown.labels.completeness}`
  ];
  if (breakdown.blockingReasons.length) lines.push(`blocchi: ${breakdown.blockingReasons.join(", ")}`);
  lines.push(`decisione: ${breakdown.finalDecision}`);
  return lines.join(", ");
}

export function scoreLead(lead: LeadScoringInput, campaign?: Pick<CampaignRow, "sector" | "city">): ScoreResult {
  const quality = assessLeadQuality(lead, campaign);
  const sector = deterministicSectorScore(lead, campaign);
  const channel = deterministicChannelScore(lead, quality.validWhatsapp);
  const qualityScore = deterministicQualityScore(quality);
  const need = deterministicNeedScore(lead);
  const completeness = deterministicCompletenessScore(lead, quality.validWhatsapp);
  const blockingReasons: string[] = [];
  const hasPriorityChannel = Boolean(quality.validWhatsapp) || isValidEmail(lead.email);
  const onlyInstagram = !hasPriorityChannel && isValidInstagram(lead.instagram);

  if (quality.directoryLike) blockingReasons.push("directory/listicle/articolo");
  if (sector.score === 0 || !quality.sectorMatch) blockingReasons.push("settore non coerente");
  if (!quality.cityMatch) blockingReasons.push("area target non coerente con campagna");
  if (channel.score === 0) blockingReasons.push("nessun canale valido");
  if (onlyInstagram) blockingReasons.push("canale debole: solo Instagram");
  if (lead.whatsapp && !quality.validWhatsapp && looksLikeItalianFixedLine(lead.whatsapp)) {
    blockingReasons.push("telefono fisso non trattato come WhatsApp");
  }

  const rawScore = sector.score + channel.score + qualityScore.score + need.score + completeness.score;
  let cappedScore = rawScore;
  if (quality.directoryLike) cappedScore = Math.min(cappedScore, 3);
  if (channel.score === 0) cappedScore = Math.min(cappedScore, 6);
  if (onlyInstagram) cappedScore = Math.min(cappedScore, 7);
  const score = Math.max(1, Math.min(10, cappedScore));
  let finalDecision: ScoreDecision;

  if (quality.directoryLike || sector.score === 0 || !quality.sectorMatch) {
    finalDecision = "auto_rejected";
  } else if (!quality.cityMatch || channel.score === 0) {
    finalDecision = score <= 5 ? "auto_rejected" : "needs_review";
  } else if (onlyInstagram) {
    finalDecision = "needs_review";
  } else if (score >= 8) {
    finalDecision = "ready_to_send";
  } else if (score >= 6) {
    finalDecision = "needs_review";
  } else {
    finalDecision = "auto_rejected";
  }

  const breakdown: ScoreBreakdown = {
    sectorScore: sector.score,
    channelScore: channel.score,
    qualityScore: qualityScore.score,
    needScore: need.score,
    completenessScore: completeness.score,
    blockingReasons,
    finalDecision,
    labels: {
      sector: sector.label,
      channel: channel.label,
      quality: qualityScore.label,
      need: need.label,
      completeness: completeness.label
    }
  };

  return {
    score,
    reason: reasonFromBreakdown(breakdown),
    bestChannel: pickBestChannel(lead, quality.validWhatsapp),
    normalizedWhatsapp: quality.validWhatsapp,
    breakdown
  };
}
