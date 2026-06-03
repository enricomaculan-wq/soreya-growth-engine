import { NextResponse } from "next/server";
import { z } from "zod";
import { runCampaignAutomation } from "@/lib/workflows";

export const runtime = "nodejs";

const automationSchema = z.object({
  campaignId: z.coerce.number().int().positive()
});

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = automationSchema.parse(body);
  const report = await runCampaignAutomation(input.campaignId);
  return NextResponse.json({ report });
}
