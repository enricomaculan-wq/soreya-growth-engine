import { loadLocalEnv } from "../lib/env";
import { runNightly } from "../lib/workflows";

loadLocalEnv();

const campaignFlagIndex = process.argv.findIndex((arg) => arg === "--campaign" || arg === "--campaignId");
const campaignId = campaignFlagIndex >= 0 ? Number(process.argv[campaignFlagIndex + 1]) : undefined;
const modeFlagIndex = process.argv.findIndex((arg) => arg === "--mode");
const modeArg = modeFlagIndex >= 0 ? process.argv[modeFlagIndex + 1] : undefined;
const mode = modeArg === "manual" || modeArg === "nightly" || modeArg === "deep" ? modeArg : "nightly";
const force = process.argv.includes("--force");

const result = await runNightly({
  campaignId: Number.isFinite(campaignId) ? campaignId : undefined,
  mode,
  force
});

console.log(`Nightly Campaign Machine ${result.status}.`);
console.log(`Modalità: ${result.mode}`);
console.log(`Campagne elaborate: ${result.campaigns}`);
console.log(`Durata: ${Math.round(result.durationMs / 1000)}s`);
console.log(`Nuovi lead/fonti trovati: ${result.leadsFound}`);
console.log(`Candidati salvati nel CRM: ${result.candidatesSaved}`);
console.log(`Duplicati fusi: ${result.duplicatesMerged}`);
console.log(`Qualified: ${result.qualified}`);
console.log(`Ready to contact: ${result.readyToContact}`);
console.log(`Bozze generate: ${result.draftMessages}`);
console.log(`Daily queue: ${result.dailyQueue.pending}/${result.dailyQueue.total} pending`);
console.log(`Report: ${result.reportPath}`);
if (result.warnings.length) console.log(`Warning: ${result.warnings.join(" | ")}`);
if (result.errors.length) console.log(`Errori: ${result.errors.join(" | ")}`);
if (result.technicalErrors.length) {
  console.error("Stack trace tecnici:");
  for (const item of result.technicalErrors) console.error(item);
}
console.log("Nessun browser aperto e nessun messaggio inviato automaticamente.");
