import { NextResponse } from "next/server";
import { z } from "zod";
import { generateProposalForLead, listProposalLeads, updateProposal } from "@/lib/proposals";

export const runtime = "nodejs";

const proposalGenerateSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  callNotes: z.string().nullable().optional(),
  recommendedPlan: z.string().nullable().optional(),
  needs: z.string().nullable().optional(),
  force: z.boolean().default(true)
});

const proposalPatchSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  callNotes: z.string().nullable().optional(),
  recommendedPlan: z.string().nullable().optional(),
  needs: z.string().nullable().optional(),
  proposal_email: z.string().min(1).optional(),
  needs_summary: z.string().min(1).optional(),
  setup_price: z.string().min(1).optional(),
  monthly_fee: z.string().min(1).optional(),
  next_steps: z.string().min(1).optional(),
  tone: z.string().min(1).optional()
});

export async function GET() {
  return NextResponse.json({ proposals: listProposalLeads() });
}

export async function POST(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = proposalGenerateSchema.parse(body);
  const proposal = await generateProposalForLead(input, input.force);
  return NextResponse.json({ proposal });
}

export async function PATCH(request: Request) {
  const body = await request.json().catch(() => ({}));
  const input = proposalPatchSchema.parse(body);
  const proposal = updateProposal(input.leadId, input);
  return NextResponse.json({ proposal });
}
