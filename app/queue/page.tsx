"use client";

import { useEffect, useState } from "react";
import { api, Badge, Button, formatItalianPhoneForDisplay, openOutreachUrl, PageTitle, Panel, ScoreBreakdownView, queueDraftClass } from "../ui";
import { ReplyRegistration } from "../reply-registration";

type QueueItem = {
  id: string;
  type: "initial" | "followup";
  lead_id: number;
  message_id: number;
  followup_id: number | null;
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
  due_at: string | null;
};

type QueueState = {
  totals: {
    ready_to_send: number;
    needs_review: number;
    followups_due: number;
  };
  items: QueueItem[];
  current: QueueItem | null;
};

const sentButtonClass =
  "border border-mint !bg-mint !text-black hover:!bg-mint disabled:!border-mint disabled:!bg-mint disabled:!text-black disabled:!opacity-100";

function ContactFlag({ label, available }: { label: string; available: boolean }) {
  return (
    <span className={`rounded border px-1.5 py-0.5 text-[11px] ${available ? "border-mint/30 bg-mint/10 text-mint" : "border-white/10 bg-white/5 text-slate-500"}`}>
      {label}: {available ? "sì" : "no"}
    </span>
  );
}

function contactForDisplay(item: QueueItem) {
  if (item.channel === "whatsapp") return formatItalianPhoneForDisplay(item.contact || item.whatsapp);
  return item.contact || "copy only";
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

export default function QueuePage() {
  const [state, setState] = useState<QueueState>({ totals: { ready_to_send: 0, needs_review: 0, followups_due: 0 }, items: [], current: null });
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [openedItemId, setOpenedItemId] = useState<string | null>(null);
  const [statusOverrides, setStatusOverrides] = useState<Record<string, string>>({});

  async function load(resetIndex = false) {
    const data = await api<QueueState>("/api/queue");
    setState(data);
    setStatusOverrides({});
    if (resetIndex) setIndex(0);
    else setIndex((current) => Math.min(current, Math.max(0, data.items.length - 1)));
  }

  useEffect(() => {
    load(true).catch((error) => setNotice(error.message));
  }, []);

  const rawItem = state.items[index] || state.current;
  const item = rawItem ? { ...rawItem, status: statusOverrides[rawItem.id] || rawItem.status } : null;
  const sent = Boolean(item && ["sent", "contacted"].includes(item.status));
  const opened = Boolean(item && (openedItemId === item.id || ["opened", "opened_not_sent"].includes(item.status)));
  const closed = Boolean(item && ["skipped", "rejected"].includes(item.status));

  async function openCurrent() {
    if (!item) return;
    setBusy("open");
    setNotice("");
    try {
      const result = await api<{ url: string | null; fallbackUrl?: string | null; message: string; safety: string }>("/api/queue", {
        method: "POST",
        body: JSON.stringify({ action: "open", type: item.type, leadId: item.lead_id, followupId: item.followup_id })
      });
      if (result.message && navigator.clipboard) await navigator.clipboard.writeText(result.message).catch(() => undefined);
      if (result.url) await openOutreachUrl(result.url);
      else if (result.fallbackUrl) await openOutreachUrl(result.fallbackUrl);
      setOpenedItemId(item.id);
      setStatusOverrides((current) => ({ ...current, [item.id]: "opened" }));
      setNotice(result.safety);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore apertura queue");
    } finally {
      setBusy(null);
    }
  }

  async function act(action: "sent" | "skipped" | "rejected" | "opened_not_sent") {
    if (!item) return;
    setBusy(action);
    setNotice("");
    const previousOverrides = statusOverrides;
    const visualStatus = action === "sent" ? "sent" : action;
    setStatusOverrides((current) => ({ ...current, [item.id]: visualStatus }));
    try {
      await api("/api/queue", {
        method: "POST",
        body: JSON.stringify({ action, type: item.type, leadId: item.lead_id, followupId: item.followup_id })
      });
      setNotice(
        action === "sent"
          ? "Messaggio segnato come inviato."
          : action === "opened_not_sent"
            ? "Canale aperto, invio non confermato."
            : action === "skipped"
              ? "Lead saltato."
              : "Lead rifiutato."
      );
      if (action === "sent" || action === "skipped" || action === "rejected") {
        window.setTimeout(() => {
          setOpenedItemId(null);
          load(true).catch((error) => setNotice(error instanceof Error ? error.message : "Errore aggiornamento queue"));
        }, 900);
      }
    } catch (error) {
      setStatusOverrides(previousOverrides);
      setNotice(error instanceof Error ? error.message : "Errore aggiornamento queue");
    } finally {
      setBusy(null);
    }
  }

  function next() {
    setOpenedItemId(null);
    setIndex((current) => Math.min(current + 1, Math.max(0, state.items.length - 1)));
  }

  return (
    <main>
      <PageTitle title="Sending Queue" subtitle="Coda assistita: apre canali e copia bozze, ma non invia mai messaggi automaticamente." />

      <div className="mb-3 grid gap-2 sm:grid-cols-3">
        <Panel className="!p-3">
          <div className="text-xs text-slate-400">Ready to contact</div>
          <div className="mt-1 text-2xl font-semibold text-white">{state.totals.ready_to_send}</div>
        </Panel>
        <Panel className="!p-3">
          <div className="text-xs text-slate-400">Needs review</div>
          <div className="mt-1 text-2xl font-semibold text-white">{state.totals.needs_review}</div>
        </Panel>
        <Panel className="!p-3">
          <div className="text-xs text-slate-400">Follow-up due</div>
          <div className="mt-1 text-2xl font-semibold text-white">{state.totals.followups_due}</div>
        </Panel>
      </div>

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      {!item ? (
        <Panel className="text-lg text-slate-300">Coda vuota. La routine notturna preparerà nuovi lead pronti.</Panel>
      ) : (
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
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-lg font-semibold text-white">{item.company_name}</h2>
                <Badge tone={item.type === "followup" ? "warn" : "good"}>{item.type === "followup" ? "follow-up" : "outbound"}</Badge>
                <Badge tone={queueStatusTone(item.status)}>{queueStatusLabel(item.status)}</Badge>
                <Badge>{item.score}</Badge>
                <Badge>{item.channel}</Badge>
              </div>
              {item.reason ? <div className="mt-1 line-clamp-2 text-xs leading-4 text-slate-300">{item.reason}</div> : null}
              <ScoreBreakdownView value={item.score_breakdown} />
              <div className="mt-1 text-xs text-slate-400">{contactForDisplay(item)}</div>
            </div>
            <div className="shrink-0 text-xs text-slate-400">
              {index + 1}/{state.items.length}
            </div>
          </div>

          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            <ContactFlag label="WA" available={Boolean(item.whatsapp)} />
            <ContactFlag label="Email" available={Boolean(item.email)} />
            <ContactFlag label="IG" available={Boolean(item.instagram)} />
            <ContactFlag label="Web" available={Boolean(item.website)} />
            {item.source_url ? (
              <a className="text-xs text-mint hover:text-mint/80" href={item.source_url} target="_blank" rel="noreferrer">
                Fonte
              </a>
            ) : null}
          </div>

          <textarea className={queueDraftClass} readOnly value={item.body} />
          <details className="mt-2">
            <summary className="cursor-pointer text-xs text-slate-400 hover:text-slate-200">Follow-up</summary>
            <textarea className={`${queueDraftClass} mt-1.5`} readOnly value={item.followup_body || "Follow-up non disponibile."} />
          </details>

          <div className="mt-3">
            {opened ? (
              <div className="flex flex-wrap gap-1.5">
                <Button
                  className={sent ? sentButtonClass : ""}
                  variant={sent ? "success" : "warn"}
                  disabled={busy !== null || sent || closed}
                  onClick={() => act("sent")}
                >
                  {sent ? "Inviato" : "Contattato"}
                </Button>
                <ReplyRegistration leadId={item.lead_id} defaultChannel={item.channel} disabled={busy !== null} onSaved={() => load(false)} />
                <Button variant="secondary" disabled={busy !== null || sent || closed} onClick={() => act("skipped")}>
                  Saltato
                </Button>
                <Button variant="danger" disabled={busy !== null || sent || closed} onClick={() => act("rejected")}>
                  Rifiutato
                </Button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-1.5">
                <Button variant={opened ? "warn" : "primary"} disabled={busy !== null || sent || closed} onClick={openCurrent}>
                  {opened ? "Aperto" : "Apri canale"}
                </Button>
                <Button
                  className={sent ? sentButtonClass : ""}
                  variant={sent ? "success" : opened ? "warn" : "secondary"}
                  disabled={busy !== null || sent || closed}
                  onClick={() => act("sent")}
                >
                  {sent ? "Inviato" : "Contattato"}
                </Button>
                <ReplyRegistration leadId={item.lead_id} defaultChannel={item.channel} disabled={busy !== null} onSaved={() => load(false)} />
                <Button variant="secondary" disabled={busy !== null || sent || closed} onClick={() => act("opened_not_sent")}>
                  Aperto, non inviato
                </Button>
                <Button variant="ghost" disabled={busy !== null || sent || closed} onClick={() => act("skipped")}>
                  Salta
                </Button>
                <Button variant="danger" disabled={busy !== null || sent || closed} onClick={() => act("rejected")}>
                  Rifiuta
                </Button>
                <Button variant="secondary" disabled={busy !== null || index >= state.items.length - 1} onClick={next}>
                  Prossimo
                </Button>
              </div>
            )}
          </div>
        </Panel>
      )}
    </main>
  );
}
