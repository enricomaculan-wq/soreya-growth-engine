import type { DailyCandidate } from "./types";

function channelPriority(channel: string | null | undefined) {
  if (channel === "email") return 1;
  if (channel === "whatsapp") return 2;
  if (channel === "instagram") return 3;
  return 9;
}

function sortCandidates(list: DailyCandidate[]) {
  return [...list].sort(
    (a, b) => channelPriority(a.channel) - channelPriority(b.channel) || b.score - a.score || b.updated_at.localeCompare(a.updated_at)
  );
}

export function balanceCandidatesAcrossCampaigns(candidates: DailyCandidate[]) {
  if (process.env.QUEUE_BALANCE_CAMPAIGNS === "false") {
    return sortCandidates(candidates);
  }

  const byCampaign = new Map<number, DailyCandidate[]>();
  for (const candidate of candidates) {
    const bucket = byCampaign.get(candidate.campaign_id) || [];
    bucket.push(candidate);
    byCampaign.set(candidate.campaign_id, bucket);
  }

  for (const [campaignId, list] of byCampaign) {
    byCampaign.set(campaignId, sortCandidates(list));
  }

  const campaignIds = [...byCampaign.keys()].sort((a, b) => a - b);
  const balanced: DailyCandidate[] = [];
  let progress = true;
  while (progress) {
    progress = false;
    for (const campaignId of campaignIds) {
      const list = byCampaign.get(campaignId) || [];
      const next = list.shift();
      if (next) {
        balanced.push(next);
        progress = true;
      }
    }
  }

  return balanced;
}
