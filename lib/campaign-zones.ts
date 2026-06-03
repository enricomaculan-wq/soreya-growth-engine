import { getDb } from "./db";

export type CampaignZonePreset = {
  city: string;
  min_score: number;
  limit_count: number;
  daily_outreach_limit: number;
};

export const campaignZonePresets: Record<number, CampaignZonePreset> = {
  1: {
    city: "Vicenza, Bassano del Grappa",
    min_score: 6,
    limit_count: 30,
    daily_outreach_limit: 25
  },
  2: {
    city: "Schio, Valdagno, Thiene",
    min_score: 6,
    limit_count: 30,
    daily_outreach_limit: 25
  },
  3: {
    city: "Vicenza, Montecchio Maggiore",
    min_score: 6,
    limit_count: 30,
    daily_outreach_limit: 25
  },
  4: {
    city: "Vicenza, Dueville, Altavilla Vicentina",
    min_score: 6,
    limit_count: 30,
    daily_outreach_limit: 25
  }
};

export function applyCampaignZonePresets(force = false) {
  const db = getDb();
  let updated = 0;

  for (const [idText, preset] of Object.entries(campaignZonePresets)) {
    const id = Number(idText);
    const existing = db.prepare("SELECT id, city FROM campaigns WHERE id = ?").get(id) as { id: number; city: string } | undefined;
    if (!existing) continue;
    if (!force && existing.city !== "Provincia di Vicenza" && !existing.city.includes(",")) continue;

    db.prepare(
      `UPDATE campaigns
       SET city = ?, min_score = ?, limit_count = ?, daily_outreach_limit = ?
       WHERE id = ?`
    ).run(preset.city, preset.min_score, preset.limit_count, preset.daily_outreach_limit, id);
    updated += 1;
  }

  return updated;
}
