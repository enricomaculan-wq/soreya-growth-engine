import { loadLocalEnv } from "../lib/env";
import { getDb, initDb } from "../lib/db";
import { enrichBacklogLeads } from "../lib/workflows";

loadLocalEnv();
initDb();

const campaignFlagIndex = process.argv.findIndex((arg) => arg === "--campaign" || arg === "--campaignId");
const campaignId = campaignFlagIndex >= 0 ? Number(process.argv[campaignFlagIndex + 1]) : undefined;
const allCampaigns = !Number.isFinite(campaignId);

const result = await enrichBacklogLeads({
  campaignId: Number.isFinite(campaignId) ? campaignId : undefined
});

console.log(allCampaigns ? "Enrichment backlog completato (tutte le campagne attive)." : `Enrichment backlog completato (campagna #${campaignId}).`);
console.log(`IG skipped riaperti: ${result.skippedInstagramReopened}`);
console.log(`Lead scansionati: ${result.scanned}`);
console.log(`Lead processati: ${result.processed}`);
console.log(`Email trovate: ${result.emailFound}`);
console.log(`WhatsApp trovati: ${result.whatsappFound}`);
console.log(`Lead fusi: ${result.merged}`);
console.log(`Ancora senza contatto: ${result.stillMissingContact}`);
console.log(`Bozze generate: ${result.prepare.draftsGenerated}`);
console.log(`Ready to contact: ${result.prepare.readyToContact}`);
console.log(`Coda oggi: ${result.prepare.queuePending}/${result.prepare.queueTotal} pending`);

const db = getDb();
const rows = db
  .prepare(
    `SELECT campaigns.id, campaigns.sector, campaigns.city,
            COUNT(leads.id) AS total,
            SUM(CASE WHEN leads.status IN ('ready_to_contact', 'ready_to_send') THEN 1 ELSE 0 END) AS ready,
            SUM(CASE WHEN leads.status = 'missing_contact' THEN 1 ELSE 0 END) AS missing,
            SUM(CASE WHEN leads.status = 'needs_review' THEN 1 ELSE 0 END) AS needs_review
     FROM campaigns
     LEFT JOIN leads ON leads.campaign_id = campaigns.id AND leads.merged_into_lead_id IS NULL
     WHERE campaigns.status = 'active'
     GROUP BY campaigns.id
     ORDER BY campaigns.id ASC`
  )
  .all() as Array<{ id: number; sector: string; city: string; total: number; ready: number; missing: number; needs_review: number }>;

console.log("\nPer campagna:");
for (const row of rows) {
  const label = `#${row.id} ${row.sector} (${row.city})`;
  if (row.total === 0) {
    console.log(`- ${label}: 0 lead — nessun backlog, serve discovery (Places)`);
    continue;
  }
  console.log(`- ${label}: ${row.total} lead, ${row.ready} ready, ${row.missing} missing, ${row.needs_review} needs_review`);
}

if (result.prepare.warnings.length) {
  console.log("\nWarning:");
  for (const warning of result.prepare.warnings) console.log(`- ${warning}`);
}
