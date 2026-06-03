import type { CampaignRow } from "../db";
import { getDb } from "../db";

export type CampaignDiscoveryMetrics = {
  campaign: CampaignRow;
  totalLeads: number;
  readyToContact: number;
  saturated: boolean;
  priority: number;
  lastDiscovery: string;
};

export function campaignDiscoveryMetrics(campaign: CampaignRow): Omit<CampaignDiscoveryMetrics, "campaign" | "priority"> & { campaign: CampaignRow } {
  const db = getDb();
  const totalLeads = (
    db.prepare("SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND merged_into_lead_id IS NULL AND status != 'duplicate'").get(campaign.id) as {
      c: number;
    }
  ).c;
  const readyToContact = (
    db
      .prepare(
        "SELECT COUNT(*) AS c FROM leads WHERE campaign_id = ? AND merged_into_lead_id IS NULL AND status IN ('ready_to_contact', 'ready_to_send')"
      )
      .get(campaign.id) as { c: number }
  ).c;

  const maxReady = Number(process.env.DISCOVERY_PAUSE_READY_COUNT || 50);
  const maxTotal = Number(process.env.DISCOVERY_PAUSE_TOTAL_LEADS || 80);
  const saturated = readyToContact >= maxReady || totalLeads >= maxTotal;

  return {
    campaign,
    totalLeads,
    readyToContact,
    saturated,
    lastDiscovery: campaign.last_discovery_at || "1970-01-01T00:00:00.000Z"
  };
}

export function pickCampaignForDiscovery(campaigns: CampaignRow[]): {
  campaign: CampaignRow | null;
  skippedSaturated: number[];
  note: string | null;
} {
  if (!campaigns.length) return { campaign: null, skippedSaturated: [], note: "Nessuna campagna attiva." };

  const priorityMax = Number(process.env.DISCOVERY_PRIORITY_MAX_LEADS || 20);
  const ranked = campaigns.map((campaign) => {
    const metrics = campaignDiscoveryMetrics(campaign);
    const priority = metrics.totalLeads < priorityMax ? 0 : metrics.saturated ? 2 : 1;
    return { ...metrics, priority };
  });

  const skippedSaturated = ranked.filter((row) => row.saturated).map((row) => row.campaign.id);
  const eligible = ranked.filter((row) => !row.saturated);

  if (!eligible.length) {
    return {
      campaign: null,
      skippedSaturated,
      note: `Discovery in pausa: tutte le campagne saturate (ready≥${process.env.DISCOVERY_PAUSE_READY_COUNT || 50} o lead≥${process.env.DISCOVERY_PAUSE_TOTAL_LEADS || 80}).`
    };
  }

  eligible.sort(
    (a, b) =>
      a.priority - b.priority ||
      a.totalLeads - b.totalLeads ||
      a.readyToContact - b.readyToContact ||
      a.lastDiscovery.localeCompare(b.lastDiscovery) ||
      a.campaign.id - b.campaign.id
  );

  return { campaign: eligible[0]?.campaign || null, skippedSaturated, note: null };
}
