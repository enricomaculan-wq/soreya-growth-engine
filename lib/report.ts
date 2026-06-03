import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildCampaignSuggestions } from "./campaign-suggestions";
import { localIsoDate } from "./dates";
import { getDb } from "./db";
import { asText } from "./text";

export type NightlyReportContext = {
  status?: "running" | "completed" | "completed_with_warnings" | "failed";
  mode?: "manual" | "nightly" | "deep";
  campaigns: number;
  campaignsProcessed?: number;
  discovery: Array<{
    campaignId: number;
    found: number;
    created: number;
    deduped: number;
    leadsFound: number;
    candidatesSavedToCrm?: number;
    qualified?: number;
    readyToContact?: number;
    lowScore?: number;
    missingContact?: number;
    duplicateSuppressed?: number;
    instagramOnlyLeads: number;
    enrichmentAttempted: number;
    whatsappFoundAfterEnrichment: number;
    emailFoundAfterEnrichment: number;
    finalLeadsSaved: number;
    suppressed?: number;
    provider?: string | null;
    queriesUsed?: number;
    logs: string[];
    warning: string | null;
  }>;
  discoveryProvider?: string | null;
  draftMessages: number;
  dedupe?: {
    scannedLeads: number;
    duplicateGroupsFound: number;
    mergedLeads: number;
    duplicatesMarked: number;
    contactsRecovered: number;
    removedMessages: number;
  };
  qualified?: number;
  readyToContact?: number;
  leadsFound?: number;
  candidatesSaved?: number;
  duplicatesMerged?: number;
  queueItems?: number;
  warnings?: string[];
  errors?: string[];
  technicalErrors?: string[];
  errorMessage?: string | null;
  followupAutomation?: {
    checked: number;
    createdFollowup1: number;
    createdFollowup2: number;
    markedNoResponse: number;
  };
  dueFollowups: number;
  dailyQueue?: {
    total: number;
    pending: number;
    date: string;
  };
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
};

function todayIsoDate() {
  return localIsoDate();
}

function nowIso() {
  return new Date().toISOString();
}

function dateRange(date: string) {
  return {
    start: `${date}T00:00:00.000Z`,
    end: `${date}T23:59:59.999Z`
  };
}

function count(sql: string, ...args: Array<string | number>) {
  return (getDb().prepare(sql).get(...args) as { c: number }).c;
}

function contactForLead(lead: { best_channel: string | null; whatsapp: string | null; email: string | null; instagram: string | null }) {
  if (lead.best_channel === "whatsapp") return lead.whatsapp || "n/d";
  if (lead.best_channel === "email") return lead.email || "n/d";
  if (lead.best_channel === "instagram") return lead.instagram || "n/d";
  return "copy only";
}

function shortReason(value: string | null | undefined) {
  const text = asText(value);
  if (!text) return "";
  return text.length > 140 ? `${text.slice(0, 137)}...` : text;
}

function nightlyTotals(nightly?: NightlyReportContext) {
  if (!nightly) return null;
  const totals = nightly.discovery.reduce(
    (acc, item) => {
      acc.rawFound += item.leadsFound;
      acc.finalSaved += item.finalLeadsSaved;
      acc.created += item.created;
      acc.deduped += item.deduped;
      acc.suppressed += item.suppressed || 0;
      acc.instagramOnly += item.instagramOnlyLeads;
      acc.enrichmentAttempted += item.enrichmentAttempted;
      acc.whatsappFound += item.whatsappFoundAfterEnrichment;
      acc.emailFound += item.emailFoundAfterEnrichment;
      return acc;
    },
    {
      rawFound: 0,
      finalSaved: 0,
      created: 0,
      deduped: 0,
      suppressed: 0,
      instagramOnly: 0,
      enrichmentAttempted: 0,
      whatsappFound: 0,
      emailFound: 0
    }
  );
  return {
    ...totals,
    filteredOut: Math.max(0, totals.rawFound - totals.finalSaved) + totals.suppressed
  };
}

function reportStats(date: string, nightly?: NightlyReportContext) {
  const { start, end } = dateRange(date);
  const nightlySummary = nightlyTotals(nightly);
  const notQualifiedToday = count("SELECT COUNT(*) AS c FROM leads WHERE status IN ('auto_rejected', 'not_qualified', 'low_score', 'invalid') AND updated_at BETWEEN ? AND ?", start, end);
  const suppressedToday = count("SELECT COUNT(*) AS c FROM suppression_list WHERE created_at BETWEEN ? AND ?", start, end);

  return {
    foundToday: count("SELECT COUNT(*) AS c FROM leads WHERE created_at BETWEEN ? AND ?", start, end),
    rawFoundTonight: nightlySummary?.rawFound ?? count("SELECT COUNT(*) AS c FROM leads WHERE created_at BETWEEN ? AND ?", start, end),
    savedTonight: nightlySummary?.finalSaved ?? count("SELECT COUNT(*) AS c FROM leads WHERE created_at BETWEEN ? AND ?", start, end),
    discardedTonight: nightlySummary ? nightlySummary.filteredOut + notQualifiedToday : notQualifiedToday + suppressedToday,
    createdTonight: nightlySummary?.created ?? count("SELECT COUNT(*) AS c FROM leads WHERE created_at BETWEEN ? AND ?", start, end),
    dedupedTonight: nightlySummary?.deduped ?? 0,
    suppressedTonight: nightlySummary?.suppressed ?? suppressedToday,
    draftsReady: count("SELECT COUNT(*) AS c FROM messages WHERE status = 'draft'"),
    ready: count("SELECT COUNT(*) AS c FROM leads WHERE status IN ('ready_to_contact', 'ready_to_send')"),
    needsReview: count("SELECT COUNT(*) AS c FROM leads WHERE status = 'needs_review'"),
    autoRejected: count("SELECT COUNT(*) AS c FROM leads WHERE status IN ('auto_rejected', 'not_qualified', 'low_score', 'invalid')"),
    followupsDue: count("SELECT COUNT(*) AS c FROM followups WHERE status = 'due' AND due_at <= ?", nowIso()),
    repliesNew: count("SELECT COUNT(*) AS c FROM replies WHERE status = 'new'"),
    sentToday: count("SELECT COUNT(*) AS c FROM outreach_logs WHERE status = 'sent' AND coalesce(sent_at, created_at) BETWEEN ? AND ?", start, end),
    queueTotal: count("SELECT COUNT(*) AS c FROM daily_sending_queue WHERE queue_date = ?", date)
  };
}

function topLeadRows() {
  return getDb()
    .prepare(
      `SELECT leads.*, campaigns.product, campaigns.min_score
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE leads.status IN ('ready_to_contact', 'ready_to_send', 'qualified', 'approved', 'draft_ready', 'needs_review')
         AND leads.score >= campaigns.min_score
         AND leads.best_channel IN ('whatsapp', 'email', 'instagram')
         AND (
           (leads.best_channel = 'whatsapp' AND leads.whatsapp IS NOT NULL)
           OR (leads.best_channel = 'email' AND leads.email IS NOT NULL)
           OR (leads.best_channel = 'instagram' AND leads.instagram IS NOT NULL)
         )
       ORDER BY
         CASE leads.status
           WHEN 'ready_to_contact' THEN 1
           WHEN 'ready_to_send' THEN 1
           WHEN 'qualified' THEN 2
           WHEN 'approved' THEN 2
           WHEN 'draft_ready' THEN 3
           WHEN 'needs_review' THEN 4
           ELSE 9
         END,
         leads.score DESC,
         CASE leads.best_channel
           WHEN 'whatsapp' THEN 1
           WHEN 'email' THEN 2
           WHEN 'instagram' THEN 3
           ELSE 9
         END,
         leads.updated_at ASC
       LIMIT 20`
    )
    .all() as Array<{
    company_name: string;
    score: number;
    score_reason: string | null;
    status: string;
    best_channel: string | null;
    city: string | null;
    email: string | null;
    whatsapp: string | null;
    instagram: string | null;
  }>;
}

function dueFollowupRows() {
  return getDb()
    .prepare(
      `SELECT followups.*, leads.company_name, leads.best_channel, leads.score
       FROM followups
       JOIN leads ON leads.id = followups.lead_id
       WHERE followups.status = 'due' AND followups.due_at <= ?
       ORDER BY followups.due_at ASC, leads.score DESC
       LIMIT 50`
    )
    .all(nowIso()) as Array<{ company_name: string; due_at: string; followup_number: number; best_channel: string | null; score: number }>;
}

function campaignRows() {
  return getDb()
    .prepare(
      `SELECT
        campaigns.id,
        campaigns.product,
        campaigns.sector,
        campaigns.city,
        campaigns.min_score,
        campaigns.status,
        COUNT(leads.id) AS total_leads,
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
    .all() as Array<{
    id: number;
    product: string;
    sector: string;
    city: string;
    min_score: number;
    total_leads: number;
    ready: number;
    needs_review: number;
    auto_rejected: number;
    whatsapp_leads: number;
    email_leads: number;
    instagram_leads: number;
    avg_score: number | null;
  }>;
}

function discoveryAnomalies(stats: ReturnType<typeof reportStats>, nightly?: NightlyReportContext) {
  const anomalies: string[] = [];

  for (const item of nightly?.discovery || []) {
    if (item.warning) anomalies.push(`Campagna #${item.campaignId}: ${item.warning}`);
    if (item.leadsFound > 0 && item.finalLeadsSaved === 0) anomalies.push(`Campagna #${item.campaignId}: fonti trovate ma nessun lead salvato.`);
    if (item.enrichmentAttempted > 0 && item.whatsappFoundAfterEnrichment === 0 && item.emailFoundAfterEnrichment === 0) {
      anomalies.push(`Campagna #${item.campaignId}: enrichment tentato ${item.enrichmentAttempted} volte senza nuovi WhatsApp/email.`);
    }
    if (item.instagramOnlyLeads > Math.max(3, item.finalLeadsSaved)) {
      anomalies.push(`Campagna #${item.campaignId}: molti lead solo Instagram (${item.instagramOnlyLeads}), serve più enrichment sito/WhatsApp.`);
    }
    if ((item.suppressed || 0) > 0) anomalies.push(`Campagna #${item.campaignId}: ${item.suppressed} lead bloccati da blacklist/suppression.`);
  }

  for (const warning of nightly?.warnings || []) {
    if (!anomalies.includes(warning)) anomalies.push(warning);
  }
  for (const error of nightly?.errors || []) {
    anomalies.push(`Errore nightly: ${error}`);
  }

  const noChannelReady = count(
    `SELECT COUNT(*) AS c
     FROM leads
     WHERE status IN ('ready_to_contact', 'ready_to_send')
       AND ((best_channel = 'whatsapp' AND whatsapp IS NULL)
         OR (best_channel = 'email' AND email IS NULL)
         OR (best_channel = 'instagram' AND instagram IS NULL)
         OR best_channel IS NULL)`
  );
  if (noChannelReady > 0) anomalies.push(`${noChannelReady} lead ready_to_contact hanno canale/contatto incoerente.`);

  const reviewWithoutChannel = count(
    `SELECT COUNT(*) AS c
     FROM leads
     WHERE status = 'needs_review'
       AND (best_channel IS NULL OR best_channel = 'copy_only')`
  );
  if (reviewWithoutChannel > 0) anomalies.push(`${reviewWithoutChannel} lead in needs_review non hanno un canale operativo.`);

  if (stats.rawFoundTonight > 0 && stats.discardedTonight / stats.rawFoundTonight > 0.7) {
    anomalies.push(`Scarto alto: ${stats.discardedTonight}/${stats.rawFoundTonight} fonti filtrate o respinte.`);
  }

  return anomalies.length ? anomalies : ["Nessuna anomalia discovery rilevante."];
}

function tacticalCampaignSuggestions(stats: ReturnType<typeof reportStats>) {
  const rows = campaignRows();
  const suggestions: string[] = [];

  if (!rows.length) suggestions.push("Crea almeno una campagna attiva per alimentare discovery e queue.");

  for (const campaign of rows) {
    const label = `Campagna #${campaign.id} ${campaign.sector} area target ${campaign.city}`.trim();
    if (campaign.total_leads === 0) {
      suggestions.push(`${label}: avvia discovery o amplia leggermente le query.`);
      continue;
    }
    if (campaign.ready === 0 && campaign.needs_review > 0) {
      suggestions.push(`${label}: controlla i needs_review; probabilmente mancano contatti diretti o nome/area target non sono abbastanza chiari.`);
    }
    if (campaign.auto_rejected > campaign.ready * 2 && campaign.auto_rejected >= 5) {
      suggestions.push(`${label}: troppi auto_rejected; restringi settore/area target o rafforza esclusione directory.`);
    }
    if (campaign.instagram_leads > campaign.whatsapp_leads + campaign.email_leads) {
      suggestions.push(`${label}: Instagram domina i canali; conviene rilanciare enrichment WhatsApp/email prima della queue.`);
    }
    if (campaign.ready > 0) {
      suggestions.push(`${label}: ${campaign.ready} lead pronti, priorità alla daily sending queue.`);
    }
  }

  if (stats.followupsDue > 0) suggestions.push(`Gestisci ${stats.followupsDue} follow-up dovuti prima di aprire nuovi lead.`);
  if (stats.repliesNew > 0) suggestions.push(`Ci sono ${stats.repliesNew} risposte nuove: classifica e aggiorna status prima della prossima discovery.`);

  return suggestions.length ? suggestions : ["Continua con nightly + queue: nessuna modifica campagna urgente."];
}

function recommendedNextAction(stats: ReturnType<typeof reportStats>) {
  if (stats.repliesNew > 0) return `Gestisci prima ${stats.repliesNew} risposte nuove in /replies.`;
  if (stats.followupsDue > 0) return `Apri /queue/today e completa i ${stats.followupsDue} follow-up dovuti.`;
  if (stats.ready > 0) return `Apri /queue/today e lavora la coda ready_to_contact (${stats.ready} lead).`;
  if (stats.needsReview > 0) return `Rivedi ${stats.needsReview} lead in needs_review e approva solo quelli con canale valido.`;
  return "Crea o rilancia una campagna discovery, poi genera bozze e prepara la daily queue.";
}

function section(title: string, rows: string[]) {
  return [`## ${title}`, "", ...rows, ""];
}

function formatDuration(ms: number | null | undefined) {
  if (!ms || ms < 0) return "n/d";
  const totalSeconds = Math.round(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

export function buildReportMarkdown(date = todayIsoDate(), nightly?: NightlyReportContext) {
  const stats = reportStats(date, nightly);
  const nightlySummary = nightlyTotals(nightly);
  const topLeads = topLeadRows();
  const followups = dueFollowupRows();
  const anomalies = discoveryAnomalies(stats, nightly);
  const suggestions = tacticalCampaignSuggestions(stats);
  const newCampaignSuggestions = buildCampaignSuggestions();

  const whatHappened = nightly
    ? [
        `- Esito finale: ${nightly.status || "completed"}`,
        `- Modalità: ${nightly.mode || "nightly"}`,
        `- Provider discovery: ${nightly.discoveryProvider || nightly.discovery[0]?.provider || "n/d"} (fast + backlog)`,
        `- Query discovery usate: ${nightly.discovery.reduce((sum, item) => sum + (item.queriesUsed || 0), 0)}`,
        `- Durata: ${formatDuration(nightly.durationMs)}`,
        `- Avvio: ${nightly.startedAt || "n/d"}`,
        `- Fine: ${nightly.finishedAt || "n/d"}`,
        `- Campagne elaborate: ${nightly.campaigns}`,
        `- Fonti/lead grezzi trovati: ${nightly.leadsFound ?? nightlySummary?.rawFound ?? 0}`,
        `- Lead salvati dopo discovery/enrichment: ${nightly.candidatesSaved ?? nightlySummary?.finalSaved ?? 0}`,
        `- Nuovi lead inseriti: ${nightlySummary?.created ?? 0}`,
        `- Duplicati fusi o aggiornati: ${nightly.duplicatesMerged ?? (nightlySummary?.deduped ?? 0) + (nightly.dedupe?.mergedLeads ?? 0)}`,
        `- Gruppi duplicati trovati: ${nightly.dedupe?.duplicateGroupsFound ?? 0}`,
        `- Contatti recuperati tramite merge: ${nightly.dedupe?.contactsRecovered ?? 0}`,
        `- Lead soppressi/blacklist: ${nightlySummary?.suppressed ?? 0}`,
        `- Qualified attuali: ${nightly.qualified ?? 0}`,
        `- Ready to contact attuali: ${nightly.readyToContact ?? 0}`,
        `- Messaggi generati: ${nightly.draftMessages}`,
        `- Follow-up #1 creati: ${nightly.followupAutomation?.createdFollowup1 ?? 0}`,
        `- Follow-up #2 creati: ${nightly.followupAutomation?.createdFollowup2 ?? 0}`,
        `- Lead marcati no_response: ${nightly.followupAutomation?.markedNoResponse ?? 0}`,
        `- Daily queue preparata: ${nightly.dailyQueue?.total ?? 0} totali, ${nightly.dailyQueue?.pending ?? 0} pending`
      ]
    : [
        "- Report generato manualmente senza contesto nightly allegato.",
        "- La sintesi usa lo stato attuale del database locale.",
        `- Lead creati oggi: ${stats.foundToday}`,
        `- Daily queue di oggi: ${stats.queueTotal}`
      ];

  const summary = [
    `- Lead trovati stanotte: ${stats.rawFoundTonight}`,
    `- Lead salvati/validi da discovery: ${stats.savedTonight}`,
    `- Lead scartati o soppressi: ${stats.discardedTonight}`,
    `- Ready to contact attuali: ${stats.ready}`,
    `- Qualified attuali: ${nightly?.qualified ?? count("SELECT COUNT(*) AS c FROM leads WHERE status IN ('qualified', 'approved', 'draft_ready', 'ready_to_contact', 'ready_to_send')")}`,
    `- Needs review: ${stats.needsReview}`,
    `- Non qualificati/invalidi totali: ${stats.autoRejected}`,
    `- Bozze draft: ${stats.draftsReady}`,
    `- Follow-up dovuti: ${stats.followupsDue}`,
    `- Risposte da gestire: ${stats.repliesNew}`,
    `- Messaggi segnati inviati oggi: ${stats.sentToday}`
  ];

  const topLeadLines = topLeads.length
    ? topLeads.map(
        (lead, index) =>
          `${index + 1}. ${lead.company_name} - score ${lead.score} - ${lead.status} - ${lead.best_channel || "n/d"} (${contactForLead(lead)}) - area ${lead.city || "n/d"}${lead.score_reason ? ` - ${shortReason(lead.score_reason)}` : ""}`
      )
    : ["Nessun lead consigliato pronto o revisionabile."];

  const followupLines = followups.length
    ? followups.map(
        (item) =>
          `- ${item.company_name} - follow-up #${item.followup_number} - ${item.best_channel || "n/d"} - score ${item.score} - due ${item.due_at}`
      )
    : ["Nessun follow-up dovuto."];

  const lines = [
    `# Soreya Growth Report - ${date}`,
    "",
    ...section("Cosa è successo stanotte", whatHappened),
    ...section("Numeri chiave", summary),
    ...section("Migliori 20 lead", topLeadLines),
    ...section("Follow-up dovuti", followupLines),
    ...(nightly?.warnings?.length || nightly?.errors?.length
      ? section("Warning ed errori", [...(nightly.warnings || []).map((item) => `- Warning: ${item}`), ...(nightly.errors || []).map((item) => `- Errore: ${item}`)])
      : []),
    ...section("Anomalie discovery", anomalies.map((item) => `- ${item}`)),
    ...section("Suggerimenti campagna", suggestions.map((item) => `- ${item}`)),
    ...section(
      "Nuove campagne suggerite",
      newCampaignSuggestions.length
        ? newCampaignSuggestions.map(
            (item) =>
              `- product: ${item.product}; sector: ${item.sector}; area target: ${item.city}; expected channel: ${item.expected_channel}; priority: ${item.priority}; reason: ${item.reason}`
          )
        : ["Nessuna nuova campagna suggerita."]
    ),
    ...section("Prossima azione consigliata", [`- ${recommendedNextAction(stats)}`])
  ];

  return lines.join("\n");
}

export function writeDailyReport(date = todayIsoDate(), nightly?: NightlyReportContext) {
  const outputDir = path.join(process.cwd(), "output");
  mkdirSync(outputDir, { recursive: true });
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}`;
  const fileName = nightly ? `nightly-${date}-${hhmm}.md` : `report-${date}.md`;
  const filePath = path.join(outputDir, fileName);
  writeFileSync(filePath, buildReportMarkdown(date, nightly), "utf8");
  return filePath;
}
