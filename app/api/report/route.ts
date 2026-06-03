import { NextResponse } from "next/server";
import { buildReportMarkdown, writeDailyReport } from "@/lib/report";

export const runtime = "nodejs";

export async function GET() {
  return new Response(buildReportMarkdown(), {
    headers: {
      "Content-Type": "text/markdown; charset=utf-8"
    }
  });
}

export async function POST() {
  const path = writeDailyReport();
  return NextResponse.json({ path });
}
