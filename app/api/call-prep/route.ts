import { NextResponse } from "next/server";
import { z } from "zod";
import { generateCallPrepForLead, listCallPreps, updateCallPrep } from "@/lib/call-prep";

export const runtime = "nodejs";

const callPrepPostSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  force: z.boolean().default(false)
});

const callPrepPatchSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  context: z.string().optional(),
  probable_needs: z.string().optional(),
  expected_objections: z.string().optional(),
  questions_to_ask: z.string().optional(),
  recommended_pitch: z.string().optional(),
  suggested_offer: z.string().optional()
});

export async function GET() {
  const rows = listCallPreps();
  return NextResponse.json({ call_preps: rows });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = callPrepPostSchema.parse(body);
  const callPrep = await generateCallPrepForLead(input.leadId, input.force);
  return NextResponse.json({ call_prep: callPrep });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = callPrepPatchSchema.parse(body);
  const callPrep = updateCallPrep(input.leadId, input);
  return NextResponse.json({ call_prep: callPrep });
}
