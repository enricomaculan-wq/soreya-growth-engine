import { NextResponse } from "next/server";
import { getLatestNightlyRun, getRunningNightlyRun, runNightly } from "@/lib/workflows";

export const runtime = "nodejs";

export async function GET() {
  return NextResponse.json({ latest: getLatestNightlyRun() });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const campaignId = body.campaignId ? Number(body.campaignId) : undefined;
  const mode = body.mode === "deep" || body.mode === "manual" || body.mode === "nightly" ? body.mode : "nightly";
  const force = Boolean(body.force);

  try {
    const result = await runNightly({ campaignId, mode, force });
    return NextResponse.json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore nightly";
    const running = getRunningNightlyRun();
    const status = running ? 409 : 500;
    return NextResponse.json({ error: message, running }, { status });
  }
}
