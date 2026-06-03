"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  Badge,
  Button,
  Campaign,
  Field,
  formatItalianPhoneForDisplay,
  formatDate,
  inputClass,
  leadMessage,
  Lead,
  logOutreachAction,
  Message,
  openOutreach,
  PageTitle,
  Panel,
  ScoreBreakdownView,
  statusTone,
  compactDraftClass
} from "../ui";
import { ReplyRegistration } from "../reply-registration";

type LeadTimelineEvent = {
  id: string;
  lead_id: number;
  type: string;
  title: string;
  detail: string | null;
  created_at: string;
  source: "event" | "derived";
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

function formatDedupeSummary(result: DedupeSummary) {
  return [
    `Lead analizzati: ${result.scannedLeads}`,
    `Gruppi duplicati trovati: ${result.duplicateGroupsFound}`,
    `Lead fusi: ${result.mergedLeads}`,
    `Duplicati marcati: ${result.duplicatesMarked}`,
    `Contatti recuperati tramite merge: ${result.contactsRecovered}`,
    `Messaggi duplicati rimossi: ${result.removedMessages}`
  ].join("\n");
}

function formatConvertInstagramSummary(result: ConvertInstagramSummary) {
  return [
    "Conversione IG → email completata.",
    `Lead Instagram analizzati: ${result.scanned}`,
    `Email trovate: ${result.emailFound}`,
    `WhatsApp trovati: ${result.whatsappFound}`,
    `Duplicati fusi: ${result.merged} (dedupe globale: ${result.dedupe.mergedLeads})`,
    `Bozze generate/aggiornate: ${result.draftsGenerated}`,
    result.stillInstagram ? `Ancora solo Instagram (da rivedere): ${result.stillInstagram}` : null,
    result.skipped ? `Saltati: ${result.skipped}` : null
  ]
    .filter(Boolean)
    .join("\n");
}

export default function LeadsPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [filters, setFilters] = useState({ status: "all", channel: "all", campaignId: "all", minScore: "", contactState: "all", showDuplicates: "false" });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [timelineOpen, setTimelineOpen] = useState<Record<number, boolean>>({});
  const [timelines, setTimelines] = useState<Record<number, LeadTimelineEvent[]>>({});
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>({});

  const query = useMemo(() => {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value) params.set(key, value);
    });
    return params.toString();
  }, [filters]);

  const load = useCallback(async () => {
    const [leadData, campaignData] = await Promise.all([
      api<{ leads: Lead[]; messages: Message[] }>(`/api/leads?${query}`),
      api<{ campaigns: Campaign[] }>("/api/campaigns")
    ]);
    setLeads(leadData.leads);
    setMessages(leadData.messages);
    setCampaigns(campaignData.campaigns);
  }, [query]);

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, [load]);

  async function updateLead(id: number, status: string) {
    setBusy(`${status}-${id}`);
    setNotice("");
    try {
      await api("/api/leads", { method: "PATCH", body: JSON.stringify({ id, status }) });
      await load();
      if (timelineOpen[id]) await loadTimeline(id, true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore aggiornamento");
    } finally {
      setBusy(null);
    }
  }

  async function openLead(lead: Lead, channel: string) {
    const message = leadMessage(messages, lead.id, channel);
    if (!message) return setNotice("Nessuna bozza per questo canale.");
    setBusy(`open-${lead.id}-${channel}`);
    try {
      await openOutreach(lead.id, message.id, channel);
      await load();
      if (timelineOpen[lead.id]) await loadTimeline(lead.id, true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore apertura");
    } finally {
      setBusy(null);
    }
  }

  async function copyLead(lead: Lead) {
    const message = leadMessage(messages, lead.id, lead.best_channel);
    if (!message) return setNotice("Nessuna bozza da copiare.");
    await navigator.clipboard.writeText(message.body);
    await logOutreachAction({
      leadId: lead.id,
      messageId: message.id,
      channel: message.channel,
      status: "copied",
      messageText: message.body,
      note: "Messaggio copiato dalla pagina Leads."
    }).catch(() => undefined);
    setNotice("Messaggio copiato.");
  }

  async function generateDraft(lead: Lead) {
    setBusy(`generate-${lead.id}`);
    setNotice("");
    try {
      const result = await api<{ leads: number; messages: number }>("/api/generate", {
        method: "POST",
        body: JSON.stringify({ leadId: lead.id })
      });
      setNotice(result.messages > 0 ? `Bozze generate: ${result.messages}` : "Generate drafts required: manca un canale diretto valido.");
      await load();
      if (timelineOpen[lead.id]) await loadTimeline(lead.id, true);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore generazione bozza");
    } finally {
      setBusy(null);
    }
  }

  async function runDedupe() {
    setBusy("dedupe");
    setNotice("");
    try {
      const result = await api<DedupeSummary>("/api/dedupe", { method: "POST", body: JSON.stringify({}) });
      setNotice(formatDedupeSummary(result));
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore deduplica");
    } finally {
      setBusy(null);
    }
  }

  async function convertInstagramToEmail() {
    setBusy("convert-instagram");
    setNotice("Conversione in corso: dedupe, ricerca email sui siti e rigenerazione bozze…");
    try {
      const campaignId = filters.campaignId !== "all" ? Number(filters.campaignId) : undefined;
      const result = await api<ConvertInstagramSummary>("/api/generate", {
        method: "POST",
        body: JSON.stringify({ action: "convert_instagram", campaignId, limit: 200 })
      });
      setNotice(formatConvertInstagramSummary(result));
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore conversione IG → email");
    } finally {
      setBusy(null);
    }
  }

  async function prepareMaximumSending() {
    setBusy("prepare-sending");
    setNotice("Preparazione invio massimo in corso…");
    try {
      const campaignId = filters.campaignId !== "all" ? Number(filters.campaignId) : undefined;
      const result = await api<{
        readyToContact: number;
        queuePending: number;
        queueTotal: number;
        draftsGenerated: number;
        instagram: ConvertInstagramSummary;
        warnings: string[];
      }>("/api/prepare-sending", {
        method: "POST",
        body: JSON.stringify({ campaignId })
      });
      setNotice(
        [
          "Preparazione invio completata.",
          `Pronti da contattare: ${result.readyToContact}`,
          `Coda Invia oggi: ${result.queuePending}/${result.queueTotal}`,
          `Bozze generate/aggiornate: ${result.draftsGenerated}`,
          `Email da IG: ${result.instagram.emailFound}`,
          result.warnings.length ? `Note: ${result.warnings.slice(0, 3).join(" | ")}` : null
        ]
          .filter(Boolean)
          .join("\n")
      );
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore preparazione invio");
    } finally {
      setBusy(null);
    }
  }

  async function loadTimeline(leadId: number, silent = false) {
    if (!silent) setBusy(`timeline-${leadId}`);
    try {
      const data = await api<{ timeline: LeadTimelineEvent[] }>(`/api/leads/${leadId}/timeline`);
      setTimelines((current) => ({ ...current, [leadId]: data.timeline }));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore caricamento timeline");
    } finally {
      if (!silent) setBusy(null);
    }
  }

  async function toggleTimeline(leadId: number) {
    const nextOpen = !timelineOpen[leadId];
    setTimelineOpen((current) => ({ ...current, [leadId]: nextOpen }));
    if (nextOpen && !timelines[leadId]) await loadTimeline(leadId);
  }

  async function saveNote(leadId: number) {
    const note = (noteDrafts[leadId] || "").trim();
    if (!note) return;
    setBusy(`note-${leadId}`);
    setNotice("");
    try {
      const data = await api<{ timeline: LeadTimelineEvent[] }>(`/api/leads/${leadId}/timeline`, {
        method: "POST",
        body: JSON.stringify({ note })
      });
      setTimelines((current) => ({ ...current, [leadId]: data.timeline }));
      setNoteDrafts((current) => ({ ...current, [leadId]: "" }));
      setNotice("Nota salvata nella timeline.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore salvataggio nota");
    } finally {
      setBusy(null);
    }
  }

  function ContactFlag({ label, available }: { label: string; available: boolean }) {
    return (
      <span className={`rounded border px-1.5 py-0.5 text-[11px] ${available ? "border-mint/30 bg-mint/10 text-mint" : "border-white/10 bg-white/5 text-slate-500"}`}>
        {label}: {available ? "sì" : "no"}
      </span>
    );
  }

  function timelineTone(type: string): "neutral" | "good" | "warn" | "bad" {
    if (["sent", "reply", "followup_sent", "call_prep", "call_prep_generated", "proposal", "proposal_generated"].includes(type)) return "good";
    if (["score_changed", "status_changed", "followup_created", "message_generated"].includes(type)) return "warn";
    if (["note", "discovery", "opened", "score_current"].includes(type)) return "neutral";
    return "neutral";
  }

  return (
    <main>
      <PageTitle title="Leads" subtitle="Filtra, approva, rifiuta, apri i canali o segna gli stati dopo l'invio manuale." />

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <Panel>
        <div className="grid gap-3 md:grid-cols-6">
          <Field label="Status">
            <select className={inputClass} value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })}>
              <option value="all">all</option>
              {[
                "discovered",
                "qualified",
                "ready_to_contact",
                "contacted",
                "replied",
                "interested",
                "follow_up",
                "not_interested",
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
                "opened",
                "opened_not_sent",
                "sent",
                "replied",
                "skipped",
                "rejected",
                "call_booked",
                "customer",
                "no_response"
              ].map((status) => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Channel">
            <select className={inputClass} value={filters.channel} onChange={(event) => setFilters({ ...filters, channel: event.target.value })}>
              <option value="all">all</option>
              <option value="whatsapp">whatsapp</option>
              <option value="email">email</option>
              <option value="instagram">instagram</option>
              <option value="copy_only">copy_only</option>
            </select>
          </Field>
          <Field label="Campaign">
            <select className={inputClass} value={filters.campaignId} onChange={(event) => setFilters({ ...filters, campaignId: event.target.value })}>
              <option value="all">all</option>
              {campaigns.map((campaign) => (
                <option key={campaign.id} value={campaign.id}>
                  {campaign.product} · area target: {campaign.city}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Min score">
            <input className={inputClass} value={filters.minScore} onChange={(event) => setFilters({ ...filters, minScore: event.target.value })} />
          </Field>
          <Field label="Contact">
            <select className={inputClass} value={filters.contactState} onChange={(event) => setFilters({ ...filters, contactState: event.target.value })}>
              <option value="all">all</option>
              <option value="not_contacted">not contacted</option>
              <option value="contacted">contacted</option>
            </select>
          </Field>
          <Field label="Duplicates">
            <select className={inputClass} value={filters.showDuplicates} onChange={(event) => setFilters({ ...filters, showDuplicates: event.target.value })}>
              <option value="false">hide duplicate/merged</option>
              <option value="true">show duplicate/merged</option>
            </select>
          </Field>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" disabled={busy !== null} onClick={runDedupe}>
            Pulisci doppioni
          </Button>
          <Button type="button" disabled={busy !== null} onClick={convertInstagramToEmail}>
            IG → Email (tutti)
          </Button>
          <Button type="button" variant="secondary" disabled={busy !== null} onClick={prepareMaximumSending}>
            Prepara invio massimo
          </Button>
        </div>
        <p className="mt-2 text-xs text-slate-400">
          IG → Email: cerca email sui siti. Prepara invio massimo: dedupe, conversione IG, bozze e coda Invia oggi. Il nightly automatico fa discovery rotativa + stesso backlog.
        </p>
      </Panel>

      <div className="mt-4 space-y-2">
        {leads.map((lead) => {
          const message = leadMessage(messages, lead.id, lead.best_channel);
          const whatsappMessage = leadMessage(messages, lead.id, "whatsapp");
          const emailMessage = leadMessage(messages, lead.id, "email");
          const instagramMessage = leadMessage(messages, lead.id, "instagram");
          const hasWebsite = Boolean(lead.website);
          const hasWhatsapp = Boolean(lead.whatsapp);
          const hasEmail = Boolean(lead.email);
          const hasInstagram = Boolean(lead.instagram);
          const hasSendableChannel = hasWhatsapp || hasEmail || hasInstagram;
          const channelLabel = lead.best_channel || (hasSendableChannel ? "bozza richiesta" : "nessun canale inviabile");
          const instagramSourceOnly = hasInstagram && lead.best_channel !== "instagram";
          return (
            <Panel key={lead.id} className="!p-3">
              <div className="grid gap-3 xl:grid-cols-[0.9fr_1.1fr]">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-base font-semibold text-white">{lead.company_name}</h2>
                    <Badge tone={statusTone(lead.status)}>{lead.status}</Badge>
                    <Badge tone={lead.score >= 7 ? "good" : lead.score >= 5 ? "warn" : "bad"}>score {lead.score}</Badge>
                    <Badge>{channelLabel}</Badge>
                  </div>
                  <div className="mt-1 text-sm leading-5 text-slate-300">
                    {lead.sector || "settore n/d"} · {lead.city || "area n/d"}
                  </div>
                  {lead.score_reason ? <div className="mt-1 line-clamp-2 text-xs leading-4 text-slate-400">{lead.score_reason}</div> : null}
                  <ScoreBreakdownView value={lead.score_breakdown} />
                  <div className="mt-2 flex flex-wrap gap-1">
                    <ContactFlag label="Web" available={hasWebsite} />
                    <ContactFlag label="WA" available={hasWhatsapp} />
                    <ContactFlag label="Email" available={hasEmail} />
                    <ContactFlag label="IG" available={hasInstagram} />
                    {instagramSourceOnly ? <Badge>IG fonte</Badge> : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-slate-300">
                    {lead.email ? <span>{lead.email}</span> : null}
                    {lead.whatsapp ? <span>WhatsApp {formatItalianPhoneForDisplay(lead.whatsapp)}</span> : null}
                    {lead.instagram ? <span>{lead.instagram}</span> : null}
                    {lead.website ? (
                      <a className="text-mint hover:text-mint/80" href={lead.website} target="_blank" rel="noreferrer">
                        website
                      </a>
                    ) : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Button variant="secondary" disabled={busy !== null} onClick={() => updateLead(lead.id, "qualified")}>
                      Qualifica
                    </Button>
                    <Button variant="secondary" disabled={busy !== null || !message} onClick={() => updateLead(lead.id, "ready_to_contact")}>
                      Ready
                    </Button>
                    <Button variant="ghost" disabled={busy !== null} onClick={() => updateLead(lead.id, "skipped")}>
                      Salta
                    </Button>
                    <Button variant="danger" disabled={busy !== null} onClick={() => updateLead(lead.id, "do_not_contact")}>
                      DNC
                    </Button>
                    <Button variant="secondary" disabled={busy !== null || !message} onClick={() => copyLead(lead)}>
                      Copia
                    </Button>
                    {!message ? (
                      <Button variant="secondary" disabled={busy !== null || !hasSendableChannel} onClick={() => generateDraft(lead)}>
                        Genera bozza
                      </Button>
                    ) : null}
                    <Button disabled={busy !== null || !hasWhatsapp || !whatsappMessage} onClick={() => openLead(lead, "whatsapp")}>
                      WA
                    </Button>
                    <Button disabled={busy !== null || !hasEmail || !emailMessage} onClick={() => openLead(lead, "email")}>
                      Email
                    </Button>
                    <Button variant="secondary" disabled={busy !== null || !hasInstagram || !instagramMessage} onClick={() => openLead(lead, "instagram")}>
                      IG
                    </Button>
                    <Button variant="secondary" disabled={busy !== null} onClick={() => updateLead(lead.id, "sent")}>
                      Contattato
                    </Button>
                    <ReplyRegistration
                      leadId={lead.id}
                      defaultChannel={lead.best_channel}
                      disabled={busy !== null}
                      onSaved={async () => {
                        await load();
                        if (timelineOpen[lead.id]) await loadTimeline(lead.id, true);
                      }}
                    />
                    <Button variant="secondary" disabled={busy !== null} onClick={() => updateLead(lead.id, "interested")}>
                      Interessato
                    </Button>
                    <Button variant="ghost" disabled={busy !== null} onClick={() => toggleTimeline(lead.id)}>
                      {timelineOpen[lead.id] ? "− timeline" : "+ timeline"}
                    </Button>
                  </div>
                </div>
                <textarea
                  className={compactDraftClass}
                  readOnly
                  value={message?.body || (hasSendableChannel ? "Generate drafts required" : "Nessun canale diretto valido per generare una bozza.")}
                />
                {timelineOpen[lead.id] ? (
                  <div className="xl:col-span-2 rounded-md border border-white/10 bg-ink/55 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-semibold text-white">Timeline lead</div>
                      <Button variant="ghost" disabled={busy !== null} onClick={() => loadTimeline(lead.id)}>
                        Aggiorna
                      </Button>
                    </div>
                    <div className="space-y-1.5">
                      {(timelines[lead.id] || []).map((item) => (
                        <div key={item.id} className="rounded border border-white/10 bg-white/[0.04] p-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone={timelineTone(item.type)}>{item.type}</Badge>
                            <span className="text-sm font-semibold text-white">{item.title}</span>
                            <span className="text-xs text-slate-500">{formatDate(item.created_at)}</span>
                            {item.source === "event" ? <span className="text-xs text-mint">log</span> : null}
                          </div>
                          {item.detail ? <div className="mt-1 line-clamp-2 text-xs leading-4 text-slate-300">{item.detail}</div> : null}
                        </div>
                      ))}
                      {!timelines[lead.id]?.length ? <div className="text-sm text-slate-400">Timeline non ancora caricata.</div> : null}
                    </div>
                    <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto]">
                      <textarea
                        className={`${inputClass} min-h-16 resize-y leading-5`}
                        placeholder="Nota manuale"
                        value={noteDrafts[lead.id] || ""}
                        onChange={(event) => setNoteDrafts({ ...noteDrafts, [lead.id]: event.target.value })}
                      />
                      <Button disabled={busy !== null || !(noteDrafts[lead.id] || "").trim()} onClick={() => saveNote(lead.id)}>
                        Salva nota
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            </Panel>
          );
        })}
        {!leads.length ? <Panel className="text-sm text-slate-400">Nessun lead con questi filtri.</Panel> : null}
      </div>
    </main>
  );
}
