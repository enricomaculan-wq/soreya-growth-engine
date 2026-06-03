import { loadLocalEnv } from "../lib/env";
import { initDb } from "../lib/db";
import { discoverForCampaign, getCampaign } from "../lib/workflows";
import { discoverLeadsForCampaign } from "../lib/serpapi";
import { discoveryProviderName, googleMapsApiKey } from "../lib/discovery/places-provider";
import { resetSerpBudget, serpBudgetRemaining } from "../lib/serp-budget";

loadLocalEnv();
initDb();

const campaignFlagIndex = process.argv.findIndex((arg) => arg === "--campaign" || arg === "--campaignId");
const campaignId = campaignFlagIndex >= 0 ? Number(process.argv[campaignFlagIndex + 1]) : 2;
const save = process.argv.includes("--save");
const dryRun = process.argv.includes("--dry-run") || !save;
const maxQueries = Number(process.env.DISCOVERY_TEST_MAX_QUERIES || (save ? 40 : 3));

resetSerpBudget(maxQueries);

const campaign = getCampaign(campaignId);
if (!campaign) {
  console.error(`Campagna #${campaignId} non trovata.`);
  process.exit(1);
}

console.log(`Provider: ${discoveryProviderName()}`);
console.log(`Google key: ${googleMapsApiKey() ? "presente" : "mancante"}`);
console.log(`Campagna #${campaign.id}: ${campaign.sector} (${campaign.city})`);
console.log(`Modalità: ${save ? "save CRM" : "dry-run"}`);
console.log(`Budget test: ${serpBudgetRemaining()} query`);

if (save) {
  const result = await discoverForCampaign(campaignId);
  console.log(`\nDiscovery salvata nel CRM`);
  console.log(`Provider: ${result.provider || discoveryProviderName()}`);
  console.log(`Query usate: ${result.queriesUsed}`);
  console.log(`Trovati: ${result.found} | Salvati: ${result.candidatesSavedToCrm} | Nuovi: ${result.created}`);
  console.log(`Qualified: ${result.qualified} | Ready: ${result.readyToContact} | Missing: ${result.missingContact}`);
  if (result.warning) console.log(`Warning: ${result.warning}`);
} else {
  const result = await discoverLeadsForCampaign(campaign, { mode: "standard" });
  console.log(`\nProvider usato: ${result.stats.provider || discoveryProviderName()}`);
  console.log(`Query usate: ${result.stats.queriesUsed ?? 0}`);
  console.log(`Lead trovati: ${result.stats.leadsFound}`);
  console.log(`Lead finali: ${result.leads.length}`);
  console.log(`Con telefono: ${result.leads.filter((lead) => lead.whatsapp).length}`);
  console.log(`Con sito: ${result.leads.filter((lead) => lead.website).length}`);
  if (result.warning) console.log(`Warning: ${result.warning}`);

  console.log("\nTop 10:");
  for (const lead of result.leads.slice(0, 10)) {
    console.log(`- ${lead.company_name} | ${lead.city} | tel:${lead.whatsapp ? "sì" : "no"} | web:${lead.website ? "sì" : "no"}`);
  }

  console.log("\nAggiungi --save per salvare nel CRM.");
}
