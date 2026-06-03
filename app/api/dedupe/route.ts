import { NextResponse } from "next/server";
import { dedupeDatabase } from "@/lib/dedupe";

export const runtime = "nodejs";

export async function POST(request: Request) {
  await request.json().catch(() => ({}));
  const result = dedupeDatabase();
  return NextResponse.json(result);
}
