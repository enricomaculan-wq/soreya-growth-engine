import { NextResponse } from "next/server";
import { discoverRequestSchema } from "@/lib/schema";
import { discoverForCampaign } from "@/lib/workflows";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = discoverRequestSchema.parse(body);
  const result = await discoverForCampaign(input.campaignId, { discoveryMode: input.mode || "standard" });
  return NextResponse.json(result);
}
