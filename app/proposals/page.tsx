"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, Badge, Button, Field, formatDate, formatItalianPhoneForDisplay, inputClass, PageTitle, Panel, Proposal, ScoreBreakdownView } from "../ui";

type ProposalDraft = {
  callNotes: string;
  recommendedPlan: string;
  needs: string;
  proposal_email: string;
  needs_summary: string;
  setup_price: string;
  monthly_fee: string;
  next_steps: string;
  tone: string;
};

const emptyDraft: ProposalDraft = {
  callNotes: "",
  recommendedPlan: "Soreya Growth",
  needs: "",
  proposal_email: "",
  needs_summary: "",
  setup_price: "",
  monthly_fee: "",
  next_steps: "",
  tone: "professionale"
};

function draftFromRow(row: Proposal): ProposalDraft {
  return {
    callNotes: row.call_notes || "",
    recommendedPlan: row.recommended_plan || "Soreya Growth",
    needs: row.needs_input || "",
    proposal_email: row.proposal_email || "",
    needs_summary: row.needs_summary || "",
    setup_price: row.setup_price || "",
    monthly_fee: row.monthly_fee || "",
    next_steps: row.next_steps || "",
    tone: row.tone || "professionale"
  };
}

function outlookUrl(email: string, body: string) {
  const url = new URL("https://outlook.office.com/mail/deeplink/compose");
  url.searchParams.set("to", email);
  url.searchParams.set("subject", "Proposta Soreya System");
  url.searchParams.set("body", body);
  return url.toString();
}

function proposalText(draft: ProposalDraft) {
  return [
    `Email proposta\n${draft.proposal_email || "n/d"}`,
    `Riepilogo esigenze\n${draft.needs_summary || "n/d"}`,
    `Prezzo setup\n${draft.setup_price || "n/d"}`,
    `Canone\n${draft.monthly_fee || "n/d"}`,
    `Prossimi step\n${draft.next_steps || "n/d"}`,
    `Tono\n${draft.tone || "professionale"}`
  ].join("\n\n");
}

export default function ProposalsPage() {
  const [rows, setRows] = useState<Proposal[]>([]);
  const [drafts, setDrafts] = useState<Record<number, ProposalDraft>>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    const data = await api<{ proposals: Proposal[] }>("/api/proposals");
    setRows(data.proposals);
    setDrafts(Object.fromEntries(data.proposals.map((row) => [row.id, draftFromRow(row)])));
  }

  useEffect(() => {
    load().catch((error) => setNotice(error.message));
  }, []);

  const totals = useMemo(
    () => ({
      eligible: rows.length,
      ready: rows.filter((row) => row.proposal_id).length,
      missing: rows.filter((row) => !row.proposal_id).length
    }),
    [rows]
  );

  async function generate(row: Proposal) {
    const draft = drafts[row.id] || emptyDraft;
    setBusy(`generate-${row.id}`);
    setNotice("");
    try {
      await api("/api/proposals", {
        method: "POST",
        body: JSON.stringify({
          leadId: row.id,
          callNotes: draft.callNotes,
          recommendedPlan: draft.recommendedPlan,
          needs: draft.needs,
          force: true
        })
      });
      setNotice("Proposta generata.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore generazione proposta");
    } finally {
      setBusy(null);
    }
  }

  async function save(row: Proposal) {
    const draft = drafts[row.id] || emptyDraft;
    setBusy(`save-${row.id}`);
    setNotice("");
    try {
      await api("/api/proposals", {
        method: "PATCH",
        body: JSON.stringify({ leadId: row.id, ...draft })
      });
      setNotice("Proposta salvata.");
      await load();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore salvataggio proposta");
    } finally {
      setBusy(null);
    }
  }

  async function copy(row: Proposal) {
    await navigator.clipboard.writeText(proposalText(drafts[row.id] || emptyDraft));
    setNotice("Proposta copiata.");
  }

  async function openOutlook(row: Proposal) {
    const draft = drafts[row.id] || emptyDraft;
    if (!row.email) return setNotice("Email lead non disponibile: proposta copiata negli appunti.");
    await navigator.clipboard.writeText(draft.proposal_email || "");
    window.open(outlookUrl(row.email, draft.proposal_email || ""), "_blank", "noopener,noreferrer");
    setNotice("Outlook aperto con proposta precompilata. Nessun invio automatico.");
  }

  function updateDraft(rowId: number, patch: Partial<ProposalDraft>) {
    setDrafts({
      ...drafts,
      [rowId]: {
        ...(drafts[rowId] || emptyDraft),
        ...patch
      }
    });
  }

  return (
    <main>
      <PageTitle title="Proposal Generator" subtitle="Genera email proposta professionali da note call, piano consigliato ed esigenze emerse. Nessun invio automatico." />

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <div className="mb-5 grid gap-3 md:grid-cols-3">
        <Panel>
          <div className="text-sm text-slate-400">Lead eleggibili</div>
          <div className="mt-2 text-3xl font-semibold text-white">{totals.eligible}</div>
        </Panel>
        <Panel>
          <div className="text-sm text-slate-400">Proposte pronte</div>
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
                    <Badge tone="good">{row.status}</Badge>
                    <Badge>score {row.score}</Badge>
                    <Badge>{row.best_channel || "canale n/d"}</Badge>
                    {row.proposal_id ? <Badge tone="good">proposta pronta</Badge> : <Badge tone="warn">da generare</Badge>}
                  </div>
                  <div className="mt-2 text-sm leading-6 text-slate-300">
                    {row.sector || row.campaign_sector} · area target: {row.city || row.campaign_city}
                    {row.proposal_updated_at ? <span> · aggiornata {formatDate(row.proposal_updated_at)}</span> : null}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-400">
                    {row.email ? <span>{row.email}</span> : <span>email n/d</span>}
                    {row.whatsapp ? <span>WhatsApp {formatItalianPhoneForDisplay(row.whatsapp)}</span> : null}
                    {row.website ? <a className="text-mint hover:text-mint/80" href={row.website} target="_blank" rel="noreferrer">website</a> : null}
                    <Link className="text-mint hover:text-mint/80" href="/call-prep">
                      call prep
                    </Link>
                  </div>
                  <ScoreBreakdownView value={row.score_breakdown} />
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={busy !== null} onClick={() => generate(row)}>
                    {row.proposal_id ? "Rigenera proposta" : "Genera proposta"}
                  </Button>
                  <Button variant="secondary" disabled={busy !== null || !row.proposal_id} onClick={() => save(row)}>
                    Salva
                  </Button>
                  <Button variant="secondary" disabled={!row.proposal_id} onClick={() => copy(row)}>
                    Copia
                  </Button>
                  <Button variant="secondary" disabled={!row.proposal_id || !draft.proposal_email} onClick={() => openOutlook(row)}>
                    Apri Outlook
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 xl:grid-cols-3">
                <Field label="Note call">
                  <textarea
                    className={`${inputClass} min-h-40 leading-6`}
                    value={draft.callNotes}
                    onChange={(event) => updateDraft(row.id, { callNotes: event.target.value })}
                    placeholder="Incolla note call, obiettivi, vincoli, budget, decision maker."
                  />
                </Field>
                <Field label="Piano consigliato">
                  <select className={inputClass} value={draft.recommendedPlan} onChange={(event) => updateDraft(row.id, { recommendedPlan: event.target.value })}>
                    <option value="Soreya Starter">Soreya Starter</option>
                    <option value="Soreya Growth">Soreya Growth</option>
                    <option value="Soreya Pro">Soreya Pro</option>
                    <option value="Piano personalizzato">Piano personalizzato</option>
                  </select>
                </Field>
                <Field label="Eventuali esigenze">
                  <textarea
                    className={`${inputClass} min-h-40 leading-6`}
                    value={draft.needs}
                    onChange={(event) => updateDraft(row.id, { needs: event.target.value })}
                    placeholder="Esigenze emerse: WhatsApp, follow-up, agenda, privacy, team, urgenze."
                  />
                </Field>
              </div>

              <div className="mt-4 grid gap-3 xl:grid-cols-[1.2fr_0.8fr]">
                <Field label="Email proposta">
                  <textarea
                    className={`${inputClass} min-h-[520px] text-sm leading-6`}
                    value={draft.proposal_email}
                    onChange={(event) => updateDraft(row.id, { proposal_email: event.target.value })}
                    placeholder="Genera la proposta per compilare l'email."
                  />
                </Field>
                <div className="grid gap-3">
                  <Field label="Riepilogo esigenze">
                    <textarea
                      className={`${inputClass} min-h-40 leading-6`}
                      value={draft.needs_summary}
                      onChange={(event) => updateDraft(row.id, { needs_summary: event.target.value })}
                    />
                  </Field>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Prezzo setup">
                      <input className={inputClass} value={draft.setup_price} onChange={(event) => updateDraft(row.id, { setup_price: event.target.value })} />
                    </Field>
                    <Field label="Canone">
                      <input className={inputClass} value={draft.monthly_fee} onChange={(event) => updateDraft(row.id, { monthly_fee: event.target.value })} />
                    </Field>
                  </div>
                  <Field label="Prossimi step">
                    <textarea
                      className={`${inputClass} min-h-44 leading-6`}
                      value={draft.next_steps}
                      onChange={(event) => updateDraft(row.id, { next_steps: event.target.value })}
                    />
                  </Field>
                  <Field label="Tono">
                    <input className={inputClass} value={draft.tone} onChange={(event) => updateDraft(row.id, { tone: event.target.value })} />
                  </Field>
                </div>
              </div>
            </Panel>
          );
        })}
        {!rows.length ? <Panel className="text-sm text-slate-400">Nessun lead con call fissata o cliente. Segna un lead come call_booked per generare una proposta.</Panel> : null}
      </div>
    </main>
  );
}
