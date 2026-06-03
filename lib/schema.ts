import { z } from "zod";

export const supportedProducts = [
  "soreya",
  "humansurface",
  "identityguard",
  "ads-sentinel",
  "creator-copilot"
] as const;

export const leadStatuses = [
  "discovered",
  "qualified",
  "ready_to_contact",
  "contacted",
  "interested",
  "follow_up",
  "invalid",
  "duplicate",
  "merged",
  "do_not_contact",
  "not_qualified",
  "low_score",
  "missing_contact",
  "draft_ready",
  "ready_to_send",
  "needs_review",
  "auto_rejected",
  "approved",
  "skipped",
  "rejected",
  "opened",
  "opened_not_sent",
  "sent",
  "replied",
  "not_interested",
  "call_booked",
  "customer",
  "no_response"
] as const;

export const messageChannels = ["whatsapp", "email", "instagram", "linkedin", "copy_only"] as const;

export const replyCategories = [
  "interested",
  "not_interested",
  "asked_info",
  "wants_call",
  "booked_call",
  "follow_up_later",
  "wrong_contact",
  "interested_link",
  "interested_call",
  "price_question",
  "asks_how_it_works",
  "asks_demo_or_site",
  "objection_already_tool",
  "objection_privacy",
  "objection_not_interested",
  "not_now",
  "wrong_contact",
  "unclear",
  "hostile",
  "other"
] as const;

export const campaignCreateSchema = z.object({
  product: z.enum(supportedProducts).default("soreya"),
  sector: z.string().min(2),
  city: z.string().min(2),
  country: z.string().min(2).default("Italia"),
  language: z.string().min(2).default("it"),
  limit_count: z.coerce.number().int().min(1).max(100).default(30),
  daily_outreach_limit: z.coerce.number().int().min(1).max(200).default(25),
  min_score: z.coerce.number().int().min(1).max(10).default(6),
  status: z.string().default("active")
});

export const campaignPatchSchema = campaignCreateSchema.partial().extend({
  status: z.string().optional()
});

export const discoverRequestSchema = z.object({
  campaignId: z.coerce.number().int().positive(),
  mode: z.enum(["standard", "deep"]).optional()
});

export const generateRequestSchema = z.object({
  campaignId: z.coerce.number().int().positive().optional(),
  leadId: z.coerce.number().int().positive().optional(),
  action: z.enum(["convert_instagram"]).optional(),
  limit: z.coerce.number().int().positive().max(500).optional()
});

export const leadPatchSchema = z.object({
  id: z.coerce.number().int().positive(),
  company_name: z.string().min(2).max(180).optional(),
  status: z.enum(leadStatuses).optional(),
  score: z.coerce.number().int().min(0).max(10).optional(),
  best_channel: z.string().nullable().optional(),
  email: z.string().nullable().optional(),
  whatsapp: z.string().nullable().optional(),
  instagram: z.string().nullable().optional()
});

export const messagePatchSchema = z.object({
  id: z.coerce.number().int().positive(),
  body: z.string().min(1).optional(),
  subject: z.string().nullable().optional(),
  followup_body: z.string().nullable().optional(),
  status: z.string().optional()
});

export const outreachOpenSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  messageId: z.coerce.number().int().positive(),
  channel: z.enum(messageChannels),
  markOpened: z.boolean().default(true)
});

export const followupPatchSchema = z.object({
  id: z.coerce.number().int().positive(),
  status: z.enum(["due", "sent", "skipped"]).optional()
});

export const replyCreateSchema = z.object({
  leadId: z.coerce.number().int().positive(),
  channel: z.enum(messageChannels),
  incomingText: z.string().min(2),
  category: z.enum(replyCategories).optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  suggested_action: z.string().nullable().optional(),
  prepared_reply: z.string().nullable().optional(),
  repliedAt: z.string().nullable().optional(),
  nextFollowupAt: z.string().nullable().optional(),
  internalNote: z.string().nullable().optional()
});

export type CampaignCreateInput = z.infer<typeof campaignCreateSchema>;
