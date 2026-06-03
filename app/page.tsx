"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  api,
  Badge,
  Button,
  Campaign,
  CampaignSuggestion,
  Followup,
  Lead,
  Message,
  MessageVariantStats,
  PageTitle,
  Panel,
  Reply,
  statusTone
} from "./ui";

type DashboardData = {
  campaigns: Campaign[];
  leads: Lead[];
  messages: Message[];
  followups: Followup[];
  replies: Reply[];
  variants: MessageVariantStats[];
  campaignSuggestions: CampaignSuggestion[];
  nightly: NightlyStatus | null;
  todayQueue: TodayQueueStatus;
};

type NightlyStatus = {
  id: number;
  status: string;
  mode: string;
  campaigns: number;
  campaignsProcessed: number;
  leadsFound: number;
  candidatesSaved: number;
  duplicatesMerged: number;
  qualified: number;
  readyToContact: number;
  draftsGenerated: number;
  queueItems: number;
  reportPath: string | null;
  warnings: string[];
  errors: string[];
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
  updatedAt: string;
  report?: {
    status?: string;
    mode?: string;
    draftMessages?: number;
    leadsFound?: number;
    candidatesSaved?: number;
    duplicatesMerged?: number;
    qualified?: number;
    readyToContact?: number;
    dailyQueue?: { total: number; pending: number; date: string };
    durationMs?: number;
  } | null;
};

type TodayQueueStatus = {
  total: number;
  pending: number;
  completed: number;
  queue_date: string;
  warnings: string[];
};

export default function Home() {
  const [data, setData] = useState<DashboardData>({
    campaigns: [],
    leads: [],
    messages: [],
    followups: [],
    replies: [],
    variants: [],
    campaignSuggestions: [],
    nightly: null,
    todayQueue: { total: 0, pending: 0, completed: 0, queue_date: "", warnings: [] }
  });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function load() {
    const [campaigns, leads, messages, followups, replies, variants, suggestions, nightly, todayQueue] = await Promise.all([
      api<{ campaigns: Campaign[] }>("/api/campaigns"),
      api<{ leads: Lead[]; messages: Message[] }>("/api/leads"),
      api<{ messages: Message[] }>("/api/messages"),
      api<{ followups: Followup[] }>("/api/followups"),
      api<{ replies: Reply[] }>("/api/replies"),
      api<{ variants: MessageVariantStats[] }>("/api/variants"),
      api<{ suggestions: CampaignSuggestion[] }>("/api/campaign-suggestions"),
      api<{ latest: NightlyStatus | null }>("/api/nightly"),
      api<TodayQueueStatus>("/api/queue/today")
    ]);

    setData({
      campaigns: campaigns.campaigns,
      leads: leads.leads,
      messages: messages.messages,
      followups: followups.followups,
      replies: replies.replies,
      variants: variants.variants,
      campaignSuggestions: suggestions.suggestions,
      nightly: nightly.latest,
      todayQueue
    });
  }

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);

  useEffect(() => {
    if (data.nightly?.status !== "running") return;
    const timer = window.setInterval(() => {
      load().catch((error) => setNotice(error.message));
    }, 10000);
    return () => window.clearInterval(timer);
  }, [data.nightly?.status]);

  const metrics = useMemo(() => {
    const today = new Date().toDateString();
    const isToday = (value: string) => new Date(value).toDateString() === today;
    return [
      { label: "Campagne attive", value: data.campaigns.filter((campaign) => campaign.status === "active").length, href: "/campaigns" },
      { label: "Lead trovati oggi", value: data.leads.filter((lead) => isToday(lead.created_at)).length, href: "/leads" },
      { label: "Bozze pronte", value: data.messages.filter((message) => ["draft", "copied"].includes(message.status)).length, href: "/messages" },
      { label: "Ready to contact", value: data.leads.filter((lead) => ["ready_to_contact", "ready_to_send"].includes(lead.status)).length, href: "/queue/today" },
      { label: "Needs review", value: data.leads.filter((lead) => lead.status === "needs_review").length, href: "/leads?status=needs_review" },
      { label: "Follow-ups due", value: data.followups.filter((followup) => new Date(followup.due_at) <= new Date()).length, href: "/queue" },
      { label: "Contattati oggi", value: data.leads.filter((lead) => ["contacted", "sent"].includes(lead.status) && isToday(lead.updated_at || lead.created_at)).length, href: "/leads?contactState=contacted" },
      { label: "Low score", value: data.leads.filter((lead) => ["not_qualified", "low_score"].includes(lead.status)).length, href: "/leads?status=low_score" },
      { label: "Missing contact", value: data.leads.filter((lead) => lead.status === "missing_contact").length, href: "/leads?status=missing_contact" },
      {
        label: "Da contattare",
        value: data.leads.filter((lead) => ["ready_to_contact", "ready_to_send", "approved", "opened"].includes(lead.status)).length,
        href: "/queue/today"
      },
      { label: "Follow-up oggi", value: data.followups.length, href: "/followups" },
      { label: "Risposte da gestire", value: data.replies.filter((reply) => reply.status === "new").length, href: "/replies" },
      {
        label: "Interessati/clienti",
        value: data.leads.filter((lead) => ["interested", "customer", "call_booked"].includes(lead.status)).length,
        href: "/leads"
      }
    ];
  }, [data]);

  async function createReport() {
    setBusy(true);
    setNotice("");
    try {
      const result = await api<{ path: string }>("/api/report", { method: "POST" });
      setNotice(`Report creato: ${result.path}`);
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore report");
    } finally {
      setBusy(false);
    }
  }

  async function runDeepNightly() {
    setBusy(true);
    setNotice("Routine notturna avviata: discovery rotativa (1 campagna) + preparazione invio.");
    try {
      const result = await api<{ status?: string; reportPath?: string }>("/api/nightly", {
        method: "POST",
        body: JSON.stringify({ mode: "nightly" })
      });
      setNotice(`Routine notturna ${result.status || "completata"}.${result.reportPath ? ` Report: ${result.reportPath}` : ""}`);
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore routine notturna");
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const nightlyLabel =
    data.nightly?.status === "running"
      ? "Sta lavorando"
      : data.nightly?.status === "completed"
        ? "Completata"
        : data.nightly?.status === "completed_with_warnings"
          ? "Completata con avvisi"
          : data.nightly?.status === "failed"
            ? "Errore"
            : "Non eseguita";
  const nightlyTone: "neutral" | "good" | "warn" | "bad" =
    data.nightly?.status === "completed" ? "good" : data.nightly?.status === "running" || data.nightly?.status === "completed_with_warnings" ? "warn" : data.nightly ? "bad" : "neutral";
  const queueProgress =
    data.todayQueue.total > 0 ? Math.round((data.todayQueue.completed / data.todayQueue.total) * 100) : 0;

  const nightlyMetrics = [
    { label: "Campagne elaborate", value: data.nightly?.campaignsProcessed ?? data.nightly?.campaigns ?? 0 },
    { label: "Lead trovati", value: data.nightly?.leadsFound ?? data.nightly?.report?.leadsFound ?? 0 },
    { label: "Candidati salvati", value: data.nightly?.candidatesSaved ?? data.nightly?.report?.candidatesSaved ?? 0 },
    { label: "Duplicati fusi", value: data.nightly?.duplicatesMerged ?? data.nightly?.report?.duplicatesMerged ?? 0 },
    { label: "Pronti da contattare", value: data.nightly?.readyToContact ?? data.nightly?.report?.readyToContact ?? 0 },
    { label: "Messaggi preparati", value: data.nightly?.draftsGenerated ?? data.nightly?.report?.draftMessages ?? 0 },
    { label: "Today Queue", value: data.nightly?.queueItems ?? data.nightly?.report?.dailyQueue?.total ?? data.todayQueue.total }
  ];

  return (
    <main>
      <PageTitle
        title="Dashboard"
        subtitle="Controllo operativo per campagne, lead, bozze, follow-up e risposte. Nessuna azione invia messaggi automaticamente."
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <Button onClick={createReport} disabled={busy}>
          Genera report mattutino
        </Button>
        <Button variant="secondary" onClick={runDeepNightly} disabled={busy || data.nightly?.status === "running"}>
          Lancia routine notturna
        </Button>
        <Button variant="secondary" onClick={() => load()} disabled={busy}>
          Aggiorna
        </Button>
      </div>

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <Panel className="mb-5">
        <div className="grid gap-4 lg:grid-cols-[1.3fr_0.7fr_auto]">
          <div>
            <div className="text-sm text-slate-400">Nightly automation</div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Badge tone={nightlyTone}>{nightlyLabel}</Badge>
              {data.nightly?.mode ? <Badge>{data.nightly.mode}</Badge> : null}
              <span className="text-sm text-slate-300">avvio {data.nightly?.startedAt ? new Date(data.nightly.startedAt).toLocaleString("it-IT") : "n/d"}</span>
              <span className="text-sm text-slate-300">fine {data.nightly?.finishedAt ? new Date(data.nightly.finishedAt).toLocaleString("it-IT") : "n/d"}</span>
            </div>
            {data.nightly?.status === "running" ? (
              <div className="mt-3 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm leading-6 text-mint">
                Scansione notturna in corso. Il sistema sta cercando, pulendo e preparando i lead. Non invia nulla automaticamente.
              </div>
            ) : null}
            <div className="mt-2 text-xs leading-5 text-slate-400">
              {data.nightly?.reportPath ? `Report: ${data.nightly.reportPath}` : "Nessun report nightly ancora disponibile."}
            </div>
            {data.nightly?.errorMessage ? <div className="mt-2 text-sm text-coral">{data.nightly.errorMessage}</div> : null}
          </div>
          <div>
            <div className="text-sm text-slate-400">Coda di oggi</div>
            <div className="mt-2 text-3xl font-semibold text-white">
              {data.todayQueue.completed}/{data.todayQueue.total}
              <span className="ml-2 text-base font-normal text-slate-400">completati</span>
            </div>
            <div className="mt-3">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>Avanzamento</span>
                <span className="font-medium text-slate-300">{queueProgress}%</span>
              </div>
              <div
                className="mt-1.5 h-2 overflow-hidden rounded-full bg-white/10"
                role="progressbar"
                aria-valuenow={queueProgress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Avanzamento coda di oggi"
              >
                <div
                  className="h-full rounded-full bg-mint transition-all duration-500"
                  style={{ width: `${queueProgress}%` }}
                />
              </div>
            </div>
            <div className="mt-2 text-xs text-slate-400">
              {data.todayQueue.total === 0
                ? "Nessun messaggio in coda per oggi."
                : data.todayQueue.pending === 0
                  ? "Tutti i messaggi di oggi sono stati gestiti."
                  : `${data.todayQueue.pending} messaggi ancora da inviare manualmente`}
            </div>
          </div>
          <div className="flex flex-col gap-2 self-center">
            {data.todayQueue.pending > 0 ? (
              <Link
                href="/queue/today?autostart=1"
                className="focus-ring rounded-md bg-mint px-4 py-3 text-center text-sm font-semibold text-ink transition hover:bg-mint/90"
              >
                Invia prossimo
              </Link>
            ) : null}
            <Link
              href="/queue/today"
              className={`focus-ring rounded-md px-4 py-3 text-center text-sm font-semibold transition ${
                data.todayQueue.pending > 0
                  ? "border border-white/15 text-slate-200 hover:bg-white/5"
                  : "bg-mint text-ink hover:bg-mint/90"
              }`}
            >
              {data.todayQueue.pending > 0 ? "Apri coda" : "Apri coda di oggi"}
            </Link>
          </div>
        </div>
        <div className="mt-4 grid gap-2 md:grid-cols-3 xl:grid-cols-7">
          {nightlyMetrics.map((metric) => (
            <div key={metric.label} className="rounded-md border border-white/10 bg-ink/60 p-3">
              <div className="text-xs uppercase tracking-[0.12em] text-slate-500">{metric.label}</div>
              <div className="mt-2 text-xl font-semibold text-white">{metric.value}</div>
            </div>
          ))}
        </div>
        {(data.nightly?.warnings?.length || data.todayQueue.warnings.length) ? (
          <div className="mt-4 rounded-md border border-amber-300/20 bg-amber-300/10 p-3 text-sm leading-6 text-amber-50">
            {[...(data.nightly?.warnings || []), ...data.todayQueue.warnings].slice(0, 4).map((warning) => (
              <div key={warning}>{warning}</div>
            ))}
          </div>
        ) : null}
      </Panel>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {metrics.map((metric) => (
          <Link key={metric.label} href={metric.href} className="rounded-lg border border-white/10 bg-white/[0.055] p-4 transition hover:bg-white/[0.08]">
            <div className="text-sm text-slate-400">{metric.label}</div>
            <div className="mt-3 text-3xl font-semibold text-white">{metric.value}</div>
          </Link>
        ))}
      </div>

      <Panel className="mt-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">A/B testing messaggi</h2>
          <Badge>3 varianti bilanciate</Badge>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] text-left text-sm">
            <thead className="text-xs uppercase tracking-[0.12em] text-slate-500">
              <tr>
                <th className="py-2">Variante</th>
                <th>Inviati</th>
                <th>Risposte</th>
                <th>Interessati</th>
                <th>Call fissate</th>
                <th>Clienti</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {data.variants.map((variant) => (
                <tr key={variant.id}>
                  <td className="py-3">
                    <div className="font-medium text-white">{variant.label}</div>
                    <div className="mt-1 max-w-xl text-xs leading-5 text-slate-400">{variant.description}</div>
                  </td>
                  <td className="py-3 text-white">{variant.sent_messages}</td>
                  <td className="py-3 text-white">{variant.replies}</td>
                  <td className="py-3 text-white">{variant.interested}</td>
                  <td className="py-3 text-white">{variant.call_booked}</td>
                  <td className="py-3 text-white">{variant.customers}</td>
                </tr>
              ))}
              {!data.variants.length ? (
                <tr>
                  <td className="py-6 text-slate-400" colSpan={6}>
                    Nessuna variante configurata.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel className="mt-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Campaign suggestions</h2>
          <Link className="text-sm text-mint hover:text-mint/80" href="/campaigns">
            Apri campagne
          </Link>
        </div>
        <div className="grid gap-3 lg:grid-cols-2">
          {data.campaignSuggestions.slice(0, 4).map((suggestion) => (
            <div key={`${suggestion.product}-${suggestion.sector}-${suggestion.city}`} className="rounded-md border border-white/10 bg-ink/40 p-3">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <Badge tone={suggestion.priority === "high" ? "good" : suggestion.priority === "medium" ? "warn" : "neutral"}>
                  {suggestion.priority}
                </Badge>
                <Badge>{suggestion.expected_channel}</Badge>
                <span className="text-sm text-slate-400">{suggestion.product}</span>
              </div>
              <div className="font-semibold text-white">
                {suggestion.sector} · area target: {suggestion.city}
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-300">{suggestion.reason}</p>
            </div>
          ))}
          {!data.campaignSuggestions.length ? <div className="text-sm text-slate-400">Nessun nuovo suggerimento campagna.</div> : null}
        </div>
      </Panel>

      <div className="mt-5 grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <Panel>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-white">Lead consigliati</h2>
            <Link className="text-sm text-mint hover:text-mint/80" href="/leads">
              Apri leads
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="text-xs uppercase tracking-[0.12em] text-slate-500">
                <tr>
                  <th className="py-2">Azienda</th>
                  <th>Score</th>
                  <th>Canale</th>
                  <th>Status</th>
                  <th>Area</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10">
                {data.leads.slice(0, 10).map((lead) => (
                  <tr key={lead.id} className="align-top">
                    <td className="py-1.5 font-medium text-white">{lead.company_name}</td>
                    <td className="py-1.5">{lead.score}</td>
                    <td className="py-1.5">{lead.best_channel || "n/d"}</td>
                    <td className="py-1.5">
                      <Badge tone={statusTone(lead.status)}>{lead.status}</Badge>
                    </td>
                    <td className="py-1.5 text-slate-300">{lead.city || "n/d"}</td>
                  </tr>
                ))}
                {!data.leads.length ? (
                  <tr>
                    <td className="py-6 text-slate-400" colSpan={5}>
                      Nessun lead ancora.
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Code operative</h2>
          <div className="space-y-1 text-sm">
            {data.followups.slice(0, 6).map((followup) => (
              <div key={followup.id} className="flex items-center justify-between gap-2 border-b border-white/10 py-1.5">
                <div className="min-w-0">
                  <div className="truncate font-medium text-white">{followup.company_name}</div>
                  <div className="text-xs text-slate-400">{followup.channel}</div>
                </div>
                <Badge tone="warn">follow-up</Badge>
              </div>
            ))}
            {data.replies.slice(0, 6).map((reply) => (
              <div key={reply.id} className="flex items-center justify-between gap-2 border-b border-white/10 py-1.5">
                <div className="min-w-0">
                  <div className="truncate font-medium text-white">{reply.company_name}</div>
                  <div className="text-xs text-slate-400">{reply.category}</div>
                </div>
                <Badge tone={reply.priority === "high" ? "good" : "neutral"}>{reply.priority}</Badge>
              </div>
            ))}
            {!data.followups.length && !data.replies.length ? <div className="text-slate-400">Nessuna coda aperta.</div> : null}
          </div>
        </Panel>
      </div>
    </main>
  );
}
