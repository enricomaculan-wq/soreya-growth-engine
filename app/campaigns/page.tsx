"use client";

import { FormEvent, useEffect, useState } from "react";
import { api, Badge, Button, Campaign, Field, inputClass, PageTitle, Panel } from "../ui";

const defaultForm = {
  product: "soreya",
  sector: "centri estetici",
  city: "Provincia di Vicenza",
  country: "Italia",
  language: "it",
  limit_count: 40,
  daily_outreach_limit: 25,
  min_score: 7
};

type AutomationReport = {
  status: string;
  discovered: number;
  saved_to_crm: number;
  duplicates_merged: number;
  rescored: number;
  classified: number;
  qualified: number;
  ready_to_contact: number;
  missing_contact: number;
  low_score: number;
  duplicate: number;
  invalid: number;
  drafts_generated: number;
  messages_ready: number;
  queue_prepared: number;
  queue_date: string | null;
  next_actions: string[];
  warnings: string[];
  errors: string[];
  logs: string[];
};

type DedupeSummary = {
  scannedLeads: number;
  duplicateGroupsFound: number;
  mergedLeads: number;
  duplicatesMarked: number;
  contactsRecovered: number;
  removedMessages: number;
};

type ConvertInstagramSummary = {
  dedupe: DedupeSummary;
  scanned: number;
  processed: number;
  emailFound: number;
  whatsappFound: number;
  merged: number;
  draftsGenerated: number;
  stillInstagram: number;
  skipped: number;
};

function formatConvertInstagramSummary(result: ConvertInstagramSummary) {
  return [
    "Conversione IG → email completata.",
    `Lead Instagram analizzati: ${result.scanned}`,
    `Email trovate: ${result.emailFound}`,
    `Bozze generate/aggiornate: ${result.draftsGenerated}`,
    `Duplicati fusi: ${result.merged}`,
    result.stillInstagram ? `Ancora solo Instagram: ${result.stillInstagram}` : null
  ]
    .filter(Boolean)
    .join("\n");
}

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error.trim()) return error;
  if (typeof Event !== "undefined" && error instanceof Event) {
    return `${fallback}: evento browser ${error.type || "non specificato"}.`;
  }
  if (error && typeof error === "object" && "message" in error) {
    const message = String((error as { message?: unknown }).message || "").trim();
    if (message) return message;
  }
  return fallback;
}

function nextRecommendedAction(campaign: Campaign) {
  if ((campaign.queue_today_count || 0) > 0) return "send today queue";
  if ((campaign.ready_to_contact_count || 0) > 0 && !(campaign.queue_today_count || 0)) return "run automation";
  if ((campaign.qualified_count || 0) > 0 && !(campaign.messages_ready_count || 0)) return "generate drafts";
  if ((campaign.missing_contact_count || 0) > 0) return "review missing contacts";
  if ((campaign.duplicate_count || 0) > 0) return "review duplicates";
  return "run automation";
}

function formatAutomationNotice(report: AutomationReport) {
  const summary = {
    status: report.status,
    discovered: report.discovered,
    saved_to_crm: report.saved_to_crm,
    duplicates_merged: report.duplicates_merged,
    rescored: report.rescored,
    classified: report.classified,
    qualified: report.qualified,
    ready_to_contact: report.ready_to_contact,
    drafts_generated: report.drafts_generated,
    queue_prepared: report.queue_prepared,
    queue_date: report.queue_date,
    next_actions: report.next_actions,
    warnings: report.warnings,
    errors: report.errors
  };
  return `automation report\n${JSON.stringify(summary, null, 2)}`;
}

function formatDedupeSummary(result: DedupeSummary) {
  return [
    "dedupe summary",
    `lead analizzati: ${result.scannedLeads}`,
    `gruppi duplicati trovati: ${result.duplicateGroupsFound}`,
    `lead fusi: ${result.mergedLeads}`,
    `duplicati marcati: ${result.duplicatesMarked}`,
    `contatti recuperati tramite merge: ${result.contactsRecovered}`,
    `messaggi duplicati rimossi: ${result.removedMessages}`
  ].join("\n");
}

export default function CampaignsPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [form, setForm] = useState(defaultForm);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState("");

  async function load() {
    const campaignData = await api<{ campaigns: Campaign[] }>("/api/campaigns");
    setCampaigns(campaignData.campaigns);
  }

  useEffect(() => {
    load().catch((error) => setNotice(errorMessage(error, "Errore caricamento campagne")));
  }, []);

  async function createCampaign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("create");
    setNotice("");
    const payload = { ...form };
    try {
      await api("/api/campaigns", { method: "POST", body: JSON.stringify(payload) });
      setNotice("Campagna creata.");
      await load();
    } catch (error) {
      setNotice(errorMessage(error, "Errore creazione campagna"));
    } finally {
      setBusy(null);
    }
  }

  async function runAction(id: number, action: "discover" | "generate" | "nightly" | "automation" | "dedupe" | "convert_instagram") {
    setBusy(`${action}-${id}`);
    setNotice("");
    try {
      const endpoints = {
        discover: ["/api/discover", { campaignId: id }],
        generate: ["/api/generate", { campaignId: id }],
        nightly: ["/api/nightly", { campaignId: id, mode: "deep" }],
        automation: ["/api/campaigns/automation", { campaignId: id }],
        dedupe: ["/api/dedupe", { campaignId: id }],
        convert_instagram: ["/api/generate", { action: "convert_instagram", campaignId: id, limit: 200 }]
      } as const;
      const [url, body] = endpoints[action];
      const result = await api<Record<string, unknown> & { logs?: string[]; report?: AutomationReport } & Partial<DedupeSummary> & Partial<ConvertInstagramSummary>>(url, { method: "POST", body: JSON.stringify(body) });
      if (result.report) setNotice(formatAutomationNotice(result.report));
      else if (typeof result.scanned === "number" && action === "convert_instagram") setNotice(formatConvertInstagramSummary(result as ConvertInstagramSummary));
      else if (typeof result.scannedLeads === "number") setNotice(formatDedupeSummary(result as DedupeSummary));
      else setNotice(result.logs?.length ? `${action}\n${result.logs.join("\n")}` : `${action}: ${JSON.stringify(result)}`);
      await load();
    } catch (error) {
      setNotice(errorMessage(error, `Errore azione ${action}`));
    } finally {
      setBusy(null);
    }
  }

  return (
    <main>
      <PageTitle title="Campaigns" subtitle="Crea campagne, mappa il mercato per area target e prepara la coda commerciale senza invii automatici." />

      {notice ? <div className="mb-4 whitespace-pre-line rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <Panel>
        <form onSubmit={createCampaign} className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Product">
            <select className={inputClass} value={form.product} onChange={(event) => setForm({ ...form, product: event.target.value })}>
              <option value="soreya">soreya</option>
              <option value="humansurface">humansurface</option>
              <option value="identityguard">identityguard</option>
              <option value="ads-sentinel">ads-sentinel</option>
              <option value="creator-copilot">creator-copilot</option>
            </select>
          </Field>
          <Field label="Sector">
            <input className={inputClass} value={form.sector} onChange={(event) => setForm({ ...form, sector: event.target.value })} />
          </Field>
          <Field label="Area target">
            <input
              className={inputClass}
              placeholder="Provincia di Vicenza, Vicenza e provincia, Veneto"
              value={form.city}
              onChange={(event) => setForm({ ...form, city: event.target.value })}
            />
          </Field>
          <Field label="Country">
            <input className={inputClass} value={form.country} onChange={(event) => setForm({ ...form, country: event.target.value })} />
          </Field>
          <Field label="Language">
            <input className={inputClass} value={form.language} onChange={(event) => setForm({ ...form, language: event.target.value })} />
          </Field>
          <Field label="Risultati per sessione">
            <input
              className={inputClass}
              type="number"
              min={1}
              max={100}
              value={form.limit_count}
              onChange={(event) => setForm({ ...form, limit_count: Number(event.target.value) })}
            />
          </Field>
          <Field label="Daily outreach limit">
            <input
              className={inputClass}
              type="number"
              min={1}
              max={200}
              value={form.daily_outreach_limit}
              onChange={(event) => setForm({ ...form, daily_outreach_limit: Number(event.target.value) })}
            />
          </Field>
          <Field label="Min score">
            <input
              className={inputClass}
              type="number"
              min={1}
              max={10}
              value={form.min_score}
              onChange={(event) => setForm({ ...form, min_score: Number(event.target.value) })}
            />
          </Field>
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={busy === "create"}>
              Crea campagna
            </Button>
          </div>
        </form>
      </Panel>

      <div className="mt-4 grid gap-2">
        {campaigns.map((campaign) => (
          <Panel key={campaign.id} className="!p-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-base font-semibold text-white">{campaign.product}</h2>
                  <Badge>{campaign.status}</Badge>
                </div>
                <div className="mt-0.5 text-sm text-slate-300">
                  {campaign.sector} · {campaign.city} · batch {campaign.limit_count} · outreach/giorno {campaign.daily_outreach_limit}
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Statistiche campagna</summary>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    <Badge>scoperti {campaign.lead_count || 0}</Badge>
                    <Badge tone="good">qualificati {campaign.qualified_count || 0}</Badge>
                    <Badge tone="good">da contattare {campaign.ready_to_contact_count || 0}</Badge>
                    <Badge>contattati {campaign.contacted_count || 0}</Badge>
                    <Badge tone="warn">risposte {campaign.replies_count || 0}</Badge>
                    <Badge tone="good">interessati {campaign.interested_count || 0}</Badge>
                    <Badge tone="warn">follow-up {campaign.followups_open_count || 0}</Badge>
                    <Badge tone="good">messaggi {campaign.messages_ready_count || campaign.draft_ready_count || 0}</Badge>
                    <Badge tone="good">queue {campaign.queue_today_count || 0}</Badge>
                    <Badge tone="bad">low {campaign.low_score_count || 0}</Badge>
                    <Badge tone="warn">missing {campaign.missing_contact_count || 0}</Badge>
                    <Badge tone="bad">dup {campaign.duplicate_count || 0}</Badge>
                  </div>
                </details>
                <div className="mt-1.5 text-xs text-mint">{nextRecommendedAction(campaign)}</div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button type="button" disabled={busy !== null} onClick={() => runAction(campaign.id, "automation")}>
                  Esegui automazione campagna
                </Button>
                <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => runAction(campaign.id, "dedupe")}>
                  Pulisci doppioni
                </Button>
                <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => runAction(campaign.id, "discover")}>
                  Discover
                </Button>
                <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => runAction(campaign.id, "generate")}>
                  Generate drafts
                </Button>
                <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => runAction(campaign.id, "convert_instagram")}>
                  IG → Email
                </Button>
                <Button type="button" disabled={busy !== null} onClick={() => runAction(campaign.id, "nightly")}>
                  Nightly
                </Button>
              </div>
            </div>
          </Panel>
        ))}
        {!campaigns.length ? <Panel className="text-sm text-slate-400">Nessuna campagna ancora.</Panel> : null}
      </div>
    </main>
  );
}
