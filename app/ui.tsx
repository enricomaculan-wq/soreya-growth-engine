import type React from "react";
import { formatItalianPhoneForDisplay, normalizePhoneForWaMe } from "@/lib/phone";

export { formatItalianPhoneForDisplay, normalizePhoneForWaMe };

export type Campaign = {
  id: number;
  product: string;
  sector: string;
  city: string;
  country: string;
  language: string;
  limit_count: number;
  daily_outreach_limit: number;
  min_score: number;
  status: string;
  lead_count?: number;
  draft_ready_count?: number;
  qualified_count?: number;
  ready_to_contact_count?: number;
  contacted_count?: number;
  replies_count?: number;
  interested_count?: number;
  followups_open_count?: number;
  low_score_count?: number;
  missing_contact_count?: number;
  duplicate_count?: number;
  invalid_count?: number;
  not_interested_count?: number;
  messages_ready_count?: number;
  queue_today_count?: number;
};

export type CampaignSuggestion = {
  product: string;
  sector: string;
  city: string;
  reason: string;
  expected_channel: "whatsapp" | "email" | "instagram" | "mixed";
  priority: "high" | "medium" | "low";
  source_campaign_id: number | null;
};

export type Lead = {
  id: number;
  campaign_id: number;
  company_name: string;
  sector: string | null;
  city: string | null;
  country: string | null;
  website: string | null;
  instagram: string | null;
  whatsapp: string | null;
  email: string | null;
  source_url: string | null;
  public_text: string | null;
  score: number;
  score_reason: string | null;
  score_breakdown: string | null;
  best_channel: string | null;
  status: string;
  replied_at?: string | null;
  next_followup_at?: string | null;
  internal_note?: string | null;
  created_at: string;
  updated_at: string;
};

export type Message = {
  id: number;
  lead_id: number;
  variant_id: string;
  channel: string;
  subject: string | null;
  body: string;
  followup_body: string | null;
  language: string;
  status: string;
  company_name?: string;
  lead_status?: string | null;
  best_channel?: string | null;
  score?: number;
  score_reason?: string | null;
  score_breakdown?: string | null;
  outreach_status?: string | null;
  email?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  website?: string | null;
  source_url?: string | null;
};

export type MessageVariantStats = {
  id: string;
  label: string;
  description: string | null;
  sent_messages: number;
  replies: number;
  interested: number;
  call_booked: number;
  customers: number;
};

export type Followup = {
  id: number;
  lead_id: number;
  message_id: number;
  due_at: string;
  followup_number: number;
  status: string;
  sent_at?: string | null;
  company_name: string;
  channel: string;
  subject: string | null;
  body: string;
  best_channel: string | null;
  email?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
};

export type Reply = {
  id: number;
  lead_id: number;
  channel: string;
  incoming_text: string;
  category: string;
  priority: string;
  suggested_action: string | null;
  prepared_reply: string | null;
  status: string;
  replied_at?: string | null;
  next_followup_at?: string | null;
  internal_note?: string | null;
  created_at: string;
  company_name?: string;
  email?: string | null;
  whatsapp?: string | null;
  instagram?: string | null;
  best_channel?: string | null;
};

export type CallPrep = Lead & {
  product: string;
  campaign_sector: string;
  campaign_city: string;
  call_prep_id: number | null;
  context: string | null;
  probable_needs: string | null;
  expected_objections: string | null;
  questions_to_ask: string | null;
  recommended_pitch: string | null;
  suggested_offer: string | null;
  call_prep_status: string | null;
  call_prep_created_at: string | null;
  call_prep_updated_at: string | null;
};

export type Proposal = Lead & {
  product: string;
  campaign_sector: string;
  campaign_city: string;
  proposal_id: number | null;
  call_notes: string | null;
  recommended_plan: string | null;
  needs_input: string | null;
  proposal_email: string | null;
  needs_summary: string | null;
  setup_price: string | null;
  monthly_fee: string | null;
  next_steps: string | null;
  tone: string | null;
  proposal_status: string | null;
  proposal_created_at: string | null;
  proposal_updated_at: string | null;
};

export function PageTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-3xl font-semibold tracking-normal text-white">{title}</h1>
        {subtitle ? <p className="mt-2 max-w-3xl text-sm leading-6 text-slate-300">{subtitle}</p> : null}
      </div>
    </div>
  );
}

export function Panel({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-lg border border-white/10 bg-white/[0.055] p-4 shadow-xl shadow-black/10 ${className}`}>{children}</section>;
}

export function Button({
  variant = "primary",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "danger" | "ghost" | "warn" | "success" }) {
  const variants = {
    primary: "bg-mint text-ink hover:bg-mint/90",
    secondary: "bg-white/10 text-white hover:bg-white/15",
    danger: "bg-coral/90 text-ink hover:bg-coral",
    ghost: "bg-transparent text-slate-200 hover:bg-white/10",
    warn: "bg-amber-300/80 text-ink hover:bg-amber-300",
    success:
      "border border-mint !bg-mint !text-black hover:!bg-mint disabled:!border-mint disabled:!bg-mint disabled:!text-black disabled:!opacity-100"
  };

  return (
    <button
      {...props}
      className={`focus-ring rounded-md px-3 py-2 text-sm font-semibold transition disabled:cursor-not-allowed disabled:opacity-50 ${variants[variant]} ${className}`}
    />
  );
}

export function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-[0.14em] text-slate-400">{label}</span>
      {children}
    </label>
  );
}

export const inputClass =
  "focus-ring w-full rounded-md border border-white/10 bg-ink/70 px-3 py-2 text-sm text-white placeholder:text-slate-500";

export const compactDraftClass = `${inputClass} min-h-24 max-h-40 resize-y leading-5`;

export const queueDraftClass = `${inputClass} min-h-32 max-h-52 resize-y leading-5 text-sm`;

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "good" | "warn" | "bad" }) {
  const tones = {
    neutral: "border-white/10 bg-white/10 text-slate-200",
    good: "border-mint/30 bg-mint/15 text-mint",
    warn: "border-amber-300/30 bg-amber-300/15 text-amber-100",
    bad: "border-coral/30 bg-coral/15 text-coral"
  };

  return <span className={`inline-flex rounded-md border px-2 py-1 text-xs font-medium ${tones[tone]}`}>{children}</span>;
}

export function statusTone(status: string): "neutral" | "good" | "warn" | "bad" {
  if (["approved", "qualified", "ready_to_contact", "ready_to_send", "contacted", "sent", "interested", "customer", "call_booked"].includes(status)) return "good";
  if (["draft_ready", "needs_review", "opened", "opened_not_sent", "replied", "follow_up"].includes(status)) return "warn";
  if (["rejected", "auto_rejected", "not_qualified", "low_score", "missing_contact", "invalid", "duplicate", "merged", "do_not_contact", "not_interested", "no_response"].includes(status)) return "bad";
  return "neutral";
}

type ScoreBreakdown = {
  sectorScore: number;
  channelScore: number;
  qualityScore: number;
  needScore: number;
  completenessScore: number;
  blockingReasons?: string[];
  finalDecision?: string;
  labels?: {
    sector?: string;
    channel?: string;
    quality?: string;
    need?: string;
    completeness?: string;
  };
};

function parseScoreBreakdown(value: string | null | undefined): ScoreBreakdown | null {
  if (!value) return null;
  try {
    return JSON.parse(value) as ScoreBreakdown;
  } catch {
    return null;
  }
}

export function ScoreBreakdownView({ value }: { value: string | null | undefined }) {
  const breakdown = parseScoreBreakdown(value);
  if (!breakdown) return null;
  const rows = [
    { score: breakdown.sectorScore, label: breakdown.labels?.sector || "settore" },
    { score: breakdown.channelScore, label: breakdown.labels?.channel || "canale" },
    { score: breakdown.qualityScore, label: breakdown.labels?.quality || "qualità lead" },
    { score: breakdown.needScore, label: breakdown.labels?.need || "segnali appuntamento" },
    { score: breakdown.completenessScore, label: breakdown.labels?.completeness || "dati completi" }
  ];

  return (
    <details className="mt-2 rounded-md border border-white/10 bg-ink/50">
      <summary className="cursor-pointer px-2.5 py-1.5 text-xs font-medium text-slate-400 hover:text-slate-200">
        Score breakdown
      </summary>
      <div className="border-t border-white/10 px-2.5 py-2 text-xs leading-5 text-slate-300">
        <div className="grid gap-0.5 sm:grid-cols-2">
          {rows.map((row) => (
            <div key={row.label}>
              <span className="font-semibold text-mint">+{row.score}</span> {row.label}
            </div>
          ))}
        </div>
        {breakdown.blockingReasons?.length ? <div className="mt-1.5 text-coral">Blocchi: {breakdown.blockingReasons.join(", ")}</div> : null}
        <div className="mt-1.5 font-semibold text-white">Decisione: {breakdown.finalDecision || "n/d"}</div>
      </div>
    </details>
  );
}

export function leadMessage(messages: Message[], leadId: number, channel?: string | null) {
  const byLead = messages.filter((message) => message.lead_id === leadId);
  return byLead.find((message) => channel && message.channel === channel) || byLead[0] || null;
}

export function hasValidWhatsappPhone(value: string | null | undefined) {
  return /^393\d{8,10}$/.test(normalizePhoneForWaMe(value));
}

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers || {})
    }
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(text || response.statusText);
  }
  return (await response.json()) as T;
}

import { isNativeOutreachUrl } from "@/lib/outreach";

export async function openOutreachUrl(url: string | null | undefined) {
  if (!url) return;
  if (isNativeOutreachUrl(url)) {
    window.location.href = url;
    return;
  }
  window.open(url, "_blank", "noopener,noreferrer");
}

export async function openOutreach(leadId: number, messageId: number, channel: string) {
  const result = await api<{
    mode: "open" | "copy";
    url: string | null;
    fallbackUrl?: string | null;
    message: string;
    appHint?: string | null;
    steps?: string[];
  }>("/api/outreach/open", {
    method: "POST",
    body: JSON.stringify({ leadId, messageId, channel, markOpened: true })
  });

  if (result.message && navigator.clipboard) {
    await navigator.clipboard.writeText(result.message).catch(() => undefined);
  }

  if (channel === "instagram") {
    if (result.url) {
      try {
        await openOutreachUrl(result.url);
      } catch {
        if (result.fallbackUrl) await openOutreachUrl(result.fallbackUrl);
      }
      window.setTimeout(() => {
        if (result.fallbackUrl) window.open(result.fallbackUrl, "_blank", "noopener,noreferrer");
      }, 1200);
    } else if (result.fallbackUrl) {
      await openOutreachUrl(result.fallbackUrl);
    }
  } else if (result.url) {
    await openOutreachUrl(result.url);
  } else if (result.fallbackUrl) {
    await openOutreachUrl(result.fallbackUrl);
  }

  return result;
}

export async function logOutreachAction(input: {
  leadId: number;
  messageId?: number | null;
  channel: string;
  status: "copied" | "sent" | "skipped" | "rejected" | "replied";
  messageText?: string | null;
  note?: string | null;
}) {
  return api<{ ok: true }>("/api/outreach/log", {
    method: "POST",
    body: JSON.stringify(input)
  });
}

export function formatDate(value: string | null | undefined) {
  if (!value) return "n/d";
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit"
  }).format(new Date(value));
}
