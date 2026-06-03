"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  Badge,
  Button,
  formatItalianPhoneForDisplay,
  inputClass,
  logOutreachAction,
  Message,
  openOutreach,
  PageTitle,
  Panel,
  ScoreBreakdownView,
  statusTone,
  compactDraftClass
} from "../ui";
import { variantLabel } from "@/lib/message-variant-shared";
import { ReplyRegistration } from "../reply-registration";

type StatusFilter = "to_send" | "sent" | "opened" | "review" | "all";
type ChannelFilter = "all" | "whatsapp" | "email" | "instagram";

const channelGroups = [
  { key: "whatsapp", title: "WhatsApp", subtitle: "Messaggi pronti da aprire in WhatsApp" },
  { key: "email", title: "Email", subtitle: "Email pronte da aprire nel client di posta" },
  { key: "instagram", title: "Instagram", subtitle: "Messaggi pronti da aprire su Instagram" },
  { key: "linkedin", title: "LinkedIn", subtitle: "Messaggi pronti da usare su LinkedIn" },
  { key: "other", title: "Copy only / Altro", subtitle: "Bozze da copiare o gestire manualmente" }
] as const;

const readyStatuses = new Set(["ready_to_send", "ready_to_contact", "ready", "draft_ready", "qualified", "approved", "draft"]);
const reviewStatuses = new Set(["needs_review", "missing_contact"]);
const openedStatuses = new Set(["opened", "opened_not_sent", "copied"]);
const advancedLeadStatuses = new Set(["contacted", "sent", "replied", "interested", "follow_up", "call_booked", "customer", "no_response"]);
const rejectedStatuses = new Set(["skipped", "rejected", "not_interested", "do_not_contact", "invalid", "duplicate", "auto_rejected"]);
const sentButtonClass =
  "border border-mint !bg-mint !text-black hover:!bg-mint disabled:!border-mint disabled:!bg-mint disabled:!text-black disabled:!opacity-100";

function channelKey(channel: string | null | undefined) {
  if (channel === "whatsapp" || channel === "email" || channel === "instagram" || channel === "linkedin") return channel;
  return "other";
}

function statusRank(message: Message) {
  if (isPendingToSend(message)) return 1;
  if ([message.lead_status, message.status].some((status) => Boolean(status && reviewStatuses.has(status)))) return 2;
  if (isMessageOpened(message)) return 3;
  if (isMessageSent(message)) return 4;
  if ([message.lead_status, message.status].some((status) => Boolean(status && rejectedStatuses.has(status)))) return 5;
  return 6;
}

function contactForMessage(message: Message) {
  if (message.channel === "whatsapp" && message.whatsapp) return `WhatsApp ${formatItalianPhoneForDisplay(message.whatsapp)}`;
  if (message.channel === "email" && message.email) return message.email;
  if (message.channel === "instagram" && message.instagram) return message.instagram;
  return message.whatsapp
    ? `WhatsApp ${formatItalianPhoneForDisplay(message.whatsapp)}`
    : message.email || message.instagram || message.website || "contatto n/d";
}

function hasAnyStatus(message: Message, statuses: Set<string>) {
  return [message.lead_status, message.status].some((status) => Boolean(status && statuses.has(status)));
}

function isMessageSent(message: Message) {
  if (message.status === "sent" || message.status === "contacted") return true;
  if (message.lead_status && advancedLeadStatuses.has(message.lead_status)) return true;
  if (message.outreach_status === "sent") return true;
  return false;
}

function isMessageOpened(message: Message) {
  return !isMessageSent(message) && hasAnyStatus(message, openedStatuses);
}

function isPendingToSend(message: Message) {
  if (isMessageSent(message)) return false;
  if (hasAnyStatus(message, rejectedStatuses)) return false;
  if (isMessageOpened(message)) return false;
  return [message.lead_status, message.status].some((status) => Boolean(status && readyStatuses.has(status)));
}

function matchesStatusFilter(message: Message, filter: StatusFilter) {
  if (filter === "all") return true;
  if (filter === "to_send") return isPendingToSend(message);
  if (filter === "sent") return isMessageSent(message);
  if (filter === "opened") return isMessageOpened(message);
  if (filter === "review") return [message.lead_status, message.status].some((status) => Boolean(status && reviewStatuses.has(status)));
  return true;
}

function matchesChannelFilter(message: Message, channel: ChannelFilter) {
  if (channel === "all") return true;
  return message.channel === channel;
}

function messageStatusLabel(message: Message) {
  if (isMessageSent(message)) return "Inviato";
  if (isMessageOpened(message)) return message.status === "copied" ? "Copiato" : "Aperto";
  if (hasAnyStatus(message, rejectedStatuses)) return "Chiuso";
  return null;
}

export default function MessagesPage() {
  const [messages, setMessages] = useState<Message[]>([]);
  const [drafts, setDrafts] = useState<Record<number, { subject: string; body: string; followup_body: string }>>({});
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("to_send");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("all");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await api<{ messages: Message[] }>("/api/messages");
    setMessages(data.messages);
    setDrafts(
      Object.fromEntries(
        data.messages.map((message) => [
          message.id,
          {
            subject: message.subject || "",
            body: message.body,
            followup_body: message.followup_body || ""
          }
        ])
      )
    );
  }, []);

  useEffect(() => {
    load().catch((error) => setNotice(error instanceof Error ? error.message : "Errore caricamento messaggi"));
  }, [load]);

  const filteredMessages = useMemo(
    () => messages.filter((message) => matchesStatusFilter(message, statusFilter) && matchesChannelFilter(message, channelFilter)),
    [messages, statusFilter, channelFilter]
  );
  const groupedMessages = useMemo(() => {
    return Object.fromEntries(
      channelGroups.map((group) => [
        group.key,
        filteredMessages
          .filter((message) => channelKey(message.channel) === group.key)
          .sort((a, b) => statusRank(a) - statusRank(b) || (b.score || 0) - (a.score || 0) || b.id - a.id)
      ])
    ) as Record<(typeof channelGroups)[number]["key"], Message[]>;
  }, [filteredMessages]);

  const summary = useMemo(
    () => ({
      toSend: messages.filter((message) => isPendingToSend(message)).length,
      sent: messages.filter((message) => isMessageSent(message)).length,
      opened: messages.filter((message) => isMessageOpened(message)).length,
      review: messages.filter((message) => matchesStatusFilter(message, "review")).length,
      whatsappPending: messages.filter((message) => message.channel === "whatsapp" && isPendingToSend(message)).length,
      emailPending: messages.filter((message) => message.channel === "email" && isPendingToSend(message)).length,
      instagramPending: messages.filter((message) => message.channel === "instagram" && isPendingToSend(message)).length
    }),
    [messages]
  );

  async function save(message: Message) {
    setBusy(`save-${message.id}`);
    setNotice("");
    try {
      await api("/api/messages", {
        method: "PATCH",
        body: JSON.stringify({
          id: message.id,
          subject: drafts[message.id]?.subject || null,
          body: drafts[message.id]?.body,
          followup_body: drafts[message.id]?.followup_body || null
        })
      });
      setNotice("Bozza salvata.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore salvataggio");
    } finally {
      setBusy(null);
    }
  }

  async function regenerate(message: Message) {
    setBusy(`regen-${message.id}`);
    setNotice("");
    try {
      await api("/api/messages", {
        method: "POST",
        body: JSON.stringify({ action: "regenerate", leadId: message.lead_id })
      });
      setNotice("Bozze rigenerate.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore rigenerazione");
    } finally {
      setBusy(null);
    }
  }

  async function copy(message: Message) {
    const body = drafts[message.id]?.body || message.body;
    await navigator.clipboard.writeText(body);
    await logOutreachAction({
      leadId: message.lead_id,
      messageId: message.id,
      channel: message.channel,
      status: "copied",
      messageText: body,
      note: "Messaggio copiato dalla pagina Messages."
    }).catch(() => undefined);
    setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, status: "copied" } : item)));
    setNotice("Messaggio copiato.");
    await load();
  }

  async function open(message: Message) {
    setBusy(`open-${message.id}`);
    setNotice("");
    try {
      await openOutreach(message.lead_id, message.id, message.channel);
      setMessages((current) => current.map((item) => (item.id === message.id ? { ...item, lead_status: "opened" } : item)));
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore apertura");
    } finally {
      setBusy(null);
    }
  }

  async function updateLead(message: Message, status: "sent" | "rejected") {
    setBusy(`${status}-${message.id}`);
    setNotice("");
    const previousMessages = messages;
    const nextMessageStatus = status === "sent" ? "sent" : "rejected";
    const nextLeadStatus = status === "sent" ? "contacted" : "rejected";
    setMessages((current) =>
      current.map((item) =>
        item.lead_id === message.lead_id
          ? {
              ...item,
              status: item.id === message.id ? nextMessageStatus : item.status,
              lead_status: nextLeadStatus
            }
          : item
      )
    );
    try {
      if (status === "sent") {
        const result = await api<{ message?: Message; leadStatus?: string }>("/api/messages", {
          method: "POST",
          body: JSON.stringify({ action: "mark_sent", messageId: message.id })
        });
        setMessages((current) =>
          current.map((item) =>
            item.id === message.id
              ? {
                  ...item,
                  status: result.message?.status || "sent",
                  lead_status: result.leadStatus || result.message?.lead_status || "contacted",
                  outreach_status: result.message?.outreach_status || "sent"
                }
              : item.lead_id === message.lead_id
                ? { ...item, lead_status: result.leadStatus || "contacted" }
                : item
          )
        );
      } else {
        await api("/api/leads", { method: "PATCH", body: JSON.stringify({ id: message.lead_id, status }) });
      }
      setNotice(status === "sent" ? "Messaggio segnato come inviato. Lo trovi in Inviati." : "Lead rifiutato.");
      if (status === "sent") {
        setStatusFilter("sent");
        window.setTimeout(() => {
          load().catch((error) => setNotice(error instanceof Error ? error.message : "Errore ricaricamento messaggi"));
        }, 400);
      } else {
        await load();
      }
    } catch (error) {
      setMessages(previousMessages);
      setNotice(error instanceof Error ? error.message : "Errore aggiornamento lead");
    } finally {
      setBusy(null);
    }
  }

  async function cleanDuplicates() {
    setBusy("clean-duplicates");
    setNotice("");
    try {
      const result = await api<{ scannedLeads: number; duplicateGroupsFound?: number; mergedLeads: number; duplicatesMarked?: number; contactsRecovered?: number; removedMessages: number }>("/api/dedupe", {
        method: "POST",
        body: JSON.stringify({})
      });
      setNotice(
        `Pulizia completata: ${result.scannedLeads} lead analizzati, ${result.duplicateGroupsFound || 0} gruppi duplicati, ${result.mergedLeads} lead fusi, ${
          result.contactsRecovered || 0
        } contatti recuperati, ${result.removedMessages} messaggi duplicati rimossi.`
      );
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore pulizia duplicati");
    } finally {
      setBusy(null);
    }
  }

  async function convertInstagramToEmail() {
    setBusy("convert-instagram");
    setNotice("Conversione in corso: dedupe, ricerca email sui siti e rigenerazione bozze…");
    try {
      const result = await api<{
        scanned: number;
        emailFound: number;
        whatsappFound: number;
        merged: number;
        draftsGenerated: number;
        stillInstagram: number;
        skipped: number;
        dedupe: { mergedLeads: number };
      }>("/api/generate", {
        method: "POST",
        body: JSON.stringify({ action: "convert_instagram", limit: 200 })
      });
      setNotice(
        [
          "Conversione IG → email completata.",
          `Lead Instagram analizzati: ${result.scanned}`,
          `Email trovate: ${result.emailFound}`,
          `Bozze generate/aggiornate: ${result.draftsGenerated}`,
          `Duplicati fusi: ${result.merged}`,
          result.stillInstagram ? `Ancora solo Instagram: ${result.stillInstagram}` : null
        ]
          .filter(Boolean)
          .join("\n")
      );
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore conversione IG → email");
    } finally {
      setBusy(null);
    }
  }

  function statusFilterButton(value: StatusFilter, label: string) {
    return (
      <Button key={value} type="button" variant={statusFilter === value ? "primary" : "secondary"} disabled={busy !== null} onClick={() => setStatusFilter(value)}>
        {label}
      </Button>
    );
  }

  function channelFilterButton(value: ChannelFilter, label: string) {
    return (
      <Button key={value} type="button" variant={channelFilter === value ? "primary" : "secondary"} disabled={busy !== null} onClick={() => setChannelFilter(value)}>
        {label}
      </Button>
    );
  }

  function summaryCard(label: string, value: number, onClick?: () => void) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={`rounded-md border border-white/10 bg-white/[0.04] p-3 text-left transition ${onClick ? "hover:border-mint/30 hover:bg-white/[0.07]" : ""}`}
      >
        <div className="text-xs uppercase tracking-[0.12em] text-slate-500">{label}</div>
        <div className="mt-2 text-2xl font-semibold text-white">{value}</div>
      </button>
    );
  }

  function ContactFlag({ label, available }: { label: string; available: boolean }) {
    return (
      <span className={`rounded border px-1.5 py-0.5 text-[11px] ${available ? "border-mint/30 bg-mint/10 text-mint" : "border-white/10 bg-white/5 text-slate-500"}`}>
        {label}: {available ? "si" : "no"}
      </span>
    );
  }

  return (
    <main>
      <PageTitle
        title="Messages"
        subtitle="Modifica e rivedi le bozze. Per inviare usa Invia oggi: apre WhatsApp/Mail sull'app Mac con conferma guidata."
      />

      <Panel className="mb-4 !p-3 border-mint/25 bg-mint/[0.06]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm text-slate-200">
            <span className="font-semibold text-white">Invio messaggi:</span> usa la pagina{" "}
            <a href="/queue/today" className="text-mint hover:text-mint/80">
              Invia oggi
            </a>{" "}
            — un contatto alla volta, con conferma dopo l&apos;apertura di WhatsApp o Mail.
          </div>
          <a href="/queue/today" className="rounded-md bg-mint px-3 py-2 text-sm font-semibold text-black hover:bg-mint/90">
            Vai a Invia oggi
          </a>
        </div>
      </Panel>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {summaryCard("Da inviare", summary.toSend, () => setStatusFilter("to_send"))}
        {summaryCard("Inviati", summary.sent, () => setStatusFilter("sent"))}
        {summaryCard("Aperti", summary.opened, () => setStatusFilter("opened"))}
        {summaryCard("Da rivedere", summary.review, () => setStatusFilter("review"))}
        {summaryCard("WA da inviare", summary.whatsappPending, () => {
          setStatusFilter("to_send");
          setChannelFilter("whatsapp");
        })}
      </div>

      <div className="mb-2 flex flex-wrap gap-2">
        {statusFilterButton("to_send", "Da inviare")}
        {statusFilterButton("sent", "Inviati")}
        {statusFilterButton("opened", "Aperti")}
        {statusFilterButton("review", "Da rivedere")}
        {statusFilterButton("all", "Tutti")}
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {channelFilterButton("all", "Tutti i canali")}
        {channelFilterButton("whatsapp", "WhatsApp")}
        {channelFilterButton("email", "Email")}
        {channelFilterButton("instagram", "Instagram")}
        <Button type="button" disabled={busy !== null} onClick={convertInstagramToEmail}>
          IG → Email (tutti)
        </Button>
        <Button type="button" variant="secondary" disabled={busy !== null} onClick={cleanDuplicates}>
          Clean duplicates
        </Button>
      </div>

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <div className="space-y-5">
        {channelGroups.map((group) => {
          const groupMessages = groupedMessages[group.key];
          if (!groupMessages.length) return null;

          return (
            <section key={group.key}>
              <div className="mb-2 flex flex-wrap items-end justify-between gap-2 border-b border-white/10 pb-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-white">{group.title}</h2>
                    <Badge>{groupMessages.length}</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {statusFilter === "sent"
                      ? "Messaggi già segnati come inviati o contattati."
                      : statusFilter === "opened"
                        ? "Canale aperto o messaggio copiato, invio non ancora confermato."
                        : group.subtitle}
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {groupMessages.map((message) => {
                  const hasWebsite = Boolean(message.website);
                  const hasWhatsapp = Boolean(message.whatsapp);
                  const hasEmail = Boolean(message.email);
                  const hasInstagram = Boolean(message.instagram);
                  const instagramSourceOnly = hasInstagram && message.channel !== "instagram";
                  const sent = isMessageSent(message);
                  const openedOrCopied = hasAnyStatus(message, openedStatuses);
                  const rejected = hasAnyStatus(message, rejectedStatuses);
                  const statusLabel = messageStatusLabel(message);

                  return (
                    <Panel
                      key={message.id}
                      className={`!p-3 ${
                        sent
                          ? "border-mint/30 bg-mint/[0.06]"
                          : openedOrCopied
                            ? "border-amber-300/25 bg-amber-300/[0.04]"
                            : rejected
                              ? "border-coral/20 bg-coral/[0.04]"
                              : ""
                      }`}
                    >
                      <div className="grid gap-3 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
                        <div className="min-w-0 space-y-2">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            <h3 className="text-base font-semibold text-white">{message.company_name}</h3>
                            {statusLabel ? <Badge tone={sent ? "good" : openedOrCopied ? "warn" : "bad"}>{statusLabel}</Badge> : null}
                            <Badge>{message.channel}</Badge>
                            <Badge tone={statusTone(message.status)}>{message.status}</Badge>
                            {message.lead_status ? <Badge tone={statusTone(message.lead_status)}>{message.lead_status}</Badge> : null}
                            {typeof message.score === "number" ? (
                              <Badge tone={message.score >= 7 ? "good" : message.score >= 5 ? "warn" : "bad"}>{message.score}</Badge>
                            ) : null}
                            {message.variant_id ? <Badge>{variantLabel(message.variant_id)}</Badge> : null}
                            {instagramSourceOnly ? <Badge>IG fonte</Badge> : null}
                          </div>

                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <span className="min-w-0 truncate text-slate-300">{contactForMessage(message)}</span>
                            <span className="hidden text-slate-600 sm:inline">·</span>
                            <div className="flex flex-wrap gap-1">
                              <ContactFlag label="WA" available={hasWhatsapp} />
                              <ContactFlag label="Email" available={hasEmail} />
                              <ContactFlag label="IG" available={hasInstagram} />
                              <ContactFlag label="Web" available={hasWebsite} />
                            </div>
                          </div>

                          {message.score_reason ? (
                            <div className="line-clamp-2 text-xs leading-4 text-slate-400">{message.score_reason}</div>
                          ) : null}

                          <ScoreBreakdownView value={message.score_breakdown} />

                          <div className="flex flex-wrap gap-1.5">
                            <Button type="button" variant={message.status === "copied" ? "warn" : "secondary"} disabled={busy !== null || sent || rejected} onClick={() => copy(message)}>
                              {message.status === "copied" ? "Copiato" : "Copia"}
                            </Button>
                            <Button type="button" variant={openedOrCopied ? "warn" : "primary"} disabled={busy !== null || sent || rejected} onClick={() => open(message)}>
                              {openedOrCopied ? "Aperto" : "Apri canale"}
                            </Button>
                            <Button
                              type="button"
                              variant={sent ? "success" : openedOrCopied ? "warn" : "secondary"}
                              className={sent ? sentButtonClass : ""}
                              disabled={busy !== null || sent || rejected}
                              onClick={() => updateLead(message, "sent")}
                            >
                              {sent ? "Inviato" : "Segna inviato"}
                            </Button>
                            <ReplyRegistration leadId={message.lead_id} defaultChannel={message.channel} disabled={busy !== null} onSaved={load} />
                            <Button type="button" variant="danger" disabled={busy !== null} onClick={() => updateLead(message, "rejected")}>
                              Rifiuta
                            </Button>
                            <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => regenerate(message)}>
                              Rigenera
                            </Button>
                            <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => save(message)}>
                              Salva
                            </Button>
                          </div>
                        </div>

                        <div className="min-w-0">
                          {message.channel === "email" ? (
                            <input
                              className={`${inputClass} mb-2 py-1.5 text-sm`}
                              value={drafts[message.id]?.subject || ""}
                              onChange={(event) =>
                                setDrafts({ ...drafts, [message.id]: { ...drafts[message.id], subject: event.target.value } })
                              }
                            />
                          ) : null}
                          <textarea
                            className={`${compactDraftClass} xl:min-h-32`}
                            value={drafts[message.id]?.body || ""}
                            onChange={(event) => setDrafts({ ...drafts, [message.id]: { ...drafts[message.id], body: event.target.value } })}
                          />
                          <details className="mt-2">
                            <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Follow-up</summary>
                            <textarea
                              className={`${compactDraftClass} mt-1.5 xl:min-h-24`}
                              value={drafts[message.id]?.followup_body || ""}
                              onChange={(event) =>
                                setDrafts({ ...drafts, [message.id]: { ...drafts[message.id], followup_body: event.target.value } })
                              }
                            />
                          </details>
                        </div>
                      </div>
                    </Panel>
                  );
                })}
              </div>
            </section>
          );
        })}
        {!filteredMessages.length ? (
          <Panel className="text-sm text-slate-400">
            {statusFilter === "to_send"
              ? "Nessuna bozza da inviare per questo filtro. Controlla Inviati se hai già segnato i messaggi."
              : "Nessuna bozza per questo filtro."}
          </Panel>
        ) : null}
      </div>
    </main>
  );
}
