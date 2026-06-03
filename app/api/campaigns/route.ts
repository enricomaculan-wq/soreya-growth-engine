import { NextResponse } from "next/server";
import { getDb, nowIso, type CampaignRow } from "@/lib/db";
import { campaignCreateSchema, campaignPatchSchema } from "@/lib/schema";

export const runtime = "nodejs";

export async function GET() {
  const campaigns = getDb()
    .prepare(
      `SELECT campaigns.*,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id) AS lead_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status IN ('qualified', 'approved', 'draft_ready', 'ready_to_contact', 'ready_to_send')) AS qualified_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status IN ('ready_to_contact', 'ready_to_send')) AS ready_to_contact_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status IN ('contacted', 'sent')) AS contacted_count,
        (SELECT COUNT(*) FROM replies JOIN leads ON leads.id = replies.lead_id WHERE leads.campaign_id = campaigns.id) AS replies_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status IN ('interested', 'call_booked', 'customer')) AS interested_count,
        (SELECT COUNT(*) FROM followups JOIN leads ON leads.id = followups.lead_id WHERE leads.campaign_id = campaigns.id AND followups.status = 'due') AS followups_open_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status IN ('low_score', 'not_qualified')) AS low_score_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status = 'missing_contact') AS missing_contact_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status IN ('duplicate', 'merged')) AS duplicate_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status = 'invalid') AS invalid_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status = 'not_interested') AS not_interested_count,
        (SELECT COUNT(*) FROM leads WHERE leads.campaign_id = campaigns.id AND leads.status = 'draft_ready') AS draft_ready_count,
        (SELECT COUNT(*)
         FROM messages
         JOIN leads ON leads.id = messages.lead_id
         WHERE leads.campaign_id = campaigns.id
           AND messages.status NOT IN ('sent', 'rejected')
           AND leads.status IN ('draft_ready', 'ready_to_contact', 'ready_to_send', 'qualified', 'approved')) AS messages_ready_count,
        (SELECT COUNT(*)
         FROM daily_sending_queue
         WHERE daily_sending_queue.campaign_id = campaigns.id
           AND daily_sending_queue.queue_date = strftime('%Y-%m-%d', 'now', 'localtime')
           AND daily_sending_queue.status = 'pending') AS queue_today_count
       FROM campaigns
       ORDER BY campaigns.created_at DESC`
    )
    .all();

  return NextResponse.json({ campaigns });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = campaignCreateSchema.parse(body);
  const now = nowIso();
  const result = getDb()
    .prepare(
      `INSERT INTO campaigns (product, sector, city, country, language, limit_count, daily_outreach_limit, min_score, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.product,
      input.sector,
      input.city,
      input.country,
      input.language,
      input.limit_count,
      input.daily_outreach_limit,
      input.min_score,
      input.status,
      now,
      now
    );

  const campaign = getDb().prepare("SELECT * FROM campaigns WHERE id = ?").get(result.lastInsertRowid) as CampaignRow;
  return NextResponse.json({ campaign }, { status: 201 });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) {
    return NextResponse.json({ error: "id campagna non valido" }, { status: 400 });
  }

  const input = campaignPatchSchema.parse(body);
  const current = getDb().prepare("SELECT * FROM campaigns WHERE id = ?").get(id) as CampaignRow | undefined;
  if (!current) return NextResponse.json({ error: "Campagna non trovata" }, { status: 404 });

  getDb()
    .prepare(
      `UPDATE campaigns
       SET product = ?, sector = ?, city = ?, country = ?, language = ?, limit_count = ?, daily_outreach_limit = ?, min_score = ?, status = ?, updated_at = ?
       WHERE id = ?`
    )
    .run(
      input.product ?? current.product,
      input.sector ?? current.sector,
      input.city ?? current.city,
      input.country ?? current.country,
      input.language ?? current.language,
      input.limit_count ?? current.limit_count,
      input.daily_outreach_limit ?? current.daily_outreach_limit,
      input.min_score ?? current.min_score,
      input.status ?? current.status,
      nowIso(),
      id
    );

  const campaign = getDb().prepare("SELECT * FROM campaigns WHERE id = ?").get(id);
  return NextResponse.json({ campaign });
}
