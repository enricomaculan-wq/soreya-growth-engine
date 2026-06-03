import { NextResponse } from "next/server";
import { z } from "zod";
import { getQueueState, openQueueItem, updateQueueItem } from "@/lib/queue";

export const runtime = "nodejs";

const queueActionSchema = z.object({
  action: z.enum(["open", "sent", "skipped", "rejected", "opened_not_sent"]),
  type: z.enum(["initial", "followup"]),
  leadId: z.coerce.number().int().positive(),
  followupId: z.coerce.number().int().positive().nullable().optional()
});

export async function GET() {
  return NextResponse.json(getQueueState());
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = queueActionSchema.parse(body);

  if (input.action === "open") {
    return NextResponse.json(openQueueItem(input.type, input.leadId, input.followupId));
  }

  return NextResponse.json(updateQueueItem(input.type, input.leadId, input.action, input.followupId));
}
