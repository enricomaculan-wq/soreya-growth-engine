import { NextResponse } from "next/server";
import { getDb, nowIso } from "@/lib/db";
import { markFollowupSent, runFollowupAutomation } from "@/lib/followup-automation";
import { followupPatchSchema } from "@/lib/schema";
import { logLeadEvent } from "@/lib/timeline";
import { logOutreachOpen } from "@/lib/workflows";

export const runtime = "nodejs";

export async function GET() {
  runFollowupAutomation();
  const followups = getDb()
    .prepare(
      `SELECT followups.*, leads.company_name, leads.email, leads.whatsapp, leads.instagram, leads.best_channel,
              messages.channel, messages.subject, messages.followup_body AS body
       FROM followups
       JOIN leads ON leads.id = followups.lead_id
       JOIN messages ON messages.id = followups.message_id
       WHERE followups.status = 'due' AND followups.due_at <= ?
       ORDER BY followups.due_at ASC
       LIMIT 500`
    )
    .all(nowIso());

  return NextResponse.json({ followups });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = followupPatchSchema.parse(body);
  const db = getDb();
  const followup = db.prepare("SELECT * FROM followups WHERE id = ?").get(input.id) as
    | { id: number; lead_id: number; message_id: number }
    | undefined;
  if (!followup) return NextResponse.json({ error: "Follow-up non trovato" }, { status: 404 });

  if (input.status) {
    const changedAt = nowIso();
    db.prepare("UPDATE followups SET status = ? WHERE id = ?").run(input.status, input.id);
    if (input.status === "sent") {
      markFollowupSent(input.id);
      logOutreachOpen(followup.lead_id, followup.message_id, "followup", null, "sent");
    } else {
      logLeadEvent(followup.lead_id, "followup_updated", "Follow-up aggiornato", `Follow-up #${input.id} segnato ${input.status}.`, {
        followupId: input.id,
        status: input.status
      }, changedAt);
    }
  }

  const updated = db.prepare("SELECT *, ? AS updated_at FROM followups WHERE id = ?").get(nowIso(), input.id);
  return NextResponse.json({ followup: updated });
}
