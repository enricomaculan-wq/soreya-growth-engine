import { NextResponse } from "next/server";
import { getDb, nowIso } from "@/lib/db";
import { buildOutreachOpen } from "@/lib/outreach";
import { outreachOpenSchema } from "@/lib/schema";
import { logLeadStatusChange } from "@/lib/timeline";
import { getLead, getMessage, logOutreachOpen } from "@/lib/workflows";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = outreachOpenSchema.parse(body);
  const lead = getLead(input.leadId);
  const message = getMessage(input.messageId);

  if (!lead || !message) {
    return NextResponse.json({ error: "Lead o messaggio non trovato" }, { status: 404 });
  }

  const result = buildOutreachOpen(lead, message, input.channel);
  logOutreachOpen(lead.id, message.id, input.channel, result.contact, "opened");

  if (input.markOpened) {
    const changedAt = nowIso();
    getDb().prepare("UPDATE leads SET status = 'opened', updated_at = ? WHERE id = ? AND status NOT IN ('sent', 'contacted')").run(changedAt, lead.id);
    if (!["sent", "contacted"].includes(lead.status)) logLeadStatusChange(lead.id, lead.status, "opened", changedAt, "Canale aperto dalla pagina lead/messages.");
  }

  return NextResponse.json({
    ...result,
    safety: result.appHint
      ? `${result.appHint}. L'invio resta manuale: conferma dalla pagina Invia oggi.`
      : "Messaggio copiato negli appunti. Nessun invio automatico."
  });
}
