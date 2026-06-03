import { NextResponse } from "next/server";
import { prepareMaximumSending } from "@/lib/workflows";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const campaignId = body.campaignId ? Number(body.campaignId) : undefined;

  try {
    const result = await prepareMaximumSending({ campaignId: Number.isFinite(campaignId) ? campaignId : undefined });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore preparazione invio";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
