import { NextResponse } from "next/server";
import { getDb, nowIso, type LeadRow, type MessageRow } from "@/lib/db";
import { generateCallPrepForLead } from "@/lib/call-prep";
import { isValidEmail, isValidInstagram, isValidWhatsapp, normalizeItalianPhone } from "@/lib/scoring";
import { leadPatchSchema } from "@/lib/schema";
import { markLeadStatus } from "@/lib/workflows";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const campaignId = searchParams.get("campaignId");
  const channel = searchParams.get("channel");
  const minScore = searchParams.get("minScore");
  const contactState = searchParams.get("contactState");
  const showDuplicates = searchParams.get("showDuplicates") === "true";

  const where: string[] = ["1 = 1"];
  const args: Array<string | number> = [];

  if (status && status !== "all") {
    where.push("leads.status = ?");
    args.push(status);
  } else if (!showDuplicates) {
    where.push("leads.status NOT IN ('duplicate', 'merged')");
  }
  if (campaignId && campaignId !== "all") {
    where.push("leads.campaign_id = ?");
    args.push(Number(campaignId));
  }
  if (channel && channel !== "all") {
    where.push("leads.best_channel = ?");
    args.push(channel);
  }
  if (minScore) {
    where.push("leads.score >= ?");
    args.push(Number(minScore));
  }
  if (contactState === "contacted") {
    where.push(
      `(leads.status IN ('contacted', 'sent', 'replied', 'interested', 'follow_up', 'not_interested', 'customer', 'call_booked')
        OR EXISTS (SELECT 1 FROM outreach_logs WHERE outreach_logs.lead_id = leads.id AND outreach_logs.status = 'sent'))`
    );
  } else if (contactState === "not_contacted") {
    where.push(
      `leads.status NOT IN ('contacted', 'sent', 'replied', 'interested', 'follow_up', 'not_interested', 'customer', 'call_booked')
       AND NOT EXISTS (SELECT 1 FROM outreach_logs WHERE outreach_logs.lead_id = leads.id AND outreach_logs.status = 'sent')`
    );
  }

  const leads = getDb()
    .prepare(
      `SELECT leads.*, campaigns.product, campaigns.min_score
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE ${where.join(" AND ")}
       ORDER BY leads.score DESC, leads.created_at DESC
       LIMIT 500`
    )
    .all(...args) as Array<LeadRow & { product: string; min_score: number }>;

  const leadIds = leads.map((lead) => lead.id);
  const messages = leadIds.length
    ? (getDb()
        .prepare(`SELECT * FROM messages WHERE lead_id IN (${leadIds.map(() => "?").join(",")}) ORDER BY updated_at DESC`)
        .all(...leadIds) as MessageRow[])
    : [];

  return NextResponse.json({ leads, messages });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = leadPatchSchema.parse(body);
  const db = getDb();

  const current = db.prepare("SELECT * FROM leads WHERE id = ?").get(input.id) as LeadRow | undefined;
  if (!current) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

  const updates: string[] = [];
  const args: Array<string | number | null> = [];

  if (Object.prototype.hasOwnProperty.call(input, "score")) {
    updates.push("score = ?");
    args.push(input.score ?? null);
  }
  if (Object.prototype.hasOwnProperty.call(input, "best_channel")) {
    updates.push("best_channel = ?");
    args.push(input.best_channel ?? null);
  }
  if (Object.prototype.hasOwnProperty.call(input, "email")) {
    updates.push("email = ?");
    args.push(isValidEmail(input.email) ? input.email!.trim() : null);
  }
  if (Object.prototype.hasOwnProperty.call(input, "whatsapp")) {
    const whatsapp = input.whatsapp ?? null;
    updates.push("whatsapp = ?");
    args.push(isValidWhatsapp(whatsapp, current.public_text) ? normalizeItalianPhone(whatsapp) : null);
  }
  if (Object.prototype.hasOwnProperty.call(input, "instagram")) {
    const instagram = input.instagram ?? null;
    updates.push("instagram = ?");
    args.push(isValidInstagram(instagram) ? instagram : null);
  }
  if (Object.prototype.hasOwnProperty.call(input, "company_name")) {
    updates.push("company_name = ?");
    args.push(input.company_name?.trim() || current.company_name);
  }

  if (updates.length) {
    updates.push("updated_at = ?");
    args.push(nowIso(), input.id);
    db.prepare(`UPDATE leads SET ${updates.join(", ")} WHERE id = ?`).run(...args);
  }

  if (input.status) {
    markLeadStatus(input.id, input.status);
    if (input.status === "call_booked") {
      await generateCallPrepForLead(input.id);
    }
  }

  const lead = db.prepare("SELECT * FROM leads WHERE id = ?").get(input.id);
  return NextResponse.json({ lead });
}
