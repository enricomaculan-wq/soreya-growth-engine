import type { CallPrepRow, CampaignRow, LeadRow, ReplyRow } from "./db";
import { getDb, nowIso } from "./db";
import { ollamaJson, ollamaModelFor } from "./ollama";
import { asText as baseText } from "./text";
import { logLeadEvent } from "./timeline";

export type CallPrepDraft = {
  context: string;
  probable_needs: string;
  expected_objections: string;
  questions_to_ask: string;
  recommended_pitch: string;
  suggested_offer: string;
};

type LeadWithCampaign = LeadRow & {
  product: string;
  campaign_sector: string;
  campaign_city: string;
  campaign_min_score: number;
};

function asText(value: unknown) {
  if (Array.isArray(value)) return value.map((item) => baseText(item).trim()).filter(Boolean).join("\n");
  return baseText(value).trim();
}

function limit(value: string, max = 1400) {
  const text = baseText(value).replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
  if (!text) return "";
  return text.length > max ? `${text.slice(0, max - 1).trim()}...` : text;
}

function latestReplies(leadId: number) {
  return getDb()
    .prepare("SELECT * FROM replies WHERE lead_id = ? ORDER BY created_at DESC LIMIT 5")
    .all(leadId) as ReplyRow[];
}

function leadContext(lead: LeadWithCampaign, replies: ReplyRow[]) {
  const contactParts = [
    lead.website ? `website: ${lead.website}` : null,
    lead.whatsapp ? `whatsapp: ${lead.whatsapp}` : null,
    lead.email ? `email: ${lead.email}` : null,
    lead.instagram ? `instagram: ${lead.instagram}` : null
  ].filter(Boolean);
  const replySummary = replies
    .map((reply) => `${reply.category} (${reply.priority}): ${reply.incoming_text}`)
    .join("\n");

  return [
    `Lead: ${lead.company_name}`,
    `Settore/area target: ${lead.sector || lead.campaign_sector} · ${lead.city || lead.campaign_city}`,
    `Score: ${lead.score}/10 · canale: ${lead.best_channel || "n/d"}`,
    contactParts.length ? `Contatti: ${contactParts.join(" · ")}` : "Contatti diretti limitati.",
    lead.score_reason ? `Motivo score: ${lead.score_reason}` : null,
    lead.public_text ? `Testo pubblico: ${limit(lead.public_text, 700)}` : null,
    replySummary ? `Risposte recenti:\n${limit(replySummary, 900)}` : null
  ]
    .filter(Boolean)
    .join("\n");
}

function fallbackCallPrep(lead: LeadWithCampaign, campaign: CampaignRow | null, replies: ReplyRow[]): CallPrepDraft {
  const sector = lead.sector || campaign?.sector || "attività locale";
  const channel = lead.best_channel || "canale diretto";
  const hasReply = replies.length > 0;

  return {
    context: [
      `${lead.company_name} è un lead ${sector} nell'area target ${lead.city || campaign?.city || "area n/d"}.`,
      `Il lead è stato portato a call_booked dopo outreach su ${channel}.`,
      `Score attuale: ${lead.score}/10. ${lead.score_reason || ""}`,
      hasReply ? `Sono presenti risposte manuali registrate: usare la più recente come punto di partenza.` : "Non risultano risposte dettagliate oltre allo status call_booked."
    ].join("\n"),
    probable_needs: [
      "Ridurre il tempo speso sui messaggi dei clienti e sulle risposte da scrivere ogni giorno.",
      "Gestire richieste di appuntamento, disponibilità, cambi orario e follow-up con meno passaggi manuali.",
      "Avere risposte già preparate con date e orari adatti, da controllare e inviare."
    ].join("\n"),
    expected_objections: [
      "Timore che l'AI invii messaggi o modifichi appuntamenti al posto del team.",
      "Dubbi su privacy, accessi ai canali e gestione dei dati.",
      "Domanda sul costo rispetto al volume reale di richieste.",
      "Possibile obiezione: usano già strumenti, agenda o risposte rapide."
    ].join("\n"),
    questions_to_ask: [
      "Quante richieste di appuntamento ricevete ogni giorno dai canali principali?",
      "Su quali messaggi perdete più tempo a decidere cosa rispondere?",
      "Chi controlla oggi calendario, disponibilità, date e orari prima di rispondere?",
      "Quale canale crea più lavoro operativo: WhatsApp, Instagram o email?",
      "Cosa dovrebbe succedere perché Soreya fosse davvero utile nelle prime due settimane?"
    ].join("\n"),
    recommended_pitch: [
      "Partire dal problema reale: perdere tempo sui messaggi dei clienti e sul capire cosa rispondere.",
      "Dire che Soreya legge la richiesta, controlla il calendario e propone date e orari adatti.",
      "Spiegare che il team deve solo controllare e inviare.",
      "Usare esempi concreti: richiesta appuntamento, cambio orario, richiesta informazioni o visita da fissare."
    ].join("\n"),
    suggested_offer: [
      "Proporre una prima attivazione controllata su un canale prioritario, preferibilmente WhatsApp se disponibile.",
      "Suggerire una fase iniziale breve con poche richieste frequenti.",
      "Presentare il prezzo come investimento per risparmiare tempo e ridurre richieste perse; evitare promesse esagerate.",
      "Chiudere con prossimo passo semplice: mappare i canali, definire casi frequenti e preparare le prime bozze."
    ].join("\n")
  };
}

function sanitizeDraft(value: Partial<CallPrepDraft> | null | undefined, fallback: CallPrepDraft): CallPrepDraft {
  return {
    context: limit(asText(value?.context) || fallback.context),
    probable_needs: limit(asText(value?.probable_needs) || fallback.probable_needs),
    expected_objections: limit(asText(value?.expected_objections) || fallback.expected_objections),
    questions_to_ask: limit(asText(value?.questions_to_ask) || fallback.questions_to_ask),
    recommended_pitch: limit(asText(value?.recommended_pitch) || fallback.recommended_pitch),
    suggested_offer: limit(asText(value?.suggested_offer) || fallback.suggested_offer)
  };
}

export function getCallPrep(leadId: number) {
  return getDb().prepare("SELECT * FROM call_preps WHERE lead_id = ?").get(leadId) as CallPrepRow | undefined;
}

export function listCallPreps() {
  return getDb()
    .prepare(
      `SELECT leads.*, campaigns.product, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city,
              call_preps.id AS call_prep_id,
              call_preps.context,
              call_preps.probable_needs,
              call_preps.expected_objections,
              call_preps.questions_to_ask,
              call_preps.recommended_pitch,
              call_preps.suggested_offer,
              call_preps.status AS call_prep_status,
              call_preps.created_at AS call_prep_created_at,
              call_preps.updated_at AS call_prep_updated_at
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       LEFT JOIN call_preps ON call_preps.lead_id = leads.id
       WHERE leads.status = 'call_booked'
       ORDER BY leads.updated_at DESC, leads.score DESC`
    )
    .all();
}

export function upsertCallPrep(leadId: number, draft: CallPrepDraft) {
  const db = getDb();
  const now = nowIso();
  const existing = getCallPrep(leadId);

  if (existing) {
    db.prepare(
      `UPDATE call_preps
       SET context = ?, probable_needs = ?, expected_objections = ?, questions_to_ask = ?,
           recommended_pitch = ?, suggested_offer = ?, status = 'draft', updated_at = ?
       WHERE lead_id = ?`
    ).run(
      draft.context,
      draft.probable_needs,
      draft.expected_objections,
      draft.questions_to_ask,
      draft.recommended_pitch,
      draft.suggested_offer,
      now,
      leadId
    );
    logLeadEvent(leadId, "call_prep_generated", "Call prep aggiornata", "Scheda preparazione call rigenerata.", null, now);
    return getCallPrep(leadId)!;
  }

  const result = db
    .prepare(
      `INSERT INTO call_preps (
        lead_id, context, probable_needs, expected_objections, questions_to_ask,
        recommended_pitch, suggested_offer, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`
    )
    .run(
      leadId,
      draft.context,
      draft.probable_needs,
      draft.expected_objections,
      draft.questions_to_ask,
      draft.recommended_pitch,
      draft.suggested_offer,
      now,
      now
    );
  logLeadEvent(leadId, "call_prep_generated", "Call prep generata", "Scheda preparazione call creata.", { callPrepId: Number(result.lastInsertRowid) }, now);
  return getCallPrep(leadId)!;
}

export async function generateCallPrepForLead(leadId: number, force = false) {
  const db = getDb();
  const existing = getCallPrep(leadId);
  if (existing && !force) return existing;

  const lead = db
    .prepare(
      `SELECT leads.*, campaigns.product, campaigns.sector AS campaign_sector, campaigns.city AS campaign_city,
              campaigns.min_score AS campaign_min_score
       FROM leads
       JOIN campaigns ON campaigns.id = leads.campaign_id
       WHERE leads.id = ?`
    )
    .get(leadId) as LeadWithCampaign | undefined;
  if (!lead) throw new Error("Lead non trovato");

  const campaign = db.prepare("SELECT * FROM campaigns WHERE id = ?").get(lead.campaign_id) as CampaignRow | null;
  const replies = latestReplies(leadId);
  const fallback = fallbackCallPrep(lead, campaign, replies);

  const prompt = `Sei un sales assistant B2B per Soreya System.
Genera una scheda di preparazione call per presentare Soreya al lead.

Regole:
- Il destinatario è titolare/team/responsabile dell'azienda target.
- Parti dal problema reale: perdere tempo sui messaggi dei clienti e sul capire cosa rispondere.
- Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.
- Il team deve solo controllare e inviare.
- Non ripetere "aiuta" più volte nello stesso testo.
- Non dire mai che Soreya invia automaticamente messaggi o modifica appuntamenti da solo.
- Evita formule fredde o rigide.
- Tono umano, semplice, caldo e professionale.
- Niente linguaggio freddo, burocratico, troppo tecnico o da venditore aggressivo.
- Non usare: rivoluzionario, innovativo, automatizzato, all-in-one, potenziare, ottimizzare, scalare, demo, mettere ordine, richieste importanti, conferma umana, supervisione, controllo finale, senza perdere il controllo, abbiamo aiutato molte aziende.
- Sii concreto e utile per una call commerciale.
- Rispondi solo JSON valido con queste chiavi:
  context, probable_needs, expected_objections, questions_to_ask, recommended_pitch, suggested_offer
- Ogni campo può essere testo multi-riga breve.

Contesto lead:
${leadContext(lead, replies)}

Posizionamento Soreya:
Soreya aiuta attività locali a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.
Legge la richiesta, controlla la disponibilità del calendario e prepara una risposta con date e orari adatti.
Il team deve solo controllare e inviare.
Non invia messaggi e non modifica appuntamenti al posto del team.
Riduce lavoro ripetitivo sui canali.`;

  const generated = await ollamaJson<Partial<CallPrepDraft>>(prompt, {
    timeoutMs: 15000,
    temperature: 0.2,
    model: ollamaModelFor("general")
  });
  return upsertCallPrep(leadId, sanitizeDraft(generated, fallback));
}

export function updateCallPrep(leadId: number, draft: Partial<CallPrepDraft>) {
  const existing = getCallPrep(leadId);
  if (!existing) throw new Error("Call prep non trovata");
  const merged = sanitizeDraft({ ...existing, ...draft }, existing);
  return upsertCallPrep(leadId, merged);
}
