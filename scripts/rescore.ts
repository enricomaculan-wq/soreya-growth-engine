import { rescoreExistingLeads } from "../lib/workflows";

const campaignFlagIndex = process.argv.findIndex((arg) => arg === "--campaign" || arg === "--campaignId");
const campaignId = campaignFlagIndex >= 0 ? Number(process.argv[campaignFlagIndex + 1]) : undefined;
const result = rescoreExistingLeads(Number.isFinite(campaignId) ? campaignId : undefined);

console.log(`Lead ricalcolati: ${result.rescored}`);
