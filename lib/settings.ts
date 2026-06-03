import { getDb } from "./db";

export type AutomationSettings = {
  auto_approve_min_score: number;
  auto_reject_below_score: number;
  prefer_whatsapp: boolean;
  max_daily_ready_per_campaign: number;
  followup_after_days: number;
  max_whatsapp_per_day: number;
  max_email_per_day: number;
  max_instagram_per_day: number;
  cooldown_after_batch: number;
};

export const defaultAutomationSettings: AutomationSettings = {
  auto_approve_min_score: 8,
  auto_reject_below_score: 6,
  prefer_whatsapp: true,
  max_daily_ready_per_campaign: 50,
  followup_after_days: 3,
  max_whatsapp_per_day: 35,
  max_email_per_day: 60,
  max_instagram_per_day: 5,
  cooldown_after_batch: 10
};

function asNumber(value: string | null | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function asBoolean(value: string | null | undefined, fallback: boolean) {
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

export function getSetting(key: string) {
  const row = getDb().prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string | null } | undefined;
  return row?.value ?? null;
}

export function setSetting(key: string, value: string) {
  getDb().prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}

export function getAutomationSettings(): AutomationSettings {
  return {
    auto_approve_min_score: asNumber(getSetting("auto_approve_min_score"), defaultAutomationSettings.auto_approve_min_score),
    auto_reject_below_score: asNumber(getSetting("auto_reject_below_score"), defaultAutomationSettings.auto_reject_below_score),
    prefer_whatsapp: asBoolean(getSetting("prefer_whatsapp"), defaultAutomationSettings.prefer_whatsapp),
    max_daily_ready_per_campaign: asNumber(getSetting("max_daily_ready_per_campaign"), defaultAutomationSettings.max_daily_ready_per_campaign),
    followup_after_days: asNumber(getSetting("followup_after_days"), defaultAutomationSettings.followup_after_days),
    max_whatsapp_per_day: asNumber(getSetting("max_whatsapp_per_day"), defaultAutomationSettings.max_whatsapp_per_day),
    max_email_per_day: asNumber(getSetting("max_email_per_day"), defaultAutomationSettings.max_email_per_day),
    max_instagram_per_day: asNumber(getSetting("max_instagram_per_day"), defaultAutomationSettings.max_instagram_per_day),
    cooldown_after_batch: asNumber(getSetting("cooldown_after_batch"), defaultAutomationSettings.cooldown_after_batch)
  };
}

export function updateAutomationSettings(input: Partial<AutomationSettings>) {
  const current = getAutomationSettings();
  const next: AutomationSettings = {
    auto_approve_min_score: Math.min(10, Math.max(1, Math.round(input.auto_approve_min_score ?? current.auto_approve_min_score))),
    auto_reject_below_score: Math.min(10, Math.max(1, Math.round(input.auto_reject_below_score ?? current.auto_reject_below_score))),
    prefer_whatsapp: input.prefer_whatsapp ?? current.prefer_whatsapp,
    max_daily_ready_per_campaign: Math.max(1, Math.round(input.max_daily_ready_per_campaign ?? current.max_daily_ready_per_campaign)),
    followup_after_days: Math.max(1, Math.round(input.followup_after_days ?? current.followup_after_days)),
    max_whatsapp_per_day: Math.max(1, Math.round(input.max_whatsapp_per_day ?? current.max_whatsapp_per_day)),
    max_email_per_day: Math.max(1, Math.round(input.max_email_per_day ?? current.max_email_per_day)),
    max_instagram_per_day: Math.max(1, Math.round(input.max_instagram_per_day ?? current.max_instagram_per_day)),
    cooldown_after_batch: Math.max(1, Math.round(input.cooldown_after_batch ?? current.cooldown_after_batch))
  };

  for (const [key, value] of Object.entries(next)) {
    setSetting(key, String(value));
  }

  return next;
}
