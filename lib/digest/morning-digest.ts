import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { localIsoDate } from "../dates";
import { getDb } from "../db";
import { getTodayQueueState } from "../queue";

export type MorningDigestData = {
  date: string;
  queueTotal: number;
  queuePending: number;
  queueCompleted: number;
  readyToContact: number;
  repliesNew: number;
  followupsDue: number;
  campaigns: Array<{ id: number; sector: string; city: string; ready: number; total: number }>;
  topQueue: Array<{ company_name: string; channel: string; score: number; sector: string }>;
  suggestedAction: string;
};

function count(sql: string, ...args: Array<string | number>) {
  return (getDb().prepare(sql).get(...args) as { c: number }).c;
}

export function buildMorningDigest(date = localIsoDate()): MorningDigestData {
  const queue = getTodayQueueState(date);
  const campaigns = getDb()
    .prepare(
      `SELECT campaigns.id, campaigns.sector, campaigns.city,
              COUNT(leads.id) AS total,
              SUM(CASE WHEN leads.status IN ('ready_to_contact', 'ready_to_send') THEN 1 ELSE 0 END) AS ready
       FROM campaigns
       LEFT JOIN leads ON leads.campaign_id = campaigns.id AND leads.merged_into_lead_id IS NULL
       WHERE campaigns.status = 'active'
       GROUP BY campaigns.id
       ORDER BY campaigns.id ASC`
    )
    .all() as Array<{ id: number; sector: string; city: string; total: number; ready: number }>;

  const topQueue = getDb()
    .prepare(
      `SELECT leads.company_name, messages.channel, leads.score, campaigns.sector
       FROM daily_sending_queue
       JOIN leads ON leads.id = daily_sending_queue.lead_id
       JOIN campaigns ON campaigns.id = leads.campaign_id
       JOIN messages ON messages.id = daily_sending_queue.message_id
       WHERE daily_sending_queue.queue_date = ? AND daily_sending_queue.status = 'pending'
       ORDER BY daily_sending_queue.position ASC
       LIMIT 5`
    )
    .all(date) as Array<{ company_name: string; channel: string; score: number; sector: string }>;

  const repliesNew = count("SELECT COUNT(*) AS c FROM replies WHERE status = 'new'");
  const followupsDue = count("SELECT COUNT(*) AS c FROM followups WHERE status = 'due' AND due_at <= ?", new Date().toISOString());
  const readyToContact = count(
    "SELECT COUNT(*) AS c FROM leads WHERE status IN ('ready_to_contact', 'ready_to_send') AND merged_into_lead_id IS NULL"
  );

  let suggestedAction = "Apri /queue/today e lavora la coda con O → S.";
  if (repliesNew > 0) suggestedAction = `Gestisci ${repliesNew} risposte in /replies prima della coda.`;
  else if (followupsDue > 0) suggestedAction = `Completa ${followupsDue} follow-up dovuti, poi la coda.`;
  else if (queue.pending === 0 && readyToContact > 0) suggestedAction = "Prepara la coda di oggi da /queue/today.";
  else if (queue.pending === 0) suggestedAction = "Nessuna coda: verifica nightly o lancia enrich:backlog.";

  return {
    date,
    queueTotal: queue.total,
    queuePending: queue.pending,
    queueCompleted: queue.completed,
    readyToContact,
    repliesNew,
    followupsDue,
    campaigns: campaigns.map((row) => ({
      id: row.id,
      sector: row.sector,
      city: row.city,
      ready: row.ready || 0,
      total: row.total || 0
    })),
    topQueue,
    suggestedAction
  };
}

export function formatMorningDigestMarkdown(data: MorningDigestData) {
  const lines = [
    `# Digest mattutino Soreya — ${data.date}`,
    "",
    "## Coda oggi",
    `- Completati: ${data.queueCompleted}/${data.queueTotal}`,
    `- In attesa: ${data.queuePending}`,
    `- Ready to contact totali: ${data.readyToContact}`,
    "",
    "## Per campagna",
    ...data.campaigns.map((c) => `- #${c.id} ${c.sector} (${c.city}): ${c.ready} ready / ${c.total} lead`),
    "",
    "## Top 5 in coda",
    ...(data.topQueue.length
      ? data.topQueue.map((item, index) => `${index + 1}. ${item.company_name} — ${item.channel} — score ${item.score} — ${item.sector}`)
      : ["Nessun contatto in coda."]),
    "",
    "## Attenzione",
    `- Risposte nuove: ${data.repliesNew}`,
    `- Follow-up dovuti: ${data.followupsDue}`,
    "",
    "## Prossima azione",
    data.suggestedAction,
    ""
  ];
  return lines.join("\n");
}

export function writeMorningDigest(options: { date?: string; notify?: boolean } = {}) {
  const date = options.date || localIsoDate();
  const data = buildMorningDigest(date);
  const markdown = formatMorningDigestMarkdown(data);
  const outputDir = path.join(process.cwd(), "output");
  mkdirSync(outputDir, { recursive: true });
  const filePath = path.join(outputDir, `morning-digest-${date}.md`);
  writeFileSync(filePath, markdown, "utf8");

  if (options.notify && process.platform === "darwin") {
    try {
      const title = "Soreya Growth";
      const message = `${data.queuePending} in coda · ${data.repliesNew} risposte · ${data.suggestedAction.slice(0, 80)}`;
      const script = `display notification ${JSON.stringify(message)} with title ${JSON.stringify(title)}`;
      execSync(`osascript -e ${JSON.stringify(script)}`, { stdio: "ignore" });
    } catch {
      /* notification optional */
    }
  }

  return { path: filePath, data, markdown };
}

export function morningDigestSummaryLine(data: MorningDigestData) {
  return `Digest ${data.date}: coda ${data.queueCompleted}/${data.queueTotal}, ${data.queuePending} pending, ${data.repliesNew} risposte, ${data.followupsDue} follow-up.`;
}
