import { asText } from "./text";

const venetoProvinceLocalities: Record<string, string[]> = {
  vicenza: [
    "Vicenza",
    "Bassano del Grappa",
    "Schio",
    "Thiene",
    "Arzignano",
    "Valdagno",
    "Montecchio Maggiore",
    "Lonigo",
    "Marostica",
    "Dueville"
  ],
  verona: [
    "Verona",
    "Villafranca di Verona",
    "Legnago",
    "San Bonifacio",
    "Bussolengo",
    "Peschiera del Garda",
    "Cerea",
    "Negrar",
    "Bovolone",
    "San Giovanni Lupatoto"
  ],
  padova: [
    "Padova",
    "Abano Terme",
    "Selvazzano Dentro",
    "Albignasego",
    "Cittadella",
    "Este",
    "Monselice",
    "Piove di Sacco",
    "Vigonza",
    "Camposampiero"
  ],
  treviso: [
    "Treviso",
    "Conegliano",
    "Montebelluna",
    "Castelfranco Veneto",
    "Vittorio Veneto",
    "Mogliano Veneto",
    "Oderzo",
    "Paese",
    "Villorba",
    "Preganziol"
  ],
  venezia: [
    "Venezia",
    "Mestre",
    "Marghera",
    "Chioggia",
    "San Donà di Piave",
    "Jesolo",
    "Mira",
    "Mirano",
    "Portogruaro",
    "Dolo"
  ]
};

const provinceLabels: Record<string, string> = {
  vicenza: "Vicenza",
  verona: "Verona",
  padova: "Padova",
  treviso: "Treviso",
  venezia: "Venezia"
};

const venetoRegionLocalities = [
  "Vicenza",
  "Verona",
  "Padova",
  "Treviso",
  "Venezia",
  "Mestre",
  "Bassano del Grappa",
  "Schio",
  "Conegliano",
  "Villafranca di Verona"
];

export function normalizeAreaTarget(value: string | null | undefined) {
  return asText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function provinceKeyForArea(area: string | null | undefined) {
  const normalized = normalizeAreaTarget(area);
  if (!normalized) return null;

  for (const key of Object.keys(venetoProvinceLocalities)) {
    if (normalized.includes(`provincia di ${key}`) || normalized.includes(`${key} e provincia`)) return key;
  }

  return null;
}

export function isExpandedTargetArea(area: string | null | undefined) {
  return Boolean(provinceKeyForArea(area)) || normalizeAreaTarget(area) === "veneto";
}

export function targetAreaLocalities(area: string | null | undefined, max = 10) {
  const trimmed = asText(area).trim();
  if (trimmed.includes(",")) {
    return trimmed
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean)
      .slice(0, max);
  }

  const provinceKey = provinceKeyForArea(area);
  if (provinceKey) return venetoProvinceLocalities[provinceKey].slice(0, max);
  if (normalizeAreaTarget(area) === "veneto") return venetoRegionLocalities.slice(0, max);

  return trimmed ? [trimmed] : [];
}

export function hasMultiLocalityTarget(area: string | null | undefined) {
  return asText(area).includes(",") || isExpandedTargetArea(area);
}

export function targetAreaBroadLabels(area: string | null | undefined) {
  const trimmed = asText(area).trim();
  const provinceKey = provinceKeyForArea(area);
  if (!provinceKey) return trimmed ? [trimmed] : [];

  const province = provinceLabels[provinceKey];
  return Array.from(new Set([trimmed, `Provincia di ${province}`, `${province} e provincia`].filter(Boolean)));
}

function containsNormalizedTerm(text: string, term: string) {
  if (!term) return false;
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\s)${escaped}(\\s|$)`).test(text);
}

export function targetAreaMatches(
  area: string | null | undefined,
  input: { text?: string | null; leadCity?: string | null; sourceIsLocalPlace?: boolean } = {}
) {
  const normalizedArea = normalizeAreaTarget(area);
  if (!normalizedArea) return true;

  const normalizedText = normalizeAreaTarget(input.text);
  const normalizedLeadCity = normalizeAreaTarget(input.leadCity);
  const normalizedTerms = Array.from(
    new Set([...targetAreaBroadLabels(area), ...targetAreaLocalities(area, 10)].map((term) => normalizeAreaTarget(term)).filter(Boolean))
  );

  if (normalizedLeadCity) {
    if (normalizedTerms.some((term) => normalizedLeadCity === term || normalizedLeadCity.includes(term))) return true;
    if (input.sourceIsLocalPlace && normalizedLeadCity === normalizedArea) return true;
  }

  return normalizedTerms.some((term) => containsNormalizedTerm(normalizedText, term));
}
