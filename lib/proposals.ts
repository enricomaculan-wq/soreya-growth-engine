import type { CallPrepRow, CampaignRow, LeadRow, ProposalRow, ReplyRow } from "./db";
import { getDb, nowIso } from "./db";
import { ollamaJson, ollamaModelFor } from "./ollama";
import { normalizeSignature } from "./signature";
import { asText as baseText } from "./text";
import { logLeadEvent } from "./timeline";

export type ProposalInput = {
  leadId: number;
  callNotes?: string | null;
  recommendedPlan?: string | null;
  needs?: string | null;
};

export type ProposalDraft = {
  proposal_email: string;
  needs_summary: string;
  setup_price: string;
  monthly_fee: string;
  next_steps: string;
  tone: string;
};

type LeadWithCampaign = LeadRow & {
  product: string;
  campaign_sector: string;
  campaign_city: string;
};

function clean(value: string | null | undefined) {
  return baseText(value).trim();
}

function limit(value: string, max = 2600) {
  const text = baseText(value).replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 1).trim()}...` : text;
}

function asText(value: unknown) {
  if (Array.isArray(value)) return value.map((item) => baseText(item).trim()).filter(Boolean).join("\n");
  return baseText(value).trim();
}

function priceForPlan(planValue: string | null | undefined, lead: LeadWithCampaign) {
  const plan = baseText(planValue).toLowerCase();
  const publicText = `${baseText(lead.public_text)} ${baseText(lead.score_reason)}`.toLowerCase();
  if (plan.includes("pro") || plan.includes("premium") || publicText.includes("più sedi") || publicText.includes("clinic")) {
    return { setup: "€990", monthly: "€490/mese", plan: clean(planValue) || "Soreya Pro" };
  }
  if (plan.includes("starter") || plan.includes("base") || plan.includes("light")) {
    return { setup: "€390", monthly: "€190/mese", plan: clean(planValue) || "Soreya Starter" };
  }
  return { setup: "€690", monthly: "€290/mese", plan: clean(planValue) || "Soreya Growth" };
}

function latestReplySummary(leadId: number) {
  const replies = getDb()
    .prepare("SELECT * FROM replies WHERE lead_id = ? ORDER BY created_at DESC LIMIT 3")
    .all(leadId) as ReplyRow[];
  return replies.map((reply) => `${reply.category} (${reply.priority}): ${reply.incoming_text}`).join("\n");
}

function leadContext(lead: LeadWithCampaign, campaign: CampaignRow | null, callPrep?: CallPrepRow | null, replies = "") {
  return [
    `Lead: ${lead.company_name}`,
    `Settore/area target: ${lead.sector || campaign?.sector || lead.campaign_sector} · ${lead.city || campaign?.city || lead.campaign_city}`,
    `Canale principale: ${lead.best_channel || "n/d"} · score ${lead.score}/10`,
    lead.email ? `Email: ${lead.email}` : null,
    lead.whatsapp ? `WhatsApp: ${lead.whatsapp}` : null,
    lead.website ? `Website: ${lead.website}` : null,
    lead.instagram ? `Instagram: ${lead.instagram}` : null,
    lead.score_reason ? `Score reason: ${lead.score_reason}` : null,
    callPrep?.probable_needs ? `Call prep - bisogni:\n${limit(callPrep.probable_needs, 700)}` : null,
    callPrep?.suggested_offer ? `Call prep - offerta suggerita:\n${limit(callPrep.suggested_offer, 700)}` : null,
    replies ? `Risposte recenti:\n${limit(replies, 700)}` : null
  ]
    .filter(Boolean)
    .join("\n");
}

function fallbackProposal(lead: LeadWithCampaign, input: ProposalInput): ProposalDraft {
  const prices = priceForPlan(input.recommendedPlan, lead);
  const needs = clean(input.needs) || "ridurre il tempo speso sui messaggi dei clienti, controllare disponibilità e preparare risposte con date e orari adatti.";
  const callNotes = clean(input.callNotes);
  const needsSummary = [
    `Dalle informazioni raccolte, ${lead.company_name} sembra avere bisogno di gestire con più semplicità le richieste che arrivano ogni giorno.`,
    `Priorità: ${needs}`,
    callNotes ? `Nota call: ${callNotes}` : null
  ]
    .filter(Boolean)
    .join("\n");
  const nextSteps = [
    "Confermare il canale prioritario da cui partire.",
    "Mappare 5-10 casi frequenti di richiesta o appuntamento.",
    "Preparare le prime risposte da rivedere insieme.",
    "Rivedere insieme i risultati dopo la prima fase di utilizzo."
  ].join("\n");

  return {
    proposal_email: normalizeSignature(`Buongiorno,

grazie per il tempo dedicato.

Vi riepilogo una proposta semplice per introdurre Soreya nel vostro lavoro quotidiano.

Esigenza emersa:
${needsSummary}

Piano consigliato:
${prices.plan}

Soreya aiuta attività come la vostra a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla la disponibilità del calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare. Soreya non invia messaggi e non modifica appuntamenti al posto vostro.

Proposta economica:
- Setup iniziale: ${prices.setup}
- Canone: ${prices.monthly}

Prossimi passaggi:
${nextSteps}

Se per voi va bene, il prossimo passo è definire il canale prioritario e preparare i primi casi reali da gestire.`),
    needs_summary: needsSummary,
    setup_price: prices.setup,
    monthly_fee: prices.monthly,
    next_steps: nextSteps,
    tone: "professionale"
  };
}

function sanitizeProposal(value: Partial<ProposalDraft> | null | undefined, fallback: ProposalDraft): ProposalDraft {
  const proposalEmail = normalizeSignature(limit(asText(value?.proposal_email) || fallback.proposal_email, 1600));
  return {
    proposal_email: proposalEmail,
    needs_summary: limit(asText(value?.needs_summary) || fallback.needs_summary, 1800),
    setup_price: limit(asText(value?.setup_price) || fallback.setup_price, 120),
    monthly_fee: limit(asText(value?.monthly_fee) || fallback.monthly_fee, 120),
    next_steps: limit(asText(value?.next_steps) || fallback.next_steps, 1400),
    tone: limit(asText(value?.tone) || fallback.tone || "professionale", 80)
  };
}

export function getProposal(leadId: number) {
  return getDb().prepare("SELECT * FROM proposals WHERE lead_id = ?").get(leadId) as ProposalRow | undefined;
}

export function listProposalLeads() {
  return getDb()
    .prepare(
      `SELECT leads.*, campaigns.product, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city,
              proposals.id AS proposal_id,
              proposals.call_notes,
              proposals.recommended_plan,
              proposals.needs_input,
              proposals.proposal_email,
              proposals.needs_summary,
              proposals.setup_price,
              proposals.monthly_fee,
              proposals.next_steps,
              proposals.tone,
              proposals.status AS proposal_status,
              proposals.created_at AS proposal_created_at,
              proposals.updated_at AS proposal_updated_at
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       LEFT JOIN proposals ON proposals.lead_id = leads.id
       WHERE leads.status IN ('call_booked', 'customer')
       ORDER BY leads.updated_at DESC, leads.score DESC`
    )
    .all();
}

function upsertProposal(leadId: number, input: ProposalInput, draft: ProposalDraft) {
  const db = getDb();
  const now = nowIso();
  const existing = getProposal(leadId);

  if (existing) {
    db.prepare(
      `UPDATE proposals
       SET call_notes = ?, recommended_plan = ?, needs_input = ?, proposal_email = ?, needs_summary = ?,
           setup_price = ?, monthly_fee = ?, next_steps = ?, tone = ?, status = 'draft', updated_at = ?
       WHERE lead_id = ?`
    ).run(
      clean(input.callNotes) || existing.call_notes,
      clean(input.recommendedPlan) || existing.recommended_plan,
      clean(input.needs) || existing.needs_input,
      draft.proposal_email,
      draft.needs_summary,
      draft.setup_price,
      draft.monthly_fee,
      draft.next_steps,
      draft.tone,
      now,
      leadId
    );
    logLeadEvent(leadId, "proposal_generated", "Proposta aggiornata", "Proposal email rigenerata.", null, now);
    return getProposal(leadId)!;
  }

  const result = db
    .prepare(
      `INSERT INTO proposals (
        lead_id, call_notes, recommended_plan, needs_input, proposal_email, needs_summary,
        setup_price, monthly_fee, next_steps, tone, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
    )
    .run(
      leadId,
      clean(input.callNotes) || null,
      clean(input.recommendedPlan) || null,
      clean(input.needs) || null,
      draft.proposal_email,
      draft.needs_summary,
      draft.setup_price,
      draft.monthly_fee,
      draft.next_steps,
      draft.tone,
      now,
      now
    );
  logLeadEvent(leadId, "proposal_generated", "Proposta generata", "Proposal email creata.", { proposalId: Number(result.lastInsertRowid) }, now);
  return getProposal(leadId)!;
}

export async function generateProposalForLead(input: ProposalInput, force = true) {
  const db = getDb();
  const existing = getProposal(input.leadId);
  if (existing && !force) return existing;

  const lead = db
    .prepare(
      `SELECT leads.*, campaigns.product, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE leads.id = ?`
    )
    .get(input.leadId) as LeadWithCampaign | undefined;
  if (!lead) throw new Error("Lead non trovato");

  const campaign = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(lead.campaign_id) as CampaignRow | null;
  const callPrep = db.prepare("SELECT * FROM call_preps WHERE lead_id = ?").get(lead.id) as CallPrepRow | undefined;
  const replies = latestReplySummary(lead.id);
  const fallback = fallbackProposal(lead, input);
  const prices = priceForPlan(input.recommendedPlan, lead);

  const prompt = `Sei un sales assistant B2B per Soreya System.
Devi generare una proposta email professionale per il lead dopo una call commerciale.

Regole:
- Destinatario: titolare/team/responsabile dell'azienda target.
- Tono umano, semplice, caldo e professionale.
- Frasi brevi e naturali.
- Niente linguaggio freddo, burocratico, troppo tecnico o da venditore aggressivo.
- Niente formule da marketing generico.
- Non promettere automazione completa.
- Usa come riferimento principale: "Soreya aiuta attività come la vostra a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere."
- Spiega in modo naturale che Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.
- Usa il concetto: il team deve solo controllare e inviare.
- Non ripetere "aiuta" più volte nello stesso testo.
- Evita formule fredde o rigide.
- Non dire mai che Soreya invia automaticamente messaggi o modifica appuntamenti da solo.
- Non usare queste parole o formule: puo' capitare che qualcosa resti indietro, nei momenti piu' pieni, mettere ordine, richieste importanti, Naturalmente decidete sempre voi cosa inviare, conferma umana, supervisione, controllo finale, senza perdere il controllo, rivoluzionario, innovativo, automatizzato, all-in-one, potenziare, ottimizzare, scalare, demo, abbiamo aiutato molte aziende.
- Rispondi solo JSON valido con queste chiavi:
  proposal_email, needs_summary, setup_price, monthly_fee, next_steps, tone
- proposal_email deve essere una email pronta da copiare.
- proposal_email deve restare breve: massimo 1200 caratteri.
- next_steps deve essere elenco breve multi-riga.
- Usa questi prezzi salvo diversa indicazione chiara nelle note:
  setup_price: ${prices.setup}
  monthly_fee: ${prices.monthly}
- Piano consigliato: ${prices.plan}

Input utente:
Note call:
${clean(input.callNotes) || "n/d"}

Piano consigliato:
${clean(input.recommendedPlan) || prices.plan}

Esigenze:
${clean(input.needs) || "n/d"}

Contesto:
${leadContext(lead, campaign, callPrep, replies)}

Posizionamento Soreya:
Soreya aiuta attività locali a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.
Legge la richiesta, controlla la disponibilità del calendario e prepara una risposta con date e orari adatti.
Il team deve solo controllare e inviare.
Non invia messaggi e non modifica appuntamenti al posto del team.`;

  const generated = await ollamaJson<Partial<ProposalDraft>>(prompt, {
    timeoutMs: 18000,
    temperature: 0.2,
    model: ollamaModelFor("general")
  });
  return upsertProposal(input.leadId, input, sanitizeProposal(generated, fallback));
}

export function updateProposal(leadId: number, draft: Partial<ProposalDraft & ProposalInput>) {
  const existing = getProposal(leadId);
  if (!existing) throw new Error("Proposta non trovata");
  const input: ProposalInput = {
    leadId,
    callNotes: "callNotes" in draft ? draft.callNotes : existing.call_notes,
    recommendedPlan: "recommendedPlan" in draft ? draft.recommendedPlan : existing.recommended_plan,
    needs: "needs" in draft ? draft.needs : existing.needs_input
  };
  return upsertProposal(
    leadId,
    input,
    sanitizeProposal(
      {
        proposal_email: draft.proposal_email ?? existing.proposal_email,
        needs_summary: draft.needs_summary ?? existing.needs_summary,
        setup_price: draft.setup_price ?? existing.setup_price,
        monthly_fee: draft.monthly_fee ?? existing.monthly_fee,
        next_steps: draft.next_steps ?? existing.next_steps,
        tone: draft.tone ?? existing.tone
      },
      existing
    )
  );
}
