"use client";

import { FormEvent, useEffect, useState } from "react";
import Link from "next/link";
import { api, Badge, Button, Field, hasValidWhatsappPhone, inputClass, Lead, normalizePhoneForWaMe, PageTitle, Panel, Reply, compactDraftClass } from "../ui";

function outlookUrl(email: string, body: string) {
  const url = new URL("https://outlook.office.com/mail/deeplink/compose");
  url.searchParams.set("to", email);
  url.searchParams.set("subject", "Re: Soreya");
  url.searchParams.set("body", body);
  return url.toString();
}

export default function RepliesPage() {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [form, setForm] = useState({
    leadId: "",
    channel: "whatsapp",
    incomingText: "",
    category: "",
    nextFollowupAt: "",
    internalNote: ""
  });
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const [leadData, replyData] = await Promise.all([
      api<{ leads: Lead[]; messages: unknown[] }>("/api/leads"),
      api<{ replies: Reply[] }>("/api/replies")
    ]);
    setLeads(leadData.leads);
    setReplies(replyData.replies);
  }

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);

  async function classify(event: FormEvent) {
    event.preventDefault();
    if (!form.leadId) return setNotice("Seleziona un lead.");
    setBusy("classify");
    setNotice("");
    try {
      await api("/api/replies", {
        method: "POST",
        body: JSON.stringify({
          leadId: Number(form.leadId),
          channel: form.channel,
          incomingText: form.incomingText,
          category: form.category || undefined,
          nextFollowupAt: form.nextFollowupAt || undefined,
          internalNote: form.internalNote || undefined
        })
      });
      setForm({ ...form, incomingText: "", category: "", nextFollowupAt: "", internalNote: "" });
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore classificazione");
    } finally {
      setBusy(null);
    }
  }

  async function approveAndOpen(reply: Reply) {
    const body = reply.prepared_reply || "";
    await navigator.clipboard.writeText(body);
    if (reply.channel === "whatsapp" && hasValidWhatsappPhone(reply.whatsapp)) {
      window.open(`https://wa.me/${normalizePhoneForWaMe(reply.whatsapp)}?text=${encodeURIComponent(body)}`, "_blank", "noopener,noreferrer");
    } else if (reply.channel === "email" && reply.email) {
      window.open(outlookUrl(reply.email, body), "_blank", "noopener,noreferrer");
    } else if (reply.channel === "instagram" && reply.instagram) {
      window.open(reply.instagram, "_blank", "noopener,noreferrer");
    }
    await api("/api/replies", { method: "PATCH", body: JSON.stringify({ id: reply.id, status: "approved" }) });
    setNotice("Risposta copiata e canale aperto se disponibile.");
    await load();
  }

  async function markCallBooked(reply: Reply) {
    setBusy(`call-${reply.id}`);
    setNotice("");
    try {
      await api("/api/leads", { method: "PATCH", body: JSON.stringify({ id: reply.lead_id, status: "call_booked" }) });
      setNotice("Lead segnato call_booked e call prep generata.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore aggiornamento call");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main>
      <PageTitle title="Replies" subtitle="Incolla risposte ricevute, classifica con Ollama e prepara una replica approvabile." />

      <div className="mb-4">
        <Link href="/replies/new" className="focus-ring rounded-md bg-mint px-3 py-2 text-sm font-semibold text-ink transition hover:bg-mint/90">
          Apri Reply Playbook
        </Link>
      </div>

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <Panel>
        <form onSubmit={classify} className="grid gap-3 lg:grid-cols-[0.8fr_0.4fr_0.6fr_1.2fr]">
          <Field label="Lead">
            <select className={inputClass} value={form.leadId} onChange={(event) => setForm({ ...form, leadId: event.target.value })}>
              <option value="">Seleziona</option>
              {leads.map((lead) => (
                <option key={lead.id} value={lead.id}>
                  {lead.company_name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Channel">
            <select className={inputClass} value={form.channel} onChange={(event) => setForm({ ...form, channel: event.target.value })}>
              <option value="whatsapp">whatsapp</option>
              <option value="email">email</option>
              <option value="instagram">instagram</option>
            </select>
          </Field>
          <Field label="Classification">
            <select className={inputClass} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>
              <option value="">auto</option>
              <option value="interested">interested</option>
              <option value="not_interested">not_interested</option>
              <option value="asked_info">asked_info</option>
              <option value="booked_call">booked_call</option>
              <option value="follow_up_later">follow_up_later</option>
              <option value="wrong_contact">wrong_contact</option>
            </select>
          </Field>
          <Field label="Incoming text">
            <textarea className={`${inputClass} min-h-24`} value={form.incomingText} onChange={(event) => setForm({ ...form, incomingText: event.target.value })} />
          </Field>
          <Field label="Next follow-up">
            <input className={inputClass} type="date" value={form.nextFollowupAt} onChange={(event) => setForm({ ...form, nextFollowupAt: event.target.value })} />
          </Field>
          <Field label="Internal note">
            <input className={inputClass} value={form.internalNote} onChange={(event) => setForm({ ...form, internalNote: event.target.value })} />
          </Field>
          <div className="flex items-end">
            <Button disabled={busy === "classify"}>Classifica</Button>
          </div>
        </form>
      </Panel>

      <div className="mt-4 space-y-2">
        {replies.map((reply) => (
          <Panel key={reply.id} className="!p-3">
            <div className="grid gap-3 xl:grid-cols-[0.7fr_1.3fr]">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <h2 className="text-base font-semibold text-white">{reply.company_name}</h2>
                  <Badge tone={reply.priority === "high" ? "good" : "neutral"}>{reply.priority}</Badge>
                  <Badge>{reply.category}</Badge>
                  <Badge>{reply.status}</Badge>
                </div>
                {reply.suggested_action ? <p className="mt-1 line-clamp-2 text-xs leading-4 text-slate-300">{reply.suggested_action}</p> : null}
                {reply.internal_note ? <p className="mt-1 line-clamp-1 text-xs text-slate-400">{reply.internal_note}</p> : null}
                {reply.next_followup_at ? <Badge tone="warn">follow-up {reply.next_followup_at}</Badge> : null}
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Button disabled={busy !== null} onClick={() => approveAndOpen(reply)}>
                    Approva
                  </Button>
                  <Button variant="secondary" onClick={() => navigator.clipboard.writeText(reply.prepared_reply || "")}>
                    Copia
                  </Button>
                  <Button variant="secondary" disabled={busy !== null} onClick={() => markCallBooked(reply)}>
                    Call
                  </Button>
                </div>
              </div>
              <textarea className={compactDraftClass} readOnly value={reply.prepared_reply || ""} />
            </div>
          </Panel>
        ))}
        {!replies.length ? <Panel className="text-sm text-slate-400">Nessuna risposta registrata.</Panel> : null}
      </div>
    </main>
  );
}
