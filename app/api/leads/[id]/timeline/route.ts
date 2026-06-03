import { NextResponse } from "next/server";
import { z } from "zod";
import { getLeadTimeline, logLeadNote } from "@/lib/timeline";

export const runtime = "nodejs";

const noteSchema = z.object({
  note: z.string().trim().min(1).max(4000)
});

type RouteContext = {
  params: Promise<{ id: string }>;
};

async function leadIdFromContext(context: RouteContext) {
  const params = await context.params;
  const leadId = Number(params.id);
  return Number.isInteger(leadId) && leadId > 0 ? leadId : null;
}

export async function GET(_request: Request, context: RouteContext) {
  const leadId = await leadIdFromContext(context);
  if (!leadId) return NextResponse.json({ error: "Lead non valido" }, { status: 400 });

  const timeline = getLeadTimeline(leadId);
  if (!timeline) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

  return NextResponse.json({ timeline });
}

export async function POST(request: Request, context: RouteContext) {
  const leadId = await leadIdFromContext(context);
  if (!leadId) return NextResponse.json({ error: "Lead non valido" }, { status: 400 });

  const timeline = getLeadTimeline(leadId);
  if (!timeline) return NextResponse.json({ error: "Lead non trovato" }, { status: 404 });

  const body = await request.json().catch(() => ({}));
  const input = noteSchema.parse(body);
  logLeadNote(leadId, input.note);

  return NextResponse.json({ timeline: getLeadTimeline(leadId) });
}
