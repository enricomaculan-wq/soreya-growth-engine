"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, Badge, Button, CallPrep, Field, formatDate, formatItalianPhoneForDisplay, inputClass, PageTitle, Panel, ScoreBreakdownView } from "../ui";

type CallPrepDraft = {
  context: string;
  probable_needs: string;
  expected_objections: string;
  questions_to_ask: string;
  recommended_pitch: string;
  suggested_offer: string;
};

const emptyDraft: CallPrepDraft = {
  context: "",
  probable_needs: "",
  expected_objections: "",
  questions_to_ask: "",
  recommended_pitch: "",
  suggested_offer: ""
};

const fields: Array<{ key: keyof CallPrepDraft; label: string; minHeight: string }> = [
  { key: "context", label: "Contesto lead", minHeight: "min-h-36" },
  { key: "probable_needs", label: "Probabili bisogni", minHeight: "min-h-40" },
  { key: "expected_objections", label: "Obiezioni attese", minHeight: "min-h-40" },
  { key: "questions_to_ask", label: "Domande da fare", minHeight: "min-h-44" },
  { key: "recommended_pitch", label: "Pitch consigliato", minHeight: "min-h-44" },
  { key: "suggested_offer", label: "Proposta economica suggerita", minHeight: "min-h-44" }
];

function draftFromRow(row: CallPrep): CallPrepDraft {
  return {
    context: row.context || "",
    probable_needs: row.probable_needs || "",
    expected_objections: row.expected_objections || "",
    questions_to_ask: row.questions_to_ask || "",
    recommended_pitch: row.recommended_pitch || "",
    suggested_offer: row.suggested_offer || ""
  };
}

function prepText(row: CallPrepDraft) {
  return fields.map((field) => `${field.label}\n${row[field.key] || "n/d"}`).join("\n\n");
}

export default function CallPrepPage() {
  const [rows, setRows] = useState<CallPrep[]>([]);
  const [drafts, setDrafts] = useState<Record<number, CallPrepDraft>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const data = await api<{ call_preps: CallPrep[] }>("/api/call-prep");
    setRows(data.call_preps);
    setDrafts(Object.fromEntries(data.call_preps.map((row) => [row.id, draftFromRow(row)])));
  }

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);

  const totals = useMemo(
    () => ({
      booked: rows.length,
      ready: rows.filter((row) => row.call_prep_id).length,
      missing: rows.filter((row) => !row.call_prep_id).length
    }),
    [rows]
  );

  async function generate(row: CallPrep, force = false) {
    setBusy(`generate-${row.id}`);
    setNotice("");
    try {
      await api("/api/call-prep", {
        method: "POST",
        body: JSON.stringify({ leadId: row.id, force })
      });
      setNotice(force ? "Call prep rigenerata." : "Call prep generata.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore generazione call prep");
    } finally {
      setBusy(null);
    }
  }

  async function save(row: CallPrep) {
    setBusy(`save-${row.id}`);
    setNotice("");
    try {
      await api("/api/call-prep", {
        method: "PATCH",
        body: JSON.stringify({ leadId: row.id, ...drafts[row.id] })
      });
      setNotice("Call prep salvata.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore salvataggio call prep");
    } finally {
      setBusy(null);
    }
  }

  async function copy(row: CallPrep) {
    await navigator.clipboard.writeText(prepText(drafts[row.id] || emptyDraft));
    setNotice("Scheda call prep copiata.");
  }

  return (
    <main>
      <PageTitle title="Call Prep" subtitle="Schede operative per lead con call fissata: contesto, bisogni, obiezioni, domande, pitch e proposta." />

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <div className="mb-5 grid gap-3 md:grid-cols-3">
        <Panel>
          <div className="text-sm text-slate-400">Call fissate</div>
          <div className="mt-2 text-3xl font-semibold text-white">{totals.booked}</div>
        </Panel>
        <Panel>
          <div className="text-sm text-slate-400">Schede pronte</div>
          <div className="mt-2 text-3xl font-semibold text-white">{totals.ready}</div>
        </Panel>
        <Panel>
          <div className="text-sm text-slate-400">Da generare</div>
          <div className="mt-2 text-3xl font-semibold text-white">{totals.missing}</div>
        </Panel>
      </div>

      <div className="space-y-4">
        {rows.map((row) => {
          const draft = drafts[row.id] || emptyDraft;
          return (
            <Panel key={row.id}>
              <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-white">{row.company_name}</h2>
                    <Badge tone="good">call_booked</Badge>
                    <Badge>score {row.score}</Badge>
                    <Badge>{row.best_channel || "canale n/d"}</Badge>
                    {row.call_prep_id ? <Badge tone="good">prep pronta</Badge> : <Badge tone="warn">da generare</Badge>}
                  </div>
                  <div className="mt-2 text-sm leading-6 text-slate-300">
                    {row.sector || row.campaign_sector} · area target: {row.city || row.campaign_city}
                    {row.call_prep_updated_at ? <span> · aggiornata {formatDate(row.call_prep_updated_at)}</span> : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-400">
                    {row.website ? <a className="text-mint hover:text-mint/80" href={row.website} target="_blank" rel="noreferrer">website</a> : null}
                    {row.whatsapp ? <span>WhatsApp {formatItalianPhoneForDisplay(row.whatsapp)}</span> : null}
                    {row.email ? <span>{row.email}</span> : null}
                    {row.instagram ? <a className="text-mint hover:text-mint/80" href={row.instagram} target="_blank" rel="noreferrer">Instagram</a> : null}
                    <Link className="text-mint hover:text-mint/80" href={`/leads?status=call_booked`}>
                      vedi in Leads
                    </Link>
                  </div>
                  <ScoreBreakdownView value={row.score_breakdown} />
                </div>
                <div className="flex flex-wrap gap-2">
                  {!row.call_prep_id ? (
                    <Button disabled={busy !== null} onClick={() => generate(row)}>
                      Genera call prep
                    </Button>
                  ) : (
                    <Button variant="secondary" disabled={busy !== null} onClick={() => generate(row, true)}>
                      Rigenera
                    </Button>
                  )}
                  <Button variant="secondary" disabled={busy !== null || !row.call_prep_id} onClick={() => save(row)}>
                    Salva
                  </Button>
                  <Button variant="secondary" disabled={!row.call_prep_id} onClick={() => copy(row)}>
                    Copia scheda
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 xl:grid-cols-2">
                {fields.map((field) => (
                  <Field key={field.key} label={field.label}>
                    <textarea
                      className={`${inputClass} ${field.minHeight} leading-6`}
                      value={draft[field.key]}
                      onChange={(event) =>
                        setDrafts({
                          ...drafts,
                          [row.id]: {
                            ...draft,
                            [field.key]: event.target.value
                          }
                        })
                      }
                      placeholder={row.call_prep_id ? "" : "Genera la scheda per compilare questo campo."}
                    />
                  </Field>
                ))}
              </div>
            </Panel>
          );
        })}
        {!rows.length ? <Panel className="text-sm text-slate-400">Nessun lead con status call_booked.</Panel> : null}
      </div>
    </main>
  );
}
