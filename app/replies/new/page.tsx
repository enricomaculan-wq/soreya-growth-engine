"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, Badge, Button, Field, hasValidWhatsappPhone, inputClass, Lead, normalizePhoneForWaMe, PageTitle, Panel } from "../../ui";

type ReplySuggestion = {
  category: string;
  priority: "low" | "normal" | "high";
  suggested_action: string;
  prepared_reply: string;
};

function outlookUrl(email: string, body: string) {
  const url = new URL("https://outlook.office.com/mail/deeplink/compose");
  url.searchParams.set("to", email);
  url.searchParams.set("subject", "Re: Soreya");
  url.searchParams.set("body", body);
  return url.toString();
}

export default function NewReplyPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [form, setForm] = useState({ leadId: "", channel: "whatsapp", incomingText: "", nextFollowupAt: "", internalNote: "" });
  const [suggestion, setSuggestion] = useState<ReplySuggestion | null>(null);
  const [preparedReply, setPreparedReply] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const data = await api<{ leads: Lead[]; messages: unknown[] }>("/api/leads");
    setLeads(data.leads);
  }

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);

  const selectedLead = useMemo(() => leads.find((lead) => String(lead.id) === form.leadId) || null, [leads, form.leadId]);
  const replyBody = preparedReply || suggestion?.prepared_reply || "";

  useEffect(() => {
    if (!selectedLead) return;
    setForm((current) => {
      const channel = selectedLead.best_channel && selectedLead.best_channel !== "copy_only" ? selectedLead.best_channel : current.channel;
      return current.channel === channel ? current : { ...current, channel };
    });
  }, [selectedLead]);

  async function classify(event: FormEvent) {
    event.preventDefault();
    if (!form.leadId) return setNotice("Seleziona un lead.");
    setBusy("classify");
    setNotice("");
    try {
      const result = await api<{ suggestion: ReplySuggestion }>("/api/replies/playbook", {
        method: "POST",
        body: JSON.stringify({
          action: "classify",
          leadId: Number(form.leadId),
          channel: form.channel,
          incomingText: form.incomingText
        })
      });
      setSuggestion(result.suggestion);
      setPreparedReply(result.suggestion.prepared_reply);
      setNotice("Risposta classificata. Nessun log salvato.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore classificazione");
    } finally {
      setBusy(null);
    }
  }

  async function copyReply() {
    if (!replyBody) return;
    await navigator.clipboard.writeText(replyBody);
    setNotice("Risposta copiata.");
  }

  async function openWhatsapp() {
    if (!hasValidWhatsappPhone(selectedLead?.whatsapp) || !replyBody) return;
    await navigator.clipboard.writeText(replyBody).catch(() => undefined);
    window.open(`https://wa.me/${normalizePhoneForWaMe(selectedLead?.whatsapp)}?text=${encodeURIComponent(replyBody)}`, "_blank", "noopener,noreferrer");
    setNotice("WhatsApp aperto. Nessun invio automatico.");
  }

  async function openOutlook() {
    if (!selectedLead?.email || !replyBody) return;
    await navigator.clipboard.writeText(replyBody).catch(() => undefined);
    window.open(outlookUrl(selectedLead.email, replyBody), "_blank", "noopener,noreferrer");
    setNotice("Outlook aperto. Nessun invio automatico.");
  }

  async function saveLog() {
    if (!selectedLead || !suggestion || !replyBody) return setNotice("Classifica una risposta prima di salvare il log.");
    setBusy("save");
    setNotice("");
    try {
      await api("/api/replies/playbook", {
        method: "POST",
        body: JSON.stringify({
          action: "save",
          leadId: selectedLead.id,
          channel: form.channel,
          incomingText: form.incomingText,
          category: suggestion.category,
          priority: suggestion.priority,
          suggested_action: suggestion.suggested_action,
          prepared_reply: replyBody,
          nextFollowupAt: form.nextFollowupAt || undefined,
          internalNote: form.internalNote || undefined
        })
      });
      setNotice("Log salvato.");
      setSuggestion(null);
      setPreparedReply("");
      setForm({ ...form, incomingText: "", nextFollowupAt: "", internalNote: "" });
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore salvataggio log");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main>
      <PageTitle title="Reply Playbook" subtitle="Classificazione manuale delle risposte ricevute. Nessuna inbox viene letta automaticamente." />

      <div className="mb-4 flex flex-wrap gap-2">
        <Link href="/replies" className="focus-ring rounded-md bg-white/10 px-3 py-2 text-sm font-semibold text-white transition hover:bg-white/15">
          Storico replies
        </Link>
      </div>

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <div className="grid gap-4 xl:grid-cols-[0.9fr_1.1fr]">
        <Panel>
          <form onSubmit={classify} className="space-y-3">
            <Field label="Lead">
              <select
                className={inputClass}
                value={form.leadId}
                onChange={(event) => {
                  setForm({ ...form, leadId: event.target.value });
                  setSuggestion(null);
                  setPreparedReply("");
                }}
              >
                <option value="">Seleziona</option>
                {leads.map((lead) => (
                  <option key={lead.id} value={lead.id}>
                    {lead.company_name} · {lead.best_channel || "n/d"} · score {lead.score}
                  </option>
                ))}
              </select>
            </Field>

            {selectedLead ? (
              <div className="rounded-md border border-white/10 bg-ink/50 p-3 text-sm leading-6 text-slate-300">
                <div className="font-semibold text-white">{selectedLead.company_name}</div>
                <div>Canale consigliato: {selectedLead.best_channel || "n/d"}</div>
                <div>WhatsApp: {selectedLead.whatsapp ? "sì" : "no"} · Email: {selectedLead.email ? "sì" : "no"} · Instagram: {selectedLead.instagram ? "sì" : "no"}</div>
              </div>
            ) : null}

            <Field label="Channel">
              <select className={inputClass} value={form.channel} onChange={(event) => setForm({ ...form, channel: event.target.value })}>
                <option value="whatsapp">whatsapp</option>
                <option value="email">email</option>
                <option value="instagram">instagram</option>
                <option value="copy_only">copy_only</option>
              </select>
            </Field>

            <Field label="Risposta ricevuta">
              <textarea
                className={`${inputClass} min-h-56 leading-6`}
                value={form.incomingText}
                onChange={(event) => {
                  setForm({ ...form, incomingText: event.target.value });
                  setSuggestion(null);
                  setPreparedReply("");
                }}
              />
            </Field>

            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Next follow-up">
                <input
                  className={inputClass}
                  type="date"
                  value={form.nextFollowupAt}
                  onChange={(event) => setForm({ ...form, nextFollowupAt: event.target.value })}
                />
              </Field>
              <Field label="Nota interna">
                <input
                  className={inputClass}
                  value={form.internalNote}
                  onChange={(event) => setForm({ ...form, internalNote: event.target.value })}
                />
              </Field>
            </div>

            <Button disabled={busy !== null || !form.leadId || form.incomingText.trim().length < 2}>Classifica con Ollama</Button>
          </form>
        </Panel>

        <Panel>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold text-white">Risposta consigliata</h2>
            {suggestion ? (
              <>
                <Badge tone={suggestion.priority === "high" ? "good" : suggestion.priority === "low" ? "neutral" : "warn"}>
                  {suggestion.priority}
                </Badge>
                <Badge>{suggestion.category}</Badge>
              </>
            ) : null}
          </div>

          {suggestion ? <p className="mb-3 text-sm leading-6 text-slate-300">{suggestion.suggested_action}</p> : null}

          <textarea
            className={`${inputClass} min-h-[420px] text-base leading-7`}
            value={preparedReply}
            onChange={(event) => setPreparedReply(event.target.value)}
            placeholder="La risposta consigliata apparirà qui dopo la classificazione."
          />

          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Button variant="secondary" disabled={!replyBody || busy !== null} onClick={copyReply}>
              Copia
            </Button>
            <Button disabled={!replyBody || !hasValidWhatsappPhone(selectedLead?.whatsapp) || busy !== null} onClick={openWhatsapp}>
              Apri WhatsApp
            </Button>
            <Button disabled={!replyBody || !selectedLead?.email || busy !== null} onClick={openOutlook}>
              Apri Outlook
            </Button>
            <Button variant="secondary" disabled={!replyBody || !suggestion || busy !== null} onClick={saveLog}>
              Salva log
            </Button>
          </div>
        </Panel>
      </div>
    </main>
  );
}
