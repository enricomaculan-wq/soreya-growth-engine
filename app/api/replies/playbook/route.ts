import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, nowIso } from "@/lib/db";
import { classifyReplyWithOllama } from "@/lib/messages";
import { messageChannels } from "@/lib/schema";
import { normalizeSignature } from "@/lib/signature";
import { getLead, logOutreachEvent, markLeadStatus } from "@/lib/workflows";

export const runtime = "nodejs";

const classifySchema = z.object({
  action: z.literal("classify"),
  leadId: z.coerce.number().int().positive(),
  channel: z.enum(messageChannels).default("whatsapp"),
  incomingText: z.string().min(2)
});

const saveSchema = z.object({
  action: z.literal("save"),
  leadId: z.coerce.number().int().positive(),
  channel: z.enum(messageChannels).default("whatsapp"),
  incomingText: z.string().min(2),
  category: z.string().min(2),
  priority: z.enum(["low", "normal", "high"]).default("normal"),
  suggested_action: z.string().nullable().optional(),
  prepared_reply: z.string().min(1),
  nextFollowupAt: z.string().nullable().optional(),
  internalNote: z.string().nullable().optional()
});

const playbookSchema = z.discriminatedUnion("action", [classifySchema, saveSchema]);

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

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = playbookSchema.parse(body);
  const lead = getLead(input.leadId);
  if (!lead) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

  if (input.action === "classify") {
    const suggestion = await classifyReplyWithOllama(lead, input.incomingText);
    return NextResponse.json({ suggestion, lead });
  }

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
      input.category,
      input.priority,
      input.suggested_action || null,
      normalizeSignature(input.prepared_reply),
      nowIso(),
      input.nextFollowupAt || null,
      input.internalNote || null,
      nowIso()
    );

  markLeadStatus(lead.id, leadStatusForReply(input.category));
  logOutreachEvent({
    leadId: lead.id,
    channel: input.channel,
    contact: input.channel === "whatsapp" ? lead.whatsapp : input.channel === "email" ? lead.email : input.channel === "instagram" ? lead.instagram : null,
    status: "replied",
    messageText: input.incomingText,
    note: input.internalNote || input.suggested_action || null
  });
  const reply = getDb().prepare("SELECT * FROM replies WHERE id = ?").get(result.lastInsertRowid);
  return NextResponse.json({ reply }, { status: 201 });
}
