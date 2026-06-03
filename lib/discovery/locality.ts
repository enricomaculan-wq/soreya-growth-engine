import type { CampaignRow } from "../db";
import { targetAreaBroadLabels, targetAreaLocalities } from "../area-target";
import { asText } from "../text";

export function inferLocalityFromQuery(query: string, campaign: Pick<CampaignRow, "city" | "sector">) {
  const normalizedQuery = asText(query).toLowerCase();
  for (const locality of targetAreaLocalities(campaign.city, 20)) {
    if (normalizedQuery.includes(locality.toLowerCase())) return locality;
  }

  for (const broad of targetAreaBroadLabels(campaign.city)) {
    if (normalizedQuery.includes(broad.toLowerCase())) return broad;
  }

  const sector = asText(campaign.sector).toLowerCase();
  const withoutSector = normalizedQuery.replace(sector, "").trim();
  const tokens = withoutSector.split(/\s+/).filter(Boolean);
  if (tokens.length) return tokens[0].replace(/^[^a-zàèéìòù0-9]+/i, "");

  return campaign.city.split(",")[0]?.trim() || campaign.city;
}
