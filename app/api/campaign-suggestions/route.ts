import { NextResponse } from "next/server";
import { buildCampaignSuggestions } from "@/lib/campaign-suggestions";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ suggestions: buildCampaignSuggestions() });
}
