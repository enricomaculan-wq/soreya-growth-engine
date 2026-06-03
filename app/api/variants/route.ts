import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";

export const runtime = "nodejs";

const interestedCategories = ["interested", "asked_info", "booked_call", "interested_link", "interested_call", "price_question", "asks_how_it_works", "asks_demo_or_site"];

export async function GET() {
  const placeholders = interestedCategories.map(() => "?").join(",");
  const variants = getDb()
    .prepare(
      `SELECT
        message_variants.id,
        message_variants.label,
        message_variants.description,
        COUNT(DISTINCT CASE
          WHEN messages.status = 'sent'
            OR leads.status IN ('contacted', 'sent', 'replied', 'interested', 'follow_up', 'not_interested', 'call_booked', 'customer', 'no_response')
          THEN messages.id
        END) AS sent_messages,
        COUNT(DISTINCT replies.id) AS replies,
        COUNT(DISTINCT CASE WHEN replies.category IN (${placeholders}) THEN replies.id END) AS interested,
        COUNT(DISTINCT CASE WHEN leads.status = 'call_booked' THEN leads.id END) AS call_booked,
        COUNT(DISTINCT CASE WHEN leads.status = 'customer' THEN leads.id END) AS customers
       FROM message_variants
       LEFT JOIN messages ON messages.variant_id = message_variants.id
       LEFT JOIN leads ON leads.id = messages.lead_id
       LEFT JOIN replies ON replies.lead_id = leads.id
       GROUP BY message_variants.id, message_variants.label, message_variants.description
       ORDER BY CASE message_variants.id
         WHEN 'control_human_confirmation' THEN 1
         WHEN 'missed_requests' THEN 2
         WHEN 'operational_workload' THEN 3
         ELSE 9
       END`
    )
    .all(...interestedCategories);

  return NextResponse.json({ variants });
}
