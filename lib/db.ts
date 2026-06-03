import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { applyCampaignZonePresets } from "./campaign-zones";

const dbFile = path.join(process.cwd(), "data", "soreya-growth.db");

declare global {
  // eslint-disable-next-line no-var
  var __soreyaGrowthDb: Database.Database | undefined;
}

export function nowIso() {
  return new Date().toISOString();
}

const schemaSql = `
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  product TEXT NOT NULL,
  sector TEXT NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT 'Italia',
  language TEXT NOT NULL DEFAULT 'it',
  limit_count INTEGER NOT NULL DEFAULT 20,
  daily_outreach_limit INTEGER NOT NULL DEFAULT 25,
  min_score INTEGER NOT NULL DEFAULT 7,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS leads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL,
  company_name TEXT NOT NULL,
  sector TEXT,
  city TEXT,
  country TEXT,
  website TEXT,
  instagram TEXT,
  whatsapp TEXT,
  email TEXT,
  source_url TEXT,
  public_text TEXT,
  score INTEGER NOT NULL DEFAULT 0,
  score_reason TEXT,
  score_breakdown TEXT,
  best_channel TEXT,
  status TEXT NOT NULL DEFAULT 'discovered',
  merged_into_lead_id INTEGER,
  merged_at TEXT,
  duplicate_reason TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
  FOREIGN KEY (merged_into_lead_id) REFERENCES leads(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS message_variants (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  description TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  variant_id TEXT NOT NULL DEFAULT 'control_human_confirmation',
  channel TEXT NOT NULL,
  subject TEXT,
  body TEXT NOT NULL,
  followup_body TEXT,
  language TEXT NOT NULL DEFAULT 'it',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  FOREIGN KEY (variant_id) REFERENCES message_variants(id)
);

CREATE TABLE IF NOT EXISTS outreach_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  message_id INTEGER,
  channel TEXT NOT NULL,
  contact TEXT,
  status TEXT NOT NULL,
  opened_at TEXT,
  sent_at TEXT,
  message_text TEXT,
  note TEXT,
  updated_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  due_at TEXT NOT NULL,
  followup_number INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'due',
  sent_at TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  channel TEXT NOT NULL,
  incoming_text TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL,
  suggested_action TEXT,
  prepared_reply TEXT,
  status TEXT NOT NULL DEFAULT 'new',
  replied_at TEXT,
  next_followup_at TEXT,
  internal_note TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS lead_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  metadata TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS call_preps (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL UNIQUE,
  context TEXT NOT NULL,
  probable_needs TEXT NOT NULL,
  expected_objections TEXT NOT NULL,
  questions_to_ask TEXT NOT NULL,
  recommended_pitch TEXT NOT NULL,
  suggested_offer TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS proposals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lead_id INTEGER NOT NULL UNIQUE,
  call_notes TEXT,
  recommended_plan TEXT,
  needs_input TEXT,
  proposal_email TEXT NOT NULL,
  needs_summary TEXT NOT NULL,
  setup_price TEXT NOT NULL,
  monthly_fee TEXT NOT NULL,
  next_steps TEXT NOT NULL,
  tone TEXT NOT NULL DEFAULT 'professionale',
  status TEXT NOT NULL DEFAULT 'draft',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS daily_sending_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  queue_date TEXT NOT NULL,
  campaign_id INTEGER NOT NULL,
  lead_id INTEGER NOT NULL,
  message_id INTEGER NOT NULL,
  item_type TEXT NOT NULL DEFAULT 'initial',
  followup_id INTEGER,
  position INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(queue_date, lead_id),
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
  FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
  FOREIGN KEY (followup_id) REFERENCES followups(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS campaign_automation_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL,
  status TEXT NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  finished_at TEXT NOT NULL,
  FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS nightly_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'nightly',
  campaigns INTEGER NOT NULL DEFAULT 0,
  campaigns_processed INTEGER NOT NULL DEFAULT 0,
  leads_found INTEGER NOT NULL DEFAULT 0,
  candidates_saved INTEGER NOT NULL DEFAULT 0,
  duplicates_merged INTEGER NOT NULL DEFAULT 0,
  qualified INTEGER NOT NULL DEFAULT 0,
  ready_to_contact INTEGER NOT NULL DEFAULT 0,
  drafts_generated INTEGER NOT NULL DEFAULT 0,
  queue_items INTEGER NOT NULL DEFAULT 0,
  report_path TEXT,
  report_json TEXT NOT NULL,
  warnings_json TEXT NOT NULL DEFAULT '[]',
  errors_json TEXT NOT NULL DEFAULT '[]',
  error_message TEXT,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS suppression_list (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,
  value TEXT NOT NULL,
  reason TEXT NOT NULL,
  lead_id INTEGER,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(type, value),
  FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE INDEX IF NOT EXISTS idx_campaigns_status ON campaigns(status);
CREATE INDEX IF NOT EXISTS idx_leads_campaign_status ON leads(campaign_id, status);
CREATE INDEX IF NOT EXISTS idx_leads_score ON leads(score DESC);
CREATE INDEX IF NOT EXISTS idx_messages_lead_channel ON messages(lead_id, channel);
CREATE INDEX IF NOT EXISTS idx_followups_due ON followups(due_at, status);
CREATE INDEX IF NOT EXISTS idx_replies_status ON replies(status);
CREATE INDEX IF NOT EXISTS idx_lead_events_lead_created ON lead_events(lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_call_preps_lead ON call_preps(lead_id);
CREATE INDEX IF NOT EXISTS idx_proposals_lead ON proposals(lead_id);
CREATE INDEX IF NOT EXISTS idx_daily_sending_queue_date_status ON daily_sending_queue(queue_date, status, position);
CREATE INDEX IF NOT EXISTS idx_campaign_automation_runs_campaign ON campaign_automation_runs(campaign_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_nightly_runs_finished ON nightly_runs(finished_at DESC);
CREATE INDEX IF NOT EXISTS idx_nightly_runs_status ON nightly_runs(status, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_suppression_list_type_value ON suppression_list(type, value);
CREATE INDEX IF NOT EXISTS idx_suppression_list_expires ON suppression_list(expires_at);
`;

export function getDb() {
  if (!globalThis.__soreyaGrowthDb) {
    mkdirSync(path.dirname(dbFile), { recursive: true });
    const db = new Database(dbFile);
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.exec(schemaSql);
    migrateDb(db);
    seedSettings(db);
    seedMessageVariants(db);
    globalThis.__soreyaGrowthDb = db;
  }
  return globalThis.__soreyaGrowthDb;
}

export function initDb() {
  getDb();
  applyCampaignZonePresets();
  return dbFile;
}

function seedSettings(db: Database.Database) {
  const now = nowIso();
  const insert = db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)");
  insert.run("signature", "");
  insert.run("created_at", now);
  insert.run("auto_approve_min_score", "8");
  insert.run("auto_reject_below_score", "6");
  insert.run("prefer_whatsapp", "true");
  insert.run("max_daily_ready_per_campaign", "50");
  insert.run("followup_after_days", "3");
  insert.run("max_whatsapp_per_day", "25");
  insert.run("max_email_per_day", "50");
  insert.run("max_instagram_per_day", "20");
  insert.run("cooldown_after_batch", "10");
}

function seedMessageVariants(db: Database.Database) {
  const now = nowIso();
  const insert = db.prepare("INSERT OR IGNORE INTO message_variants (id, label, description, created_at) VALUES (?, ?, ?, ?)");
  insert.run(
    "control_human_confirmation",
    "Control: calendario",
    "Messaggio base centrato su messaggi clienti, calendario, date e orari.",
    now
  );
  insert.run(
    "missed_requests",
    "Appuntamenti",
    "Messaggio centrato su richieste di appuntamento, disponibilità e cambi orario.",
    now
  );
  insert.run(
    "operational_workload",
    "Tempo risparmiato",
    "Messaggio centrato sul tempo risparmiato nello scrivere risposte ai clienti.",
    now
  );
}

function migrateDb(db: Database.Database) {
  const campaignColumns = db.prepare("PRAGMA table_info(campaigns)").all() as Array<{ name: string }>;
  if (!campaignColumns.some((column) => column.name === "daily_outreach_limit")) {
    db.prepare("ALTER TABLE campaigns ADD COLUMN daily_outreach_limit INTEGER NOT NULL DEFAULT 25").run();
  }
  if (!campaignColumns.some((column) => column.name === "last_discovery_at")) {
    db.prepare("ALTER TABLE campaigns ADD COLUMN last_discovery_at TEXT").run();
  }
  const leadColumns = db.prepare("PRAGMA table_info(leads)").all() as Array<{ name: string }>;
  if (!leadColumns.some((column) => column.name === "score_breakdown")) {
    db.prepare("ALTER TABLE leads ADD COLUMN score_breakdown TEXT").run();
  }
  if (!leadColumns.some((column) => column.name === "merged_into_lead_id")) {
    db.prepare("ALTER TABLE leads ADD COLUMN merged_into_lead_id INTEGER").run();
  }
  if (!leadColumns.some((column) => column.name === "merged_at")) {
    db.prepare("ALTER TABLE leads ADD COLUMN merged_at TEXT").run();
  }
  if (!leadColumns.some((column) => column.name === "duplicate_reason")) {
    db.prepare("ALTER TABLE leads ADD COLUMN duplicate_reason TEXT").run();
  }
  if (!leadColumns.some((column) => column.name === "google_place_id")) {
    db.prepare("ALTER TABLE leads ADD COLUMN google_place_id TEXT").run();
  }
  const followupColumns = db.prepare("PRAGMA table_info(followups)").all() as Array<{ name: string }>;
  if (!followupColumns.some((column) => column.name === "sent_at")) {
    db.prepare("ALTER TABLE followups ADD COLUMN sent_at TEXT").run();
  }
  const outreachColumns = db.prepare("PRAGMA table_info(outreach_logs)").all() as Array<{ name: string }>;
  if (!outreachColumns.some((column) => column.name === "opened_at")) {
    db.prepare("ALTER TABLE outreach_logs ADD COLUMN opened_at TEXT").run();
  }
  if (!outreachColumns.some((column) => column.name === "message_text")) {
    db.prepare("ALTER TABLE outreach_logs ADD COLUMN message_text TEXT").run();
  }
  if (!outreachColumns.some((column) => column.name === "note")) {
    db.prepare("ALTER TABLE outreach_logs ADD COLUMN note TEXT").run();
  }
  if (!outreachColumns.some((column) => column.name === "updated_at")) {
    db.prepare("ALTER TABLE outreach_logs ADD COLUMN updated_at TEXT").run();
  }
  const replyColumns = db.prepare("PRAGMA table_info(replies)").all() as Array<{ name: string }>;
  if (!replyColumns.some((column) => column.name === "replied_at")) {
    db.prepare("ALTER TABLE replies ADD COLUMN replied_at TEXT").run();
  }
  if (!replyColumns.some((column) => column.name === "next_followup_at")) {
    db.prepare("ALTER TABLE replies ADD COLUMN next_followup_at TEXT").run();
  }
  if (!replyColumns.some((column) => column.name === "internal_note")) {
    db.prepare("ALTER TABLE replies ADD COLUMN internal_note TEXT").run();
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS message_variants (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT,
      created_at TEXT NOT NULL
    );
  `);
  db.prepare("UPDATE message_variants SET label = ?, description = ? WHERE id = ?").run(
    "Control: calendario",
    "Messaggio base centrato su messaggi clienti, calendario, date e orari.",
    "control_human_confirmation"
  );
  db.prepare("UPDATE message_variants SET label = ?, description = ? WHERE id = ?").run(
    "Appuntamenti",
    "Messaggio centrato su richieste di appuntamento, disponibilità e cambi orario.",
    "missed_requests"
  );
  db.prepare("UPDATE message_variants SET label = ?, description = ? WHERE id = ?").run(
    "Tempo risparmiato",
    "Messaggio centrato sul tempo risparmiato nello scrivere risposte ai clienti.",
    "operational_workload"
  );
  const messageColumns = db.prepare("PRAGMA table_info(messages)").all() as Array<{ name: string }>;
  if (!messageColumns.some((column) => column.name === "variant_id")) {
    db.prepare("ALTER TABLE messages ADD COLUMN variant_id TEXT NOT NULL DEFAULT 'control_human_confirmation'").run();
  }
  db.prepare("UPDATE messages SET variant_id = 'control_human_confirmation' WHERE variant_id IS NULL OR trim(variant_id) = ''").run();
  db.prepare("CREATE INDEX IF NOT EXISTS idx_messages_variant ON messages(variant_id)").run();
  db.exec(`
    CREATE TABLE IF NOT EXISTS lead_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      detail TEXT,
      metadata TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_lead_events_lead_created ON lead_events(lead_id, created_at DESC);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS campaign_automation_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      campaign_id INTEGER NOT NULL,
      status TEXT NOT NULL,
      report_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_automation_runs_campaign ON campaign_automation_runs(campaign_id, created_at DESC);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS nightly_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'nightly',
      campaigns INTEGER NOT NULL DEFAULT 0,
      campaigns_processed INTEGER NOT NULL DEFAULT 0,
      leads_found INTEGER NOT NULL DEFAULT 0,
      candidates_saved INTEGER NOT NULL DEFAULT 0,
      duplicates_merged INTEGER NOT NULL DEFAULT 0,
      qualified INTEGER NOT NULL DEFAULT 0,
      ready_to_contact INTEGER NOT NULL DEFAULT 0,
      drafts_generated INTEGER NOT NULL DEFAULT 0,
      queue_items INTEGER NOT NULL DEFAULT 0,
      report_path TEXT,
      report_json TEXT NOT NULL,
      warnings_json TEXT NOT NULL DEFAULT '[]',
      errors_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_nightly_runs_finished ON nightly_runs(finished_at DESC);
    CREATE INDEX IF NOT EXISTS idx_nightly_runs_status ON nightly_runs(status, started_at DESC);
  `);
  const nightlyColumns = db.prepare("PRAGMA table_info(nightly_runs)").all() as Array<{ name: string }>;
  const nightlyColumnNames = new Set(nightlyColumns.map((column) => column.name));
  const addNightlyColumn = (name: string, definition: string) => {
    if (!nightlyColumnNames.has(name)) db.prepare(`ALTER TABLE nightly_runs ADD COLUMN ${name} ${definition}`).run();
  };
  addNightlyColumn("mode", "TEXT NOT NULL DEFAULT 'nightly'");
  addNightlyColumn("campaigns_processed", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("leads_found", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("candidates_saved", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("duplicates_merged", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("qualified", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("ready_to_contact", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("drafts_generated", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("queue_items", "INTEGER NOT NULL DEFAULT 0");
  addNightlyColumn("error_message", "TEXT");
  addNightlyColumn("created_at", "TEXT");
  addNightlyColumn("updated_at", "TEXT");
  db.prepare("UPDATE nightly_runs SET campaigns_processed = campaigns WHERE campaigns_processed = 0 AND campaigns > 0").run();
  db.prepare("UPDATE nightly_runs SET created_at = started_at WHERE created_at IS NULL OR trim(created_at) = ''").run();
  db.prepare("UPDATE nightly_runs SET updated_at = coalesce(nullif(finished_at, ''), started_at) WHERE updated_at IS NULL OR trim(updated_at) = ''").run();
  db.prepare("CREATE INDEX IF NOT EXISTS idx_nightly_runs_status ON nightly_runs(status, started_at DESC)").run();
  db.exec(`
    CREATE TABLE IF NOT EXISTS call_preps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL UNIQUE,
      context TEXT NOT NULL,
      probable_needs TEXT NOT NULL,
      expected_objections TEXT NOT NULL,
      questions_to_ask TEXT NOT NULL,
      recommended_pitch TEXT NOT NULL,
      suggested_offer TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_call_preps_lead ON call_preps(lead_id);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS proposals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      lead_id INTEGER NOT NULL UNIQUE,
      call_notes TEXT,
      recommended_plan TEXT,
      needs_input TEXT,
      proposal_email TEXT NOT NULL,
      needs_summary TEXT NOT NULL,
      setup_price TEXT NOT NULL,
      monthly_fee TEXT NOT NULL,
      next_steps TEXT NOT NULL,
      tone TEXT NOT NULL DEFAULT 'professionale',
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_proposals_lead ON proposals(lead_id);
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_sending_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      queue_date TEXT NOT NULL,
      campaign_id INTEGER NOT NULL,
      lead_id INTEGER NOT NULL,
      message_id INTEGER NOT NULL,
      item_type TEXT NOT NULL DEFAULT 'initial',
      followup_id INTEGER,
      position INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(queue_date, lead_id),
      FOREIGN KEY (campaign_id) REFERENCES campaigns(id) ON DELETE CASCADE,
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE CASCADE,
      FOREIGN KEY (message_id) REFERENCES messages(id) ON DELETE CASCADE,
      FOREIGN KEY (followup_id) REFERENCES followups(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_daily_sending_queue_date_status ON daily_sending_queue(queue_date, status, position);
  `);
  const dailyColumns = db.prepare("PRAGMA table_info(daily_sending_queue)").all() as Array<{ name: string }>;
  if (!dailyColumns.some((column) => column.name === "item_type")) {
    db.prepare("ALTER TABLE daily_sending_queue ADD COLUMN item_type TEXT NOT NULL DEFAULT 'initial'").run();
  }
  if (!dailyColumns.some((column) => column.name === "followup_id")) {
    db.prepare("ALTER TABLE daily_sending_queue ADD COLUMN followup_id INTEGER").run();
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS suppression_list (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL,
      value TEXT NOT NULL,
      reason TEXT NOT NULL,
      lead_id INTEGER,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(type, value),
      FOREIGN KEY (lead_id) REFERENCES leads(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_suppression_list_type_value ON suppression_list(type, value);
    CREATE INDEX IF NOT EXISTS idx_suppression_list_expires ON suppression_list(expires_at);
  `);

  const channelMixMigrated = db.prepare("SELECT value FROM settings WHERE key = 'channel_mix_v2'").get() as { value: string } | undefined;
  if (!channelMixMigrated) {
    db.prepare("UPDATE settings SET value = '60' WHERE key = 'max_email_per_day'").run();
    db.prepare("UPDATE settings SET value = '35' WHERE key = 'max_whatsapp_per_day'").run();
    db.prepare("UPDATE settings SET value = '5' WHERE key = 'max_instagram_per_day'").run();
    db.prepare("INSERT INTO settings (key, value) VALUES ('channel_mix_v2', '1') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
  }
}

export type CampaignRow = {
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
  last_discovery_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LeadRow = {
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
  merged_into_lead_id?: number | null;
  merged_at?: string | null;
  duplicate_reason?: string | null;
  google_place_id?: string | null;
  created_at: string;
  updated_at: string;
};

export type MessageRow = {
  id: number;
  lead_id: number;
  variant_id: string;
  channel: string;
  subject: string | null;
  body: string;
  followup_body: string | null;
  language: string;
  status: string;
  created_at: string;
  updated_at: string;
};

export type FollowupRow = {
  id: number;
  lead_id: number;
  message_id: number;
  due_at: string;
  followup_number: number;
  status: string;
  sent_at: string | null;
  created_at: string;
};

export type ReplyRow = {
  id: number;
  lead_id: number;
  channel: string;
  incoming_text: string;
  category: string;
  priority: string;
  suggested_action: string | null;
  prepared_reply: string | null;
  status: string;
  replied_at: string | null;
  next_followup_at: string | null;
  internal_note: string | null;
  created_at: string;
};

export type LeadEventRow = {
  id: number;
  lead_id: number;
  type: string;
  title: string;
  detail: string | null;
  metadata: string | null;
  created_at: string;
};

export type CallPrepRow = {
  id: number;
  lead_id: number;
  context: string;
  probable_needs: string;
  expected_objections: string;
  questions_to_ask: string;
  recommended_pitch: string;
  suggested_offer: string;
  status: string;
  created_at: string;
  updated_at: string;
};

export type ProposalRow = {
  id: number;
  lead_id: number;
  call_notes: string | null;
  recommended_plan: string | null;
  needs_input: string | null;
  proposal_email: string;
  needs_summary: string;
  setup_price: string;
  monthly_fee: string;
  next_steps: string;
  tone: string;
  status: string;
  created_at: string;
  updated_at: string;
};

export type DailySendingQueueRow = {
  id: number;
  queue_date: string;
  campaign_id: number;
  lead_id: number;
  message_id: number;
  item_type: string;
  followup_id: number | null;
  position: number;
  status: string;
  created_at: string;
  updated_at: string;
};

export type NightlyRunRow = {
  id: number;
  status: string;
  mode: string;
  campaigns: number;
  campaigns_processed: number;
  leads_found: number;
  candidates_saved: number;
  duplicates_merged: number;
  qualified: number;
  ready_to_contact: number;
  drafts_generated: number;
  queue_items: number;
  report_path: string | null;
  report_json: string;
  warnings_json: string;
  errors_json: string;
  error_message: string | null;
  started_at: string;
  finished_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SuppressionRow = {
  id: number;
  type: string;
  value: string;
  reason: string;
  lead_id: number | null;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
};
