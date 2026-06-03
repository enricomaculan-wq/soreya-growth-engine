import { NextResponse } from "next/server";
import { z } from "zod";
import { getDiscoveryEnvStatus } from "@/lib/discovery/env-status";
import { getAutomationSettings, updateAutomationSettings } from "@/lib/settings";

export const runtime = "nodejs";

const settingsSchema = z.object({
  auto_approve_min_score: z.coerce.number().int().min(1).max(10).optional(),
  auto_reject_below_score: z.coerce.number().int().min(1).max(10).optional(),
  prefer_whatsapp: z.boolean().optional(),
  max_daily_ready_per_campaign: z.coerce.number().int().min(1).max(500).optional(),
  followup_after_days: z.coerce.number().int().min(1).max(60).optional(),
  max_whatsapp_per_day: z.coerce.number().int().min(1).max(500).optional(),
  max_email_per_day: z.coerce.number().int().min(1).max(1000).optional(),
  max_instagram_per_day: z.coerce.number().int().min(1).max(500).optional(),
  cooldown_after_batch: z.coerce.number().int().min(1).max(100).optional()
});

export async function GET() {
  return NextResponse.json({ settings: getAutomationSettings(), discovery: getDiscoveryEnvStatus() });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = settingsSchema.parse(body);
  return NextResponse.json({ settings: updateAutomationSettings(input) });
}
