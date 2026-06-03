import { NextResponse } from "next/server";
import { getDb, nowIso } from "@/lib/db";
import { classifyReplyWithOllama } from "@/lib/messages";
import { replyCreateSchema } from "@/lib/schema";
import { getLead, logOutreachEvent, markLeadStatus } from "@/lib/workflows";

export const runtime = "nodejs";

function leadStatusForReply(category: string) {
  if (category === "not_interested" || category === "objection_not_interested" || category === "hostile") return "not_interested";
  if (category === "wrong_contact") return "invalid";
  if (category === "follow_up_later" || category === "not_now" || category === "asked_info" || category === "price_question" || category === "asks_how_it_works") {
    return "follow_up";
  }
  if (category === "interested" || category === "wants_call" || category === "booked_call" || category === "interested_call" || category === "interested_link") {
    return "interested";
  }
  return "replied";
}

export async function GET() {
  const replies = getDb()
    .prepare(
      `SELECT replies.*, leads.company_name, leads.email, leads.whatsapp, leads.instagram, leads.best_channel
       FROM replies
       JOIN leads ON leads.id = replies.lead_id
       ORDER BY replies.created_at DESC
       LIMIT 500`
    )
    .all();

  return NextResponse.json({ replies });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = replyCreateSchema.parse(body);
  const lead = getLead(input.leadId);
  if (!lead) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

  const suggestion = input.category
    ? {
        category: input.category,
        priority: input.priority || "normal",
        suggested_action: input.suggested_action || "",
        prepared_reply: input.prepared_reply || ""
      }
    : await classifyReplyWithOllama(lead, input.incomingText);
  const repliedAt = input.repliedAt || nowIso();
  const result = getDb()
    .prepare(
      `INSERT INTO replies (
        lead_id, channel, incoming_text, category, priority, suggested_action, prepared_reply,
        status, replied_at, next_followup_at, internal_note, created_at
      )
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?)`
    )
    .run(
      lead.id,
      input.channel,
      input.incomingText,
      suggestion.category,
      suggestion.priority,
      suggestion.suggested_action,
      suggestion.prepared_reply,
      repliedAt,
      input.nextFollowupAt || null,
      input.internalNote || null,
      nowIso()
    );

  markLeadStatus(lead.id, leadStatusForReply(suggestion.category));
  logOutreachEvent({
    leadId: lead.id,
    channel: input.channel,
    contact: input.channel === "whatsapp" ? lead.whatsapp : input.channel === "email" ? lead.email : input.channel === "instagram" ? lead.instagram : null,
    status: "replied",
    messageText: input.incomingText,
    note: input.internalNote || suggestion.suggested_action || null
  });
  const reply = getDb().prepare("SELECT * FROM replies WHERE id = ?").get(result.lastInsertRowid);
  return NextResponse.json({ reply }, { status: 201 });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const id = Number(body.id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: "id risposta non valido" }, { status: 400 });

  const status = typeof body.status === "string" ? body.status : undefined;
  const preparedReply = typeof body.prepared_reply === "string" ? body.prepared_reply : undefined;

  const current = getDb().prepare("SELECT * FROM replies WHERE id = ?").get(id);
  if (!current) return NextResponse.json({ error: "Risposta non trovata" }, { status: 404 });

  if (status || preparedReply) {
    getDb()
      .prepare("UPDATE replies SET status = coalesce(?, status), prepared_reply = coalesce(?, prepared_reply) WHERE id = ?")
      .run(status, preparedReply, id);
  }

  const reply = getDb().prepare("SELECT * FROM replies WHERE id = ?").get(id);
  return NextResponse.json({ reply });
}
