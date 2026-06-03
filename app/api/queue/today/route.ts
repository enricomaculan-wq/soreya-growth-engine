import { NextResponse } from "next/server";
import { z } from "zod";
import {
  exportTodayQueueSession,
  getTodayQueueState,
  markDailyQueueSentAndGetState,
  openDailyQueueItem,
  prepareDailySendingQueue,
  updateDailyQueueItem
} from "@/lib/queue";
import { regenerateStaleDrafts } from "@/lib/workflows";

export const runtime = "nodejs";

const todayQueueActionSchema = z.object({
  action: z.enum(["prepare", "open", "sent", "sent_and_next", "skipped", "rejected", "opened_not_sent", "regenerate_stale", "export"]),
  dailyQueueId: z.coerce.number().int().positive().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  force: z.boolean().default(false),
  overrideSafety: z.boolean().default(false),
  limit: z.coerce.number().int().min(1).max(200).optional()
});

export async function GET(request: Request) {
  const url = new URL(request.url);
  const date = url.searchParams.get("date") || undefined;
  if (url.searchParams.get("export") === "1") {
    return NextResponse.json(exportTodayQueueSession(date));
  }
  return NextResponse.json(getTodayQueueState(date));
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = todayQueueActionSchema.parse(body);

  if (input.action === "prepare") {
    return NextResponse.json(prepareDailySendingQueue(input.date, input.force, input.overrideSafety));
  }

  if (input.action === "regenerate_stale") {
    const result = await regenerateStaleDrafts(input.limit || 100);
    return NextResponse.json({ ...result, queue: getTodayQueueState(input.date) });
  }

  if (input.action === "export") {
    return NextResponse.json(exportTodayQueueSession(input.date));
  }

  if (!input.dailyQueueId) {
    return NextResponse.json({ error: "dailyQueueId richiesto" }, { status: 400 });
  }

  if (input.action === "open") {
    return NextResponse.json(openDailyQueueItem(input.dailyQueueId));
  }

  if (input.action === "sent_and_next") {
    return NextResponse.json(markDailyQueueSentAndGetState(input.dailyQueueId, input.date));
  }

  return NextResponse.json(updateDailyQueueItem(input.dailyQueueId, input.action));
}
