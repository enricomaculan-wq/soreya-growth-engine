import { NextResponse } from "next/server";
import { getDb, nowIso, type LeadRow, type MessageRow } from "@/lib/db";
import { dedupeDatabase } from "@/lib/dedupe";
import { messagePatchSchema } from "@/lib/schema";
import { logLeadEvent, logLeadStatusChange } from "@/lib/timeline";
import { generateDrafts, logOutreachEvent, scheduleFollowup } from "@/lib/workflows";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status");
  const where = status && status !== "all" ? "WHERE messages.status = ?" : "";
  const args = status && status !== "all" ? [status] : [];
  const messages = getDb()
    .prepare(
      `WITH ranked AS (
        SELECT messages.*, leads.company_name, leads.status AS lead_status, leads.score, leads.score_reason, leads.score_breakdown,
               leads.best_channel, leads.email, leads.whatsapp, leads.instagram, leads.website, leads.source_url,
               (
                 SELECT outreach_logs.status
                 FROM outreach_logs
                 WHERE outreach_logs.message_id = messages.id
                 ORDER BY coalesce(outreach_logs.sent_at, outreach_logs.opened_at, outreach_logs.created_at) DESC, outreach_logs.id DESC
                 LIMIT 1
               ) AS outreach_status,
               row_number() OVER (
                 PARTITION BY messages.lead_id
                 ORDER BY
                   CASE WHEN messages.channel = coalesce(leads.best_channel, 'copy_only') THEN 0 ELSE 1 END,
                   CASE messages.channel
                     WHEN 'whatsapp' THEN 1
                     WHEN 'email' THEN 2
                     WHEN 'instagram' THEN 3
                     WHEN 'copy_only' THEN 4
                     ELSE 5
                   END,
                   messages.updated_at DESC,
                   messages.id DESC
               ) AS rn
        FROM messages
        JOIN leads ON leads.id = messages.lead_id
        ${where}
       )
       SELECT * FROM ranked
       WHERE rn = 1
       ORDER BY updated_at DESC
       LIMIT 500`
    )
    .all(...args);

  return NextResponse.json({ messages });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = messagePatchSchema.parse(body);
  const db = getDb();
  const current = db.prepare("SELECT * FROM messages WHERE id = ?").get(input.id) as MessageRow | undefined;
  if (!current) return NextResponse.json({ error: "Messaggio non trovato" }, { status: 404 });

  const changedAt = nowIso();
  db.prepare(
    `UPDATE messages
     SET subject = ?, body = ?, followup_body = ?, status = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    input.subject ?? current.subject,
    input.body ?? current.body,
    input.followup_body ?? current.followup_body,
    input.status ?? current.status,
    changedAt,
    input.id
  );
  logLeadEvent(current.lead_id, "message_updated", "Messaggio aggiornato", `Bozza aggiornata manualmente · status ${input.status ?? current.status}`, {
    messageId: current.id,
    channel: current.channel
  }, changedAt);

  const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(input.id);
  return NextResponse.json({ message });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  if (body.action === "mark_sent" && body.messageId) {
    const messageId = Number(body.messageId);
    if (!Number.isInteger(messageId) || messageId < 1) {
      return NextResponse.json({ error: "messageId non valido" }, { status: 400 });
    }

    const db = getDb();
    const message = db.prepare("SELECT * FROM messages WHERE id = ?").get(messageId) as MessageRow | undefined;
    if (!message) return NextResponse.json({ error: "Messaggio non trovato" }, { status: 404 });

    const lead = db.prepare("SELECT * FROM leads WHERE id = ?").get(message.lead_id) as LeadRow | undefined;
    if (!lead) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

    const advancedLeadStatuses = new Set(["contacted", "sent", "replied", "interested", "follow_up", "not_interested", "call_booked", "customer"]);
    const nextLeadStatus = advancedLeadStatuses.has(lead.status) ? lead.status : "contacted";
    const changedAt = nowIso();

    db.prepare("UPDATE messages SET status = 'sent', updated_at = ? WHERE id = ?").run(changedAt, message.id);
    if (nextLeadStatus !== lead.status) {
      db.prepare("UPDATE leads SET status = ?, updated_at = ? WHERE id = ?").run(nextLeadStatus, changedAt, lead.id);
      logLeadStatusChange(lead.id, lead.status, nextLeadStatus, changedAt, "Messaggio segnato inviato manualmente dalla pagina Messages.");
    } else {
      db.prepare("UPDATE leads SET updated_at = ? WHERE id = ?").run(changedAt, lead.id);
    }

    const contact = message.channel === "whatsapp" ? lead.whatsapp : message.channel === "email" ? lead.email : message.channel === "instagram" ? lead.instagram : null;
    logOutreachEvent({
      leadId: lead.id,
      messageId: message.id,
      channel: message.channel,
      contact,
      status: "sent",
      messageText: message.body,
      note: "Invio confermato manualmente dalla pagina Messages."
    });
    logLeadEvent(
      lead.id,
      "manual_sent",
      "Messaggio segnato inviato",
      `Canale ${message.channel} · messaggio ${message.id}`,
      { messageId: message.id, channel: message.channel },
      changedAt
    );
    scheduleFollowup(lead.id, message.id, 3);

    const updated = db
      .prepare(
        `SELECT messages.*, leads.status AS lead_status,
          (
            SELECT outreach_logs.status
            FROM outreach_logs
            WHERE outreach_logs.message_id = messages.id
            ORDER BY coalesce(outreach_logs.sent_at, outreach_logs.opened_at, outreach_logs.created_at) DESC, outreach_logs.id DESC
            LIMIT 1
          ) AS outreach_status
         FROM messages
         JOIN leads ON leads.id = messages.lead_id
         WHERE messages.id = ?`
      )
      .get(message.id);
    return NextResponse.json({ message: updated, leadStatus: nextLeadStatus });
  }

  if (body.action === "regenerate" && body.leadId) {
    const result = await generateDrafts({ leadId: Number(body.leadId) });
    return NextResponse.json(result);
  }
  if (body.action === "clean_duplicates") {
    const result = dedupeDatabase();
    return NextResponse.json(result);
  }
  return NextResponse.json({ error: "Azione non supportata" }, { status: 400 });
}
