import type { QueueItemType } from "./shared-types";

export type { QueueItemType };

export type DailyCandidate = {
  item_type: QueueItemType;
  campaign_id: number;
  lead_id: number;
  message_id: number;
  followup_id: number | null;
  company_name: string;
  score: number;
  channel: string;
  updated_at: string;
  website: string | null;
  whatsapp: string | null;
  email: string | null;
  instagram: string | null;
  source_url: string | null;
  public_text: string | null;
};
