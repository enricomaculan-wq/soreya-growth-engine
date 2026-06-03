"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  extractInstagramHandle,
  formatInstagramHandle,
  instagramIgMeUrl,
  instagramNativeInboxUrl,
  instagramWebInboxUrl,
  instagramWebProfileUrl
} from "@/lib/outreach";
import {
  api,
  Badge,
  Button,
  Field,
  formatItalianPhoneForDisplay,
  inputClass,
  openOutreachUrl,
  PageTitle,
  Panel,
  ScoreBreakdownView,
  queueDraftClass
} from "../../ui";
import { ReplyRegistration } from "../../reply-registration";

type TodayQueueItem = {
  daily_queue_id: number;
  type: "initial" | "followup";
  followup_id: number | null;
  queue_date: string;
  position: number;
  queue_status: string;
  lead_id: number;
  message_id: number;
  company_name: string;
  score: number;
  reason: string | null;
  score_breakdown: string | null;
  channel: string;
  contact: string | null;
  subject: string | null;
  body: string;
  followup_body: string | null;
  source_url: string | null;
  website: string | null;
  whatsapp: string | null;
  email: string | null;
  instagram: string | null;
  status: string;
  campaign_id?: number;
  campaign_sector?: string | null;
};

type TodayQueueState = {
  queue_date: string;
  total: number;
  pending: number;
  completed: number;
  progress_current: number;
  warnings: string[];
  safety: {
    limits: Record<"whatsapp" | "email" | "instagram", number>;
    selected: Record<"whatsapp" | "email" | "instagram", number>;
    skipped: Record<"whatsapp" | "email" | "instagram", number>;
    overrideRequired: boolean;
    overrideUsed: boolean;
    cooldown_after_batch: number;
  };
  items: TodayQueueItem[];
  current: TodayQueueItem | null;
};

const sentButtonClass =
  "border border-mint !bg-mint !text-black hover:!bg-mint disabled:!border-mint disabled:!bg-mint disabled:!text-black disabled:!opacity-100";

function channelAppLabel(channel: string) {
  if (channel === "whatsapp") return "WhatsApp (app Mac)";
  if (channel === "email") return "Mail (app Mac)";
  if (channel === "instagram") return "Instagram";
  return channel;
}

function instagramHandleFromItem(item: TodayQueueItem) {
  return formatInstagramHandle(item.instagram || item.contact);
}

function contactLines(item: TodayQueueItem) {
  const lines: string[] = [];
  if (item.whatsapp) lines.push(`WhatsApp ${formatItalianPhoneForDisplay(item.whatsapp)}`);
  if (item.email) lines.push(item.email);
  if (item.instagram) lines.push(item.instagram);
  return lines;
}

function queueStatusTone(status: string): "neutral" | "good" | "warn" | "bad" {
  if (["sent", "contacted"].includes(status)) return "good";
  if (["opened", "opened_not_sent", "copied"].includes(status)) return "warn";
  if (["skipped", "rejected"].includes(status)) return "bad";
  return "neutral";
}

function queueStatusLabel(status: string) {
  if (["sent", "contacted"].includes(status)) return "Inviato";
  if (status === "opened") return "Aperto";
  if (status === "opened_not_sent") return "Aperto, non inviato";
  if (status === "copied") return "Copiato";
  if (status === "skipped") return "Saltato";
  if (status === "rejected") return "Rifiutato";
  return status;
}

export default function TodayQueuePage() {
  const [autostart, setAutostart] = useState(false);
  const autostartHandled = useRef(false);
  const autoAdvancePending = useRef(false);

  const [state, setState] = useState<TodayQueueState>({
    queue_date: "",
    total: 0,
    pending: 0,
    completed: 0,
    progress_current: 0,
    warnings: [],
    safety: {
      limits: { whatsapp: 25, email: 50, instagram: 20 },
      selected: { whatsapp: 0, email: 0, instagram: 0 },
      skipped: { whatsapp: 0, email: 0, instagram: 0 },
      overrideRequired: false,
      overrideUsed: false,
      cooldown_after_batch: 10
    },
    items: [],
    current: null
  });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<number, string>>({});
  const [awaitingConfirm, setAwaitingConfirm] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState("");

  const load = useCallback(async () => {
    const data = await api<TodayQueueState>("/api/queue/today");
    setState(data);
    setStatusOverrides({});
    setAwaitingConfirm(false);
    setRenaming(false);
  }, []);

  useEffect(() => {
    load().catch((error) => setNotice(error instanceof Error ? error.message : "Errore caricamento coda"));
  }, [load]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    setAutostart(params.get("autostart") === "1");
  }, []);

  const rawItem = state.current;
  const item = rawItem
    ? {
        ...rawItem,
        status: statusOverrides[rawItem.daily_queue_id] || rawItem.status,
        queue_status: statusOverrides[rawItem.daily_queue_id] || rawItem.queue_status
      }
    : null;
  const sent = Boolean(item && (["sent", "contacted"].includes(item.status) || item.queue_status === "sent"));
  const opened = Boolean(item && ["opened", "opened_not_sent", "copied"].includes(item.status));
  const closed = Boolean(item && ["skipped", "rejected"].includes(item.status));
  const canAct = Boolean(item && !sent && !closed && busy === null);
  const showCooldown =
    state.completed > 0 &&
    state.safety.cooldown_after_batch > 0 &&
    state.completed % state.safety.cooldown_after_batch === 0 &&
    state.pending > 0;

  async function openCurrent() {
    if (!item) return;
    setBusy("open");
    setNotice("");
    try {
      const result = await api<{
        url: string | null;
        fallbackUrl?: string | null;
        message: string;
        appHint?: string | null;
        steps?: string[];
        instagramHandle?: string | null;
        safety: string;
      }>("/api/queue/today", {
        method: "POST",
        body: JSON.stringify({ action: "open", dailyQueueId: item.daily_queue_id })
      });

      if (result.message && navigator.clipboard) {
        await navigator.clipboard.writeText(result.message).catch(() => undefined);
      }

      if (item.channel === "instagram") {
        if (result.url) {
          try {
            await openOutreachUrl(result.url);
          } catch {
            /* native scheme may fail on web-only Instagram */
          }
        }
        if (result.fallbackUrl) {
          window.setTimeout(() => {
            window.open(result.fallbackUrl!, "_blank", "noopener,noreferrer");
          }, item.channel === "instagram" ? 800 : 0);
        }
      } else {
        if (result.url) await openOutreachUrl(result.url);
        else if (result.fallbackUrl) await openOutreachUrl(result.fallbackUrl);
      }

      setStatusOverrides((current) => ({ ...current, [item.daily_queue_id]: "opened" }));
      setAwaitingConfirm(true);
      setNotice(
        item.channel === "instagram"
          ? "Messaggio copiato. Apri la chat Instagram, incolla con ⌘V e invia."
          : result.appHint || result.safety
      );
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore apertura canale");
    } finally {
      setBusy(null);
    }
  }

  async function openInstagramInbox() {
    setBusy("ig-inbox");
    try {
      await openOutreachUrl(instagramNativeInboxUrl());
    } catch {
      await openOutreachUrl(instagramWebInboxUrl());
    } finally {
      setBusy(null);
    }
  }

  async function openInstagramProfile() {
    if (!item) return;
    const handle = extractInstagramHandle(item.instagram || item.contact);
    if (!handle) return;
    setBusy("ig-profile");
    try {
      await openOutreachUrl(instagramWebProfileUrl(handle));
    } finally {
      setBusy(null);
    }
  }

  async function openInstagramIgMe() {
    if (!item) return;
    const handle = extractInstagramHandle(item.instagram || item.contact);
    if (!handle) return;
    setBusy("ig-me");
    try {
      await openOutreachUrl(instagramIgMeUrl(handle));
    } finally {
      setBusy(null);
    }
  }

  async function act(action: "sent" | "skipped" | "rejected" | "opened_not_sent", advance = true) {
    if (!item) return;
    setBusy(action);
    setNotice("");
    const previousOverrides = statusOverrides;
    const visualStatus = action === "sent" ? "sent" : action === "opened_not_sent" ? "opened_not_sent" : action;
    if (action === "sent" || action === "skipped" || action === "rejected") {
      setStatusOverrides((current) => ({ ...current, [item.daily_queue_id]: visualStatus }));
    }
    try {
      if (action === "sent" && advance && autostart) {
        const nextState = await api<TodayQueueState>("/api/queue/today", {
          method: "POST",
          body: JSON.stringify({ action: "sent_and_next", dailyQueueId: item.daily_queue_id })
        });
        setState(nextState);
        setStatusOverrides({});
        setAwaitingConfirm(false);
        setNotice(nextState.current ? "Inviato. Apro il prossimo…" : "Sessione completata.");
        if (nextState.current) autoAdvancePending.current = true;
      } else {
        await api("/api/queue/today", {
          method: "POST",
          body: JSON.stringify({ action, dailyQueueId: item.daily_queue_id })
        });
        setAwaitingConfirm(false);
        if (action === "sent") setNotice("Messaggio segnato come inviato. Prossimo contatto…");
        else if (action === "opened_not_sent") setNotice("Ok, rimane in coda per riprovare più tardi.");
        else if (action === "skipped") setNotice("Lead saltato.");
        else setNotice("Lead rifiutato.");

        if (advance && (action === "sent" || action === "skipped" || action === "rejected")) {
          window.setTimeout(() => {
            load().catch((error) => setNotice(error instanceof Error ? error.message : "Errore aggiornamento coda"));
          }, action === "sent" ? 500 : 300);
        } else if (action === "opened_not_sent") {
          window.setTimeout(() => {
            load().catch((error) => setNotice(error instanceof Error ? error.message : "Errore aggiornamento coda"));
          }, 300);
        }
      }
    } catch (error) {
      setStatusOverrides(previousOverrides);
      setNotice(error instanceof Error ? error.message : "Errore aggiornamento coda");
    } finally {
      setBusy(null);
    }
  }

  async function prepareToday(force = false, overrideSafety = false) {
    setBusy("prepare");
    setNotice("");
    try {
      const data = await api<TodayQueueState>("/api/queue/today", {
        method: "POST",
        body: JSON.stringify({ action: "prepare", force, overrideSafety })
      });
      setState(data);
      setStatusOverrides({});
      setAwaitingConfirm(false);
      setNotice(overrideSafety ? "Coda aggiornata (limiti superati manualmente)." : "Coda di oggi preparata.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore preparazione coda");
    } finally {
      setBusy(null);
    }
  }

  async function regenerateStale() {
    setBusy("regenerate");
    setNotice("");
    try {
      const result = await api<{ scanned: number; stale: number; regenerated: number; queue: TodayQueueState }>("/api/queue/today", {
        method: "POST",
        body: JSON.stringify({ action: "regenerate_stale", limit: 100 })
      });
      setState(result.queue);
      setNotice(`Bozze rigenerate: ${result.regenerated} (obsoleti trovati: ${result.stale}).`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore rigenerazione bozze");
    } finally {
      setBusy(null);
    }
  }

  async function exportSession() {
    setBusy("export");
    try {
      const result = await api<{ text: string; count: number; queue_date: string }>("/api/queue/today?export=1");
      if (navigator.clipboard) await navigator.clipboard.writeText(result.text);
      setNotice(`Lista sessione copiata (${result.count} contatti, ${result.queue_date}).`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore export sessione");
    } finally {
      setBusy(null);
    }
  }

  async function saveRename() {
    if (!item || !renameDraft.trim()) return;
    setBusy("rename");
    try {
      await api("/api/leads", {
        method: "PATCH",
        body: JSON.stringify({ id: item.lead_id, company_name: renameDraft.trim() })
      });
      setRenaming(false);
      setNotice("Nome aggiornato.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore rinomina");
    } finally {
      setBusy(null);
    }
  }

  useEffect(() => {
    if (!autostart || autostartHandled.current || busy !== null) return;
    if (!item || sent || closed || awaitingConfirm) return;
    autostartHandled.current = true;
    openCurrent().catch((error) => setNotice(error instanceof Error ? error.message : "Errore apertura automatica"));
  });

  useEffect(() => {
    if (!autoAdvancePending.current || busy !== null || !item || sent || closed || awaitingConfirm) return;
    autoAdvancePending.current = false;
    openCurrent().catch((error) => setNotice(error instanceof Error ? error.message : "Errore apertura prossimo"));
  });

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (renaming || busy !== null) return;
      const tag = (event.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea") return;

      if (!item || sent || closed) return;

      if (awaitingConfirm) {
        if (event.key === "s" || event.key === "S" || event.key === "Enter") {
          event.preventDefault();
          act("sent");
        } else         if (event.key === "n" || event.key === "N") {
          event.preventDefault();
          act("opened_not_sent", true);
        } else if (event.key === "k" || event.key === "K") {
          event.preventDefault();
          act("skipped");
        }
        return;
      }

      if (event.key === "o" || event.key === "O" || event.key === "Enter") {
        event.preventDefault();
        openCurrent();
      } else if (event.key === "s" || event.key === "S") {
        event.preventDefault();
        act("sent");
      } else if (event.key === "k" || event.key === "K") {
        event.preventDefault();
        act("skipped");
      } else if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        act("rejected");
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <main>
      <PageTitle
        title="Invia oggi"
        subtitle="Flusso guidato: apre WhatsApp o Mail sull'app Mac, poi chiede conferma invio. Scorciatoie: O apri · S inviato · N non inviato · K salta."
      />

      <Panel className="mb-3 !p-3 border-mint/20 bg-mint/[0.04]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-sm text-slate-200">
            Pagina principale per l&apos;invio. Per modificare le bozze usa{" "}
            <Link href="/messages" className="text-mint hover:text-mint/80">
              Messages
            </Link>
            .
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Button variant="secondary" disabled={busy !== null} onClick={regenerateStale}>
              Rigenera bozze obsolete
            </Button>
            <Button variant="secondary" disabled={busy !== null || state.pending === 0} onClick={exportSession}>
              Copia lista sessione
            </Button>
          </div>
        </div>
      </Panel>

      <Panel className="mb-3 !p-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm text-slate-300">
          <span>
            <span className="text-slate-500">Data</span> {state.queue_date || "n/d"}
          </span>
          <span>
            <span className="text-slate-500">Fatto</span> {state.completed}/{state.total}
          </span>
          <span>
            <span className="text-slate-500">Rimasti</span> {state.pending}
          </span>
          <span>
            <span className="text-slate-500">WA</span> {state.safety.selected.whatsapp}/{state.safety.limits.whatsapp}
          </span>
          <span>
            <span className="text-slate-500">Email</span> {state.safety.selected.email}/{state.safety.limits.email}
          </span>
        </div>
      </Panel>

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      {showCooldown ? (
        <Panel className="mb-3 !p-3 border-sky-300/30 bg-sky-300/10">
          <div className="text-sm font-semibold text-sky-100">Pausa consigliata</div>
          <div className="mt-1 text-xs leading-5 text-sky-50">
            Hai completato {state.completed} invii. Fai una pausa di qualche minuto prima di continuare (cooldown ogni{" "}
            {state.safety.cooldown_after_batch} messaggi).
          </div>
        </Panel>
      ) : null}

      {state.warnings.length ? (
        <Panel className="mb-3 !p-3 border-amber-300/30 bg-amber-300/10">
          <div className="text-xs font-semibold text-amber-100">Limiti di sicurezza</div>
          <div className="mt-1 space-y-0.5 text-xs text-amber-50">
            {state.warnings.map((warning) => (
              <div key={warning}>{warning}</div>
            ))}
          </div>
          {state.safety.overrideRequired && !state.safety.overrideUsed ? (
            <Button className="mt-2" variant="secondary" disabled={busy !== null} onClick={() => prepareToday(true, true)}>
              Conferma e supera limiti
            </Button>
          ) : null}
        </Panel>
      ) : null}

      {!item ? (
        <Panel className="text-lg text-slate-300">
          <div>Nessun lead nella coda di oggi.</div>
          <div className="mt-2 text-sm leading-6 text-slate-400">Prepara la coda dai lead pronti, oppure rigenera le bozze obsolete.</div>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button disabled={busy !== null} onClick={() => prepareToday(true, false)}>
              Prepara coda di oggi
            </Button>
            <Button variant="secondary" disabled={busy !== null} onClick={regenerateStale}>
              Rigenera bozze obsolete
            </Button>
          </div>
        </Panel>
      ) : (
        <>
          {awaitingConfirm && canAct ? (
            <Panel className="mb-3 !p-4 border-amber-300/35 bg-amber-300/[0.08]">
              {item.channel === "instagram" ? (
                <>
                  <div className="text-sm font-semibold text-white">Instagram — messaggio copiato per {instagramHandleFromItem(item)}</div>
                  <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-5 text-slate-300">
                    <li>Apri la chat con il profilo (o usa i pulsanti sotto).</li>
                    <li>Clicca «Messaggio» se sei sul profilo.</li>
                    <li>Incolla con ⌘V e invia.</li>
                    <li>Torna qui e conferma.</li>
                  </ol>
                </>
              ) : (
                <div className="text-sm font-semibold text-white">Hai inviato il messaggio a {item.company_name}?</div>
              )}
              <div className="mt-1 text-xs text-slate-300">
                {item.channel !== "instagram" ? `Controlla ${channelAppLabel(item.channel)} e conferma qui sotto.` : null}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="success" className={sentButtonClass} disabled={busy !== null} onClick={() => act("sent")}>
                  Sì, inviato (S)
                </Button>
                <Button variant="secondary" disabled={busy !== null} onClick={() => act("opened_not_sent", true)}>
                  No, riprovo dopo (N)
                </Button>
                <Button variant="ghost" disabled={busy !== null} onClick={() => act("skipped")}>
                  Salta (K)
                </Button>
                {item.channel === "instagram" ? (
                  <>
                    <Button variant="secondary" disabled={busy !== null} onClick={openInstagramProfile}>
                      Profilo web
                    </Button>
                    <Button variant="secondary" disabled={busy !== null} onClick={openInstagramIgMe}>
                      Apri ig.me
                    </Button>
                    <Button variant="ghost" disabled={busy !== null} onClick={openInstagramInbox}>
                      Inbox DM
                    </Button>
                  </>
                ) : null}
              </div>
            </Panel>
          ) : null}

          {item.channel === "instagram" && !awaitingConfirm && canAct ? (
            <Panel className="mb-3 !p-3 border-white/10 bg-white/[0.03]">
              <div className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-500">Instagram su Mac</div>
              <p className="mt-1 text-xs leading-5 text-slate-400">
                Instagram non permette messaggi precompilati come WhatsApp. Il sistema copia la bozza, apre il profilo{" "}
                {instagramHandleFromItem(item)} e ti guida passo passo. Poi incolli in chat con ⌘V.
              </p>
            </Panel>
          ) : null}

          <Panel
            className={`!p-3 ${
              sent
                ? "border-mint/30 bg-mint/[0.06]"
                : opened
                  ? "border-amber-300/25 bg-amber-300/[0.04]"
                  : closed
                    ? "border-coral/20 bg-coral/[0.04]"
                    : ""
            }`}
          >
            <div className="mb-2 flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                {renaming ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Nome lead">
                      <input className={inputClass} value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} />
                    </Field>
                    <Button disabled={busy !== null} onClick={saveRename}>
                      Salva
                    </Button>
                    <Button variant="ghost" disabled={busy !== null} onClick={() => setRenaming(false)}>
                      Annulla
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h2 className="text-lg font-semibold text-white">{item.company_name}</h2>
                    <Button variant="ghost" disabled={busy !== null} onClick={() => { setRenaming(true); setRenameDraft(item.company_name); }}>
                      Rinomina
                    </Button>
                    <Badge tone={item.type === "followup" ? "warn" : "good"}>{item.type === "followup" ? "follow-up" : "primo messaggio"}</Badge>
                    {item.campaign_sector ? <Badge tone="neutral">#{item.campaign_id} {item.campaign_sector}</Badge> : null}
                    <Badge tone={queueStatusTone(item.status)}>{queueStatusLabel(item.status)}</Badge>
                    <Badge>{item.score}</Badge>
                    <Badge>{item.channel}</Badge>
                  </div>
                )}

                <div className="mt-1.5 space-y-0.5 text-xs text-slate-300">
                  {item.channel === "instagram" ? (
                    <div className="font-medium text-mint">{instagramHandleFromItem(item)}</div>
                  ) : null}
                  {contactLines(item).map((line) => (
                    <div key={line}>{line}</div>
                  ))}
                </div>
                {item.reason ? <div className="mt-1 line-clamp-2 text-xs leading-4 text-slate-400">{item.reason}</div> : null}
                <ScoreBreakdownView value={item.score_breakdown} />
              </div>
              <div className="shrink-0 rounded border border-white/10 bg-white/10 px-2.5 py-1 text-sm font-semibold text-white">
                {state.progress_current}/{state.total}
              </div>
            </div>

            <textarea className={queueDraftClass} readOnly value={item.body} />
            {item.followup_body ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Follow-up</summary>
                <textarea className={`${queueDraftClass} mt-1.5`} readOnly value={item.followup_body} />
              </details>
            ) : null}

            <div className="mt-3 flex flex-wrap gap-1.5">
              <Button variant={opened ? "warn" : "primary"} disabled={!canAct} onClick={openCurrent}>
                {opened
                  ? "Riapri"
                  : item.channel === "instagram"
                    ? "Copia e apri Instagram (O)"
                    : `Apri ${channelAppLabel(item.channel)} (O)`}
              </Button>
              <Button
                className={sent ? sentButtonClass : ""}
                variant={sent ? "success" : "secondary"}
                disabled={!canAct}
                onClick={() => act("sent")}
              >
                {sent ? "Inviato" : "Segna inviato (S)"}
              </Button>
              <ReplyRegistration leadId={item.lead_id} defaultChannel={item.channel} disabled={busy !== null} onSaved={load} />
              <Button variant="ghost" disabled={!canAct} onClick={() => act("skipped")}>
                Salta (K)
              </Button>
              <Button variant="danger" disabled={!canAct} onClick={() => act("rejected")}>
                Rifiuta (R)
              </Button>
            </div>
          </Panel>
        </>
      )}
    </main>
  );
}
