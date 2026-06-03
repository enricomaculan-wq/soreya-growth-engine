import type Database from "better-sqlite3";
import { getDb } from "./db";
import { messageVariantIds, normalizeMessageVariantId, type MessageVariantId } from "./message-variant-shared";

export {
  messageVariantIds,
  messageVariants,
  normalizeMessageVariantId,
  variantLabel,
  type MessageVariant,
  type MessageVariantId
} from "./message-variant-shared";

const interestedCategories = [
  "interested",
  "asked_info",
  "booked_call",
  "interested_link",
  "interested_call",
  "price_question",
  "asks_how_it_works",
  "asks_demo_or_site"
];

export function pickBalancedMessageVariant(db: Database.Database = getDb()): MessageVariantId {
  const placeholders = interestedCategories.map(() => "?").join(",");
  const rows = db
    .prepare(
      `SELECT
        message_variants.id AS variant_id,
        COUNT(DISTINCT CASE
          WHEN messages.status = 'sent'
            OR leads.status IN ('contacted', 'sent', 'replied', 'interested', 'follow_up', 'not_interested', 'call_booked', 'customer', 'no_response')
          THEN messages.id
        END) AS sent,
        COUNT(DISTINCT replies.id) AS replies,
        COUNT(DISTINCT CASE WHEN replies.category IN (${placeholders}) THEN replies.id END) AS interested
       FROM message_variants
       LEFT JOIN messages ON messages.variant_id = message_variants.id
       LEFT JOIN leads ON leads.id = messages.lead_id
       LEFT JOIN replies ON replies.lead_id = leads.id
       WHERE message_variants.id IN ('control_human_confirmation', 'missed_requests', 'operational_workload')
       GROUP BY message_variants.id`
    )
    .all(...interestedCategories) as Array<{
    variant_id: string;
    sent: number;
    replies: number;
    interested: number;
  }>;

  const byVariant = new Map(rows.map((row) => [normalizeMessageVariantId(row.variant_id), row]));

  const scored = messageVariantIds.map((id) => {
    const stats = byVariant.get(id) || { sent: 0, replies: 0, interested: 0 };
    const sent = stats.sent || 0;
    const replies = stats.replies || 0;
    const interested = stats.interested || 0;
    const replyRate = sent > 0 ? replies / sent : 0;
    const interestRate = replies > 0 ? interested / replies : replyRate;
    const explorationBonus = sent < 8 ? 0.12 : 0;
    const performanceScore = interestRate * 0.65 + replyRate * 0.35 + explorationBonus;
    return { id, sent, performanceScore };
  });

  return scored
    .slice()
    .sort((a, b) => {
      const aExplore = a.sent < 8;
      const bExplore = b.sent < 8;
      if (aExplore !== bExplore) return aExplore ? -1 : 1;
      if (b.performanceScore !== a.performanceScore) return b.performanceScore - a.performanceScore;
      if (a.sent !== b.sent) return a.sent - b.sent;
      return messageVariantIds.indexOf(a.id) - messageVariantIds.indexOf(b.id);
    })[0].id;
}

export function existingVariantForLead(leadId: number, db: Database.Database = getDb()): MessageVariantId | null {
  const row = db
    .prepare("SELECT variant_id FROM messages WHERE lead_id = ? ORDER BY updated_at DESC, id DESC LIMIT 1")
    .get(leadId) as { variant_id: string | null } | undefined;
  return row ? normalizeMessageVariantId(row.variant_id) : null;
}

export function variantForNewOrExistingMessage(leadId: number, db: Database.Database = getDb()): MessageVariantId {
  return existingVariantForLead(leadId, db) || pickBalancedMessageVariant(db);
}
