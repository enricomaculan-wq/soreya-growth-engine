import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb, nowIso } from "@/lib/db";
import { logLeadEvent } from "@/lib/timeline";
import { getLead, getMessage, logOutreachEvent } from "@/lib/workflows";

export const runtime = "nodejs";

const outreachLogSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  messageId: z.coerce.number().int().positive().nullable().optional(),
  channel: z.string().min(2),
  status: z.enum(["opened", "copied", "sent", "replied", "skipped", "rejected"]),
  contact: z.string().nullable().optional(),
  messageText: z.string().nullable().optional(),
  note: z.string().nullable().optional()
});

function contactFor(channel: string, lead: NonNullable<ReturnType<typeof getLead>>) {
  if (channel === "whatsapp") return lead.whatsapp;
  if (channel === "email") return lead.email;
  if (channel === "instagram") return lead.instagram;
  return null;
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = outreachLogSchema.parse(body);
  const lead = getLead(input.leadId);
  if (!lead) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

  const message = input.messageId ? getMessage(input.messageId) : undefined;
  const messageText = input.messageText || message?.body || null;
  const contact = input.contact || contactFor(input.channel, lead);

  logOutreachEvent({
    leadId: lead.id,
    messageId: input.messageId || message?.id || null,
    channel: input.channel,
    contact,
    status: input.status,
    messageText,
    note: input.note || null
  });

  if (input.status === "copied" && message) {
    getDb().prepare("UPDATE messages SET status = 'copied', updated_at = ? WHERE id = ? AND status = 'draft'").run(nowIso(), message.id);
  }

  logLeadEvent(lead.id, input.status, `Outreach ${input.status}`, input.note || `Canale ${input.channel}.`, {
    messageId: input.messageId || null,
    channel: input.channel
  });

  return NextResponse.json({ ok: true });
}
