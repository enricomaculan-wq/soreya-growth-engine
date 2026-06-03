"use client";

import type React from "react";
import { useEffect, useState } from "react";
import { api, Badge, Button, Field, inputClass } from "./ui";

type ReplyChannel = "whatsapp" | "email" | "instagram";

type SavedReply = {
  id: number;
  category: string;
  priority: string;
  suggested_action: string | null;
  prepared_reply: string | null;
};

type ReplyRegistrationProps = {
  leadId: number;
  defaultChannel?: string | null;
  disabled?: boolean;
  className?: string;
  onSaved?: () => void | Promise<void>;
};

function normalizeChannel(channel: string | null | undefined): ReplyChannel {
  if (channel === "email" || channel === "instagram") return channel;
  return "whatsapp";
}

function readableError(error: unknown) {
  if (error instanceof Error) return error.message;
  if (error instanceof Event) return "Azione interrotta: riprova e verifica i dati inseriti.";
  if (typeof error === "string") return error;
  return "Errore durante la registrazione della risposta.";
}

export function ReplyRegistration({ leadId, defaultChannel, disabled = false, className = "", onSaved }: ReplyRegistrationProps) {
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<ReplyChannel>(normalizeChannel(defaultChannel));
  const [incomingText, setIncomingText] = useState("");
  const [internalNote, setInternalNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [reply, setReply] = useState<SavedReply | null>(null);

  useEffect(() => {
    if (!open) setChannel(normalizeChannel(defaultChannel));
  }, [defaultChannel, open]);

  function reset() {
    setIncomingText("");
    setInternalNote("");
    setNotice("");
    setReply(null);
  }

  function close() {
    setOpen(false);
    reset();
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = incomingText.trim();
    if (!text) return setNotice("Incolla il testo della risposta ricevuta.");

    setBusy(true);
    setNotice("");
    setReply(null);
    try {
      const result = await api<{ reply: SavedReply }>("/api/replies", {
        method: "POST",
        body: JSON.stringify({
          leadId,
          channel,
          incomingText: text,
          internalNote: internalNote.trim() || null
        })
      });
      setReply(result.reply);
      setNotice("Risposta registrata e lead aggiornato.");
      await onSaved?.();
    } catch (error) {
      setNotice(readableError(error));
    } finally {
      setBusy(false);
    }
  }

  async function copySuggestedReply() {
    if (!reply?.prepared_reply || !navigator.clipboard) return;
    await navigator.clipboard.writeText(reply.prepared_reply).catch(() => undefined);
    setNotice("Bozza risposta copiata. Invio sempre manuale.");
  }

  return (
    <>
      <Button type="button" variant="secondary" className={className} disabled={disabled} onClick={() => setOpen(true)}>
        Registra risposta
      </Button>

      {open ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-white/10 bg-ink p-5 shadow-2xl shadow-black/40">
            <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold text-white">Registra risposta</h2>
                <p className="mt-1 text-sm text-slate-400">Incolla la risposta ricevuta. Il sistema la classifica e prepara solo una bozza da copiare.</p>
              </div>
              <Button type="button" variant="ghost" disabled={busy} onClick={close}>
                Chiudi
              </Button>
            </div>

            <form onSubmit={submit} className="space-y-4">
              <Field label="Canale">
                <select className={inputClass} value={channel} onChange={(event) => setChannel(event.target.value as ReplyChannel)}>
                  <option value="whatsapp">WhatsApp</option>
                  <option value="email">Email</option>
                  <option value="instagram">Instagram</option>
                </select>
              </Field>

              <Field label="Testo risposta ricevuta">
                <textarea
                  className={`${inputClass} min-h-40 leading-6`}
                  placeholder="Incolla qui la risposta del lead"
                  value={incomingText}
                  onChange={(event) => setIncomingText(event.target.value)}
                />
              </Field>

              <Field label="Nota interna opzionale">
                <textarea
                  className={`${inputClass} min-h-24 leading-6`}
                  placeholder="Contesto utile per te o per il follow-up"
                  value={internalNote}
                  onChange={(event) => setInternalNote(event.target.value)}
                />
              </Field>

              {notice ? <div className="rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

              {reply ? (
                <div className="rounded-md border border-white/10 bg-white/[0.04] p-4">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <Badge tone={reply.priority === "high" ? "good" : reply.priority === "low" ? "neutral" : "warn"}>{reply.category}</Badge>
                    <Badge>priorità {reply.priority}</Badge>
                  </div>
                  {reply.suggested_action ? <div className="mb-3 text-sm leading-6 text-slate-300">{reply.suggested_action}</div> : null}
                  {reply.prepared_reply ? (
                    <>
                      <textarea className={`${inputClass} min-h-32 leading-6`} readOnly value={reply.prepared_reply} />
                      <div className="mt-3">
                        <Button type="button" variant="secondary" onClick={copySuggestedReply}>
                          Copia bozza risposta
                        </Button>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}

              <div className="flex flex-wrap justify-end gap-2">
                <Button type="button" variant="ghost" disabled={busy} onClick={close}>
                  Annulla
                </Button>
                <Button type="submit" disabled={busy || !incomingText.trim()}>
                  {busy ? "Classifico..." : "Salva risposta"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </>
  );
}
