import { NextResponse } from "next/server";
import { generateRequestSchema } from "@/lib/schema";
import { convertInstagramLeadsToEmail, generateDrafts } from "@/lib/workflows";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = generateRequestSchema.parse(body);

  if (input.action === "convert_instagram") {
    const result = await convertInstagramLeadsToEmail({
      campaignId: input.campaignId,
      limit: input.limit
    });
    return NextResponse.json(result);
  }

  if (!input.campaignId && !input.leadId) {
    return NextResponse.json({ error: "Serve campaignId o leadId" }, { status: 400 });
  }

  const result = await generateDrafts(input);
  return NextResponse.json(result);
}
