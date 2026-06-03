import { loadLocalEnv } from "../lib/env";
import { getDb, initDb, nowIso, type LeadRow } from "../lib/db";
import { enrichExistingLeadContacts } from "../lib/lead-enrichment";
import { generateMessagesForLead } from "../lib/messages";
import { variantForNewOrExistingMessage } from "../lib/message-variants";
import { isValidEmail } from "../lib/scoring";
import { applyAutoApprovalForLead } from "../lib/automation";
import { upsertMessage } from "../lib/workflows";
import { logLeadEvent, logLeadStatusChange } from "../lib/timeline";

loadLocalEnv();
initDb();

const leadIdsFlag = process.argv.findIndex((arg) => arg === "--ids");
const explicitIds =
  leadIdsFlag >= 0
    ? process.argv[leadIdsFlag + 1]
        ?.split(",")
        .map((value) => Number(value.trim()))
        .filter((value) => Number.isFinite(value) && value > 0) || []
    : [];

const db = getDb();
const leads = (
  explicitIds.length
    ? db
        .prepare(
          `SELECT leads.*
           FROM leads
           WHERE leads.id IN (${explicitIds.map(() => "?").join(",")})
             AND leads.merged_into_lead_id IS NULL`
        )
        .all(...explicitIds)
    : db
        .prepare(
          `SELECT leads.*
           FROM leads
           JOIN messages ON messages.lead_id = leads.id
             AND messages.id = (
               SELECT id FROM messages WHERE lead_id = leads.id ORDER BY updated_at DESC, id DESC LIMIT 1
             )
           WHERE leads.merged_into_lead_id IS NULL
             AND leads.status = 'skipped'
             AND messages.channel = 'whatsapp'`
        )
        .all()
) as LeadRow[];

console.log(`Lead saltati (WhatsApp) da convertire su email: ${leads.length}`);

type ResultRow = {
  id: number;
  company_name: string;
  before: string;
  after: string;
  email: string | null;
  website: string | null;
  note: string;
};

function isWeakEmail(email: string | null | undefined) {
  const value = (email || "").trim().toLowerCase();
  return !value || value.includes("pec.it") || value.includes("legalmail.it");
}

const results: ResultRow[] = [];

for (const lead of leads) {
  const campaign = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(lead.campaign_id) as
    | { id: number; sector: string; city: string; min_score: number; language?: string | null }
    | undefined;
  if (!campaign) {
    results.push({
      id: lead.id,
      company_name: lead.company_name,
      before: lead.status,
      after: lead.status,
      email: lead.email,
      website: lead.website,
      note: "Campagna non trovata"
    });
    continue;
  }

  let working = lead;
  let note = "";

  if (isWeakEmail(working.email)) {
    const enrichment = await enrichExistingLeadContacts(lead, campaign);
    working = enrichment.lead;
    if (enrichment.emailFound && working.email && !isWeakEmail(working.email)) {
      note = "Email trovata via crawl/enrichment";
    } else if (enrichment.emailFound && working.email) {
      note = "Solo PEC/legalmail trovata";
    } else if (working.website) {
      note = "Nessuna email trovata sul sito";
    } else {
      note = "Nessun sito disponibile per crawl";
    }
  } else {
    note = "Email già presente in anagrafica";
  }

  if (!isValidEmail(working.email)) {
    results.push({
      id: working.id,
      company_name: working.company_name,
      before: lead.status,
      after: working.status,
      email: working.email,
      website: working.website,
      note
    });
    continue;
  }

  const now = nowIso();
  const variantId = variantForNewOrExistingMessage(working.id, db);
  const language = campaign.language || "it";
  const messages = await generateMessagesForLead(working, campaign, variantId, { channel: "email" });

  db.prepare(
    `UPDATE leads
     SET status = 'needs_review',
         best_channel = 'email',
         whatsapp = NULL,
         email = coalesce(?, email),
         updated_at = ?
     WHERE id = ?`
  ).run(working.email, now, working.id);

  upsertMessage(working.id, "email", messages.email_subject, messages.email_message, messages.followup_message, language, variantId);

  logLeadStatusChange(working.id, working.status, "needs_review", now, "Recupero email dopo skip WhatsApp senza account.");
  logLeadEvent(working.id, "enrichment", "Recupero email post-skip WA", note || "Email disponibile, canale spostato su email.", {
    email: working.email,
    previousChannel: "whatsapp"
  });

  applyAutoApprovalForLead(working.id);
  const updated = db.prepare("SELECT status, email, best_channel FROM leads WHERE id = ?").get(working.id) as {
    status: string;
    email: string | null;
    best_channel: string | null;
  };

  results.push({
    id: working.id,
    company_name: working.company_name,
    before: lead.status,
    after: updated.status,
    email: updated.email,
    website: working.website,
    note: `${note} · bozza email · ${updated.best_channel || "n/d"}`
  });
}

console.log("\nRisultati:");
for (const row of results) {
  console.log(
    `- #${row.id} ${row.company_name}\n  email: ${row.email || "—"}\n  sito: ${row.website || "—"}\n  status: ${row.before} → ${row.after}\n  ${row.note}`
  );
}

const recovered = results.filter((row) => row.email && row.after !== "skipped").length;
const missing = results.filter((row) => !row.email).length;
console.log(`\nPronti su email: ${recovered}/${results.length} · ancora senza email: ${missing}`);
