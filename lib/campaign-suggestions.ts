import { getDb } from "./db";
import { asText } from "./text";

export type CampaignSuggestion = {
  product: string;
  sector: string;
  city: string;
  reason: string;
  expected_channel: "whatsapp" | "email" | "instagram" | "mixed";
  priority: "high" | "medium" | "low";
  source_campaign_id: number | null;
};

type CampaignPerformance = {
  id: number;
  product: string;
  sector: string;
  city: string;
  min_score: number;
  total_leads: number;
  valid_leads: number;
  ready: number;
  needs_review: number;
  auto_rejected: number;
  whatsapp_leads: number;
  email_leads: number;
  instagram_leads: number;
  avg_score: number | null;
};

const nearbyCities: Record<string, string[]> = {
  vicenza: ["Verona", "Padova", "Schio", "Thiene", "Bassano del Grappa", "Montecchio Maggiore"],
  verona: ["Vicenza", "Padova", "Brescia", "Mantova", "Legnago"],
  padova: ["Vicenza", "Verona", "Treviso", "Venezia", "Rovigo"],
  treviso: ["Padova", "Venezia", "Mestre", "Vicenza", "Conegliano"],
  venezia: ["Mestre", "Treviso", "Padova", "Vicenza"],
  mestre: ["Venezia", "Treviso", "Padova"],
  schio: ["Thiene", "Vicenza", "Bassano del Grappa"],
  thiene: ["Schio", "Vicenza", "Bassano del Grappa"],
  "bassano del grappa": ["Vicenza", "Thiene", "Treviso", "Padova"]
};

const defaultCities = ["Vicenza", "Verona", "Padova", "Treviso", "Mestre"];

const sectorFamilies: Array<{ match: RegExp; alternatives: Array<{ sector: string; expected_channel: CampaignSuggestion["expected_channel"] }> }> = [
  {
    match: /estetic|beauty|benessere/i,
    alternatives: [
      { sector: "medicina estetica", expected_channel: "whatsapp" },
      { sector: "fisioterapia", expected_channel: "email" },
      { sector: "studi dentistici", expected_channel: "whatsapp" },
      { sector: "parrucchieri premium", expected_channel: "instagram" }
    ]
  },
  {
    match: /medicina|clinica|poliambulator/i,
    alternatives: [
      { sector: "centri estetici", expected_channel: "whatsapp" },
      { sector: "studi dentistici", expected_channel: "whatsapp" },
      { sector: "fisioterapia", expected_channel: "email" },
      { sector: "poliambulatori", expected_channel: "email" }
    ]
  },
  {
    match: /dent|odont/i,
    alternatives: [
      { sector: "medicina estetica", expected_channel: "whatsapp" },
      { sector: "poliambulatori", expected_channel: "email" },
      { sector: "fisioterapia", expected_channel: "email" }
    ]
  },
  {
    match: /fisioterapia|palestra|trainer/i,
    alternatives: [
      { sector: "studi dentistici", expected_channel: "whatsapp" },
      { sector: "medicina estetica", expected_channel: "whatsapp" },
      { sector: "poliambulatori", expected_channel: "email" }
    ]
  },
  {
    match: /immobiliar|autoscuol|officina|gommista/i,
    alternatives: [
      { sector: "agenzie immobiliari", expected_channel: "whatsapp" },
      { sector: "autoscuole", expected_channel: "whatsapp" },
      { sector: "officine gommisti", expected_channel: "whatsapp" }
    ]
  }
];

const fallbackSectors: Array<{ sector: string; expected_channel: CampaignSuggestion["expected_channel"] }> = [
  { sector: "centri estetici", expected_channel: "whatsapp" },
  { sector: "medicina estetica", expected_channel: "whatsapp" },
  { sector: "studi dentistici", expected_channel: "whatsapp" },
  { sector: "fisioterapia", expected_channel: "email" },
  { sector: "poliambulatori", expected_channel: "email" },
  { sector: "agenzie immobiliari", expected_channel: "whatsapp" }
];

function normalizeKey(value: string | null | undefined) {
  return asText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function campaignKey(product: string, sector: string, city: string) {
  return `${normalizeKey(product)}|${normalizeKey(sector)}|${normalizeKey(city)}`;
}

function getExistingCampaignKeys() {
  const rows = getDb().prepare("SELECT product, sector, city FROM campaigns").all() as Array<{ product: string; sector: string; city: string }>;
  return new Set(rows.map((row) => campaignKey(row.product, row.sector, row.city)));
}

function performanceRows() {
  return getDb()
    .prepare(
      `SELECT
        campaigns.id,
        campaigns.product,
        campaigns.sector,
        campaigns.city,
        campaigns.min_score,
        COUNT(leads.id) AS total_leads,
        SUM(CASE WHEN leads.score >= campaigns.min_score THEN 1 ELSE 0 END) AS valid_leads,
        SUM(CASE WHEN leads.status IN ('ready_to_contact', 'ready_to_send') THEN 1 ELSE 0 END) AS ready,
        SUM(CASE WHEN leads.status = 'needs_review' THEN 1 ELSE 0 END) AS needs_review,
        SUM(CASE WHEN leads.status IN ('auto_rejected', 'not_qualified', 'low_score', 'invalid') THEN 1 ELSE 0 END) AS auto_rejected,
        SUM(CASE WHEN leads.best_channel = 'whatsapp' THEN 1 ELSE 0 END) AS whatsapp_leads,
        SUM(CASE WHEN leads.best_channel = 'email' THEN 1 ELSE 0 END) AS email_leads,
        SUM(CASE WHEN leads.best_channel = 'instagram' THEN 1 ELSE 0 END) AS instagram_leads,
        ROUND(AVG(leads.score), 1) AS avg_score
       FROM campaigns
       LEFT JOIN leads ON leads.campaign_id = campaigns.id
       WHERE campaigns.status = 'active'
       GROUP BY campaigns.id
       ORDER BY campaigns.id ASC`
    )
    .all() as CampaignPerformance[];
}

function citiesNear(city: string) {
  const key = normalizeKey(city);
  const direct = nearbyCities[key] || defaultCities;
  return direct.filter((item) => normalizeKey(item) !== key);
}

function sectorAlternatives(sector: string) {
  return sectorFamilies.find((family) => family.match.test(sector))?.alternatives || fallbackSectors;
}

function expectedFromCampaign(campaign: CampaignPerformance): CampaignSuggestion["expected_channel"] {
  if (campaign.whatsapp_leads >= campaign.email_leads && campaign.whatsapp_leads >= campaign.instagram_leads) return "whatsapp";
  if (campaign.email_leads >= campaign.instagram_leads) return "email";
  if (campaign.instagram_leads > 0) return "instagram";
  return "whatsapp";
}

function priorityRank(priority: CampaignSuggestion["priority"]) {
  if (priority === "high") return 1;
  if (priority === "medium") return 2;
  return 3;
}

export function buildCampaignSuggestions(limit = 12): CampaignSuggestion[] {
  const rows = performanceRows();
  const existing = getExistingCampaignKeys();
  const suggestions = new Map<string, CampaignSuggestion>();

  function add(suggestion: CampaignSuggestion) {
    const key = campaignKey(suggestion.product, suggestion.sector, suggestion.city);
    if (existing.has(key)) return;
    const current = suggestions.get(key);
    if (!current || priorityRank(suggestion.priority) < priorityRank(current.priority)) {
      suggestions.set(key, suggestion);
    }
  }

  if (!rows.length) {
    for (const city of ["Vicenza", "Verona", "Padova"]) {
      add({
        product: "soreya",
        sector: "centri estetici",
        city,
        reason: "Nessuna campagna attiva: parti da un settore e da un'area target ad alta probabilità di richieste via WhatsApp.",
        expected_channel: "whatsapp",
        priority: city === "Vicenza" ? "high" : "medium",
        source_campaign_id: null
      });
    }
    return Array.from(suggestions.values()).slice(0, limit);
  }

  for (const campaign of rows) {
    const validRate = campaign.total_leads ? campaign.valid_leads / campaign.total_leads : 0;
    const rejectRate = campaign.total_leads ? campaign.auto_rejected / campaign.total_leads : 0;
    const instagramDominates = campaign.instagram_leads > campaign.whatsapp_leads + campaign.email_leads;
    const fewValid = campaign.valid_leads < 5 || campaign.ready < 3;
    const expected = expectedFromCampaign(campaign);

    if (fewValid) {
      for (const city of citiesNear(campaign.city).slice(0, 3)) {
        add({
          product: campaign.product,
          sector: campaign.sector,
          city,
          reason: `Pochi lead validi per "${campaign.sector} ${campaign.city}" (${campaign.valid_leads} validi, ${campaign.ready} ready): prova un'area target vicina con lo stesso posizionamento.`,
          expected_channel: expected === "instagram" ? "whatsapp" : expected,
          priority: campaign.valid_leads <= 2 ? "high" : "medium",
          source_campaign_id: campaign.id
        });
      }
    }

    if (rejectRate > 0.45 || campaign.ready === 0) {
      for (const alternative of sectorAlternatives(campaign.sector).slice(0, 3)) {
        add({
          product: campaign.product,
          sector: alternative.sector,
          city: campaign.city,
          reason: `La campagna "${campaign.sector} ${campaign.city}" produce molti scarti o pochi ready: testa un settore adiacente con agenda e richieste ricorrenti.`,
          expected_channel: alternative.expected_channel,
          priority: rejectRate > 0.65 || campaign.ready === 0 ? "high" : "medium",
          source_campaign_id: campaign.id
        });
      }
    }

    if (instagramDominates) {
      for (const alternative of sectorAlternatives(campaign.sector).slice(0, 2)) {
        add({
          product: campaign.product,
          sector: alternative.sector,
          city: campaign.city,
          reason: `Su "${campaign.sector} ${campaign.city}" Instagram domina i contatti: prova un target con maggiore probabilità di WhatsApp/email diretto.`,
          expected_channel: alternative.expected_channel === "instagram" ? "whatsapp" : alternative.expected_channel,
          priority: "medium",
          source_campaign_id: campaign.id
        });
      }
    }

    if (campaign.ready >= 5 || validRate >= 0.45) {
      for (const city of citiesNear(campaign.city).slice(0, 2)) {
        add({
          product: campaign.product,
          sector: campaign.sector,
          city,
          reason: `La campagna "${campaign.sector} ${campaign.city}" sta dando segnali buoni (${campaign.ready} ready, score medio ${campaign.avg_score || "n/d"}): prova un'area target vicina con lo stesso approccio.`,
          expected_channel: expected,
          priority: campaign.ready >= 8 ? "high" : "medium",
          source_campaign_id: campaign.id
        });
      }
    }
  }

  return Array.from(suggestions.values())
    .sort((a, b) => priorityRank(a.priority) - priorityRank(b.priority) || a.product.localeCompare(b.product) || a.city.localeCompare(b.city))
    .slice(0, limit);
}
