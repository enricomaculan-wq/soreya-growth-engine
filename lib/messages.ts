import type { CampaignRow, LeadRow } from "./db";
import { normalizeMessageVariantId, type MessageVariantId } from "./message-variants";
import { ollamaJson, ollamaModelFor } from "./ollama";
import { scoreLead } from "./scoring";
import { limitWithSignature, normalizeSignature, removeForbiddenPhrases, stripKnownSignatures } from "./signature";
import { asText } from "./text";

export type GeneratedMessages = {
  whatsapp_message: string;
  email_subject: string;
  email_message: string;
  instagram_message: string;
  followup_message: string;
};

export type GenerateMessagesOptions = {
  channel?: string;
};

type OutboundChannel = "whatsapp" | "email" | "instagram";

export type ReplySuggestion = {
  category: string;
  priority: "low" | "normal" | "high";
  suggested_action: string;
  prepared_reply: string;
};

const replyClassificationCategories = new Set(["interested", "asked_info", "wants_call", "follow_up_later", "not_interested", "wrong_contact", "unclear"]);

export const standardWhatsappOutboundTemplate = `Buongiorno, vi contatto per Soreya.

Soreya aiuta a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla la disponibilità del calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

export const standardInstagramOutboundTemplate = `Buongiorno, vi contatto per Soreya.

Soreya aiuta a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla la disponibilità del calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

export const standardEmailOutboundTemplate = `Buongiorno,

vi contatto per Soreya.

Soreya aiuta attività come la vostra a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla la disponibilità del calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const missedRequestsWhatsappTemplate = `Buongiorno, vi contatto per Soreya.

Quante richieste di appuntamento, disponibilità o cambi orario vi arrivano quando siete già in cabina o in visita?

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const missedRequestsInstagramTemplate = `Buongiorno, vi contatto per Soreya.

Quante richieste di appuntamento o disponibilità vi arrivano quando siete occupati?

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const missedRequestsEmailTemplate = `Buongiorno,

vi contatto per Soreya.

Quante richieste di appuntamento, disponibilità o cambi orario gestite ogni giorno tra messaggi, telefonate e email?

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const operationalWorkloadWhatsappTemplate = `Buongiorno, vi contatto per Soreya.

Quanto tempo perdete ogni giorno a rispondere ai messaggi dei clienti e a pensare cosa scrivere?

Soreya riduce quel lavoro: legge la richiesta, controlla il calendario e propone date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const operationalWorkloadInstagramTemplate = `Buongiorno, vi contatto per Soreya.

Quanto tempo perdete ogni giorno a rispondere ai messaggi dei clienti?

Soreya prepara risposte con date e orari dal calendario, così non dovete riscriverle ogni volta.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const operationalWorkloadEmailTemplate = `Buongiorno,

vi contatto per Soreya.

Quanto tempo del team finisce ogni giorno a rispondere ai messaggi dei clienti e a cercare disponibilità in calendario?

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

const requiredMainBodyEnding = `Posso mandarvi due informazioni rapide?`;

const requiredEmailBodyEnding = `Posso mandarvi due informazioni rapide?`;

const requiredMainFullEnding = normalizeSignature(requiredMainBodyEnding);
const requiredEmailFullEnding = normalizeSignature(requiredEmailBodyEnding);

export const standardFollowupOutboundTemplate = `Buongiorno,

mi permetto un breve seguito al messaggio su Soreya.

Soreya aiuta a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

function templatesForVariant(variantId: string | null | undefined) {
  const normalized = normalizeMessageVariantId(variantId);
  if (normalized === "missed_requests") {
    return {
      variantId: normalized,
      whatsapp: missedRequestsWhatsappTemplate,
      instagram: missedRequestsInstagramTemplate,
      email: missedRequestsEmailTemplate,
      subject: "Meno tempo sulle risposte ai clienti"
    };
  }
  if (normalized === "operational_workload") {
    return {
      variantId: normalized,
      whatsapp: operationalWorkloadWhatsappTemplate,
      instagram: operationalWorkloadInstagramTemplate,
      email: operationalWorkloadEmailTemplate,
      subject: "Meno tempo sui messaggi clienti"
    };
  }
  return {
    variantId: normalized,
    whatsapp: standardWhatsappOutboundTemplate,
    instagram: standardInstagramOutboundTemplate,
    email: standardEmailOutboundTemplate,
    subject: "Risposte clienti più rapide"
  };
}

function normalizeOutboundChannel(value?: string | null): OutboundChannel {
  if (value === "email" || value === "instagram") return value;
  return "whatsapp";
}

function followupTemplatesForVariant(variantId: string | null | undefined, channel: OutboundChannel) {
  const normalized = normalizeMessageVariantId(variantId);
  if (normalized === "missed_requests") {
    if (channel === "email") {
      return `Buongiorno,

mi permetto un breve seguito al messaggio su Soreya.

Per attività come la vostra spesso le richieste di appuntamento e disponibilità si accumulano nei momenti più pieni.

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;
    }
    return `Buongiorno,

mi permetto un breve seguito al messaggio su Soreya.

Quante richieste di appuntamento o disponibilità gestite quando siete già occupati?

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;
  }
  if (normalized === "operational_workload") {
    return `Buongiorno,

mi permetto un breve seguito al messaggio su Soreya.

Quanto tempo del team finisce ogni giorno a rispondere ai messaggi dei clienti?

Soreya legge la richiesta, controlla il calendario e prepara risposte con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;
  }
  return standardFollowupOutboundTemplate;
}

function mergeHookIntoTemplate(template: string, hook: string) {
  const trimmedHook = hook.trim();
  if (!trimmedHook) return template;
  const paragraphs = template.split("\n\n");
  if (paragraphs.length <= 1) return `${template}\n\n${trimmedHook}`;
  return [paragraphs[0], trimmedHook, ...paragraphs.slice(1)].join("\n\n");
}

function validatePersonalizedHook(hook: string, companyName: string) {
  const trimmed = hook.trim();
  if (!trimmed) return false;
  if (trimmed.length > 220) return false;
  if (!validateOutboundMessage(trimmed, companyName)) return false;
  if (looksLikeCustomerCare(trimmed)) return false;
  if (/posso mandarvi due informazioni rapide/i.test(trimmed)) return false;
  return /[.!?]$/.test(trimmed);
}

async function generatePersonalizedHook(
  lead: LeadRow,
  campaign: CampaignRow | null | undefined,
  variantId: MessageVariantId,
  channel: OutboundChannel
) {
  const sector = lead.sector || campaign?.sector || "";
  const city = lead.city || campaign?.city || "";
  const publicText = (lead.public_text || "").slice(0, 400);
  const variantTheme =
    variantId === "missed_requests"
      ? "richieste di appuntamento, disponibilità e cambi orario"
      : variantId === "operational_workload"
        ? "tempo speso a scrivere risposte ai clienti"
        : "messaggi clienti, calendario e risposte pronte";

  const prompt = `Scrivi 1 o 2 frasi brevi in italiano per un messaggio outbound B2B da Soreya System.
Destinatario: titolare o team di ${lead.company_name}${sector ? ` (${sector})` : ""}${city ? `, ${city}` : ""}.
Tema messaggio: ${variantTheme}.
Canale: ${channel}.

Regole:
- Massimo 2 frasi, massimo 180 caratteri totali
- Tono umano, semplice, professionale
- Personalizza leggermente usando settore o un dettaglio dal testo pubblico se utile
- NON salutare: c'è già "Buongiorno" nel messaggio
- NON nominare il lead come se fossimo loro
- NON proporre trattamenti o confermare appuntamenti
- NON usare: demo, rivoluzionario, automatizzato, abbiamo aiutato molte aziende
- NON chiudere con "Posso mandarvi due informazioni rapide?"
- Usa "attività come la vostra" o riferimenti al settore solo se naturale

Testo pubblico lead:
${publicText || "(non disponibile)"}

Rispondi solo JSON:
{"hook":"..."}`;

  try {
    const parsed = await ollamaJson<{ hook?: string }>(prompt, {
      timeoutMs: 8000,
      temperature: 0.35,
      model: ollamaModelFor("fast")
    });
    const hook = typeof parsed?.hook === "string" ? parsed.hook.trim() : "";
    return validatePersonalizedHook(hook, lead.company_name) ? hook : null;
  } catch {
    return null;
  }
}

function escapeRegExp(value: string) {
  return asText(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeForValidation(value: string) {
  return asText(value)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[’']/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizedCompanyPattern(companyName: string) {
  const normalized = normalizeForValidation(companyName);
  if (!normalized) return null;
  return normalized
    .split(" ")
    .filter((part) => part.length > 1)
    .map(escapeRegExp)
    .join("\\s+");
}

function looksLikeCustomerCare(text: string) {
  const normalized = normalizeForValidation(text);
  const customerCareSignals = [
    "confermare l appuntamento",
    "confermare appuntamento",
    "conferma appuntamento",
    "confermare il tuo appuntamento",
    "confermare la tua prenotazione",
    "la tua richiesta",
    "la tua prenotazione",
    "il tuo appuntamento",
    "il tuo trattamento",
    "i tuoi trattamenti",
    "trattamenti corpo mirati",
    "rispondici",
    "scriveteci",
    "speravamo di avervi gia contattato",
    "abbiamo gia parlato",
    "volevamo assicurarci che aveste ricevuto",
    "vi invitiamo a contattarci",
    "ti aiuteremo a trovare il momento migliore",
    "scegli l orario",
    "quando preferisci venire",
    "ti aspettiamo",
    "abbiamo ricevuto la tua richiesta",
    "grazie per averci contattato",
    "per prenotare un trattamento",
    "prenota il tuo trattamento"
  ];

  return customerCareSignals.some((signal) => normalized.includes(signal));
}

function usesColdOrOvermarketedFormula(text: string) {
  const normalized = normalizeForValidation(text);
  const signals = [
    "puo capitare che qualcosa resti indietro",
    "qualcosa resti indietro",
    "nei momenti piu pieni",
    "mettere ordine",
    "richieste importanti",
    "naturalmente decidete sempre voi cosa inviare",
    "decidete sempre voi cosa inviare",
    "l ultima parola resta sempre",
    "conferma umana",
    "supervisione",
    "controllo finale",
    "senza perdere il controllo",
    "rivoluzionario",
    "innovativo",
    "automatizzato",
    "all in one",
    "potenziare",
    "ottimizzare",
    "scalare",
    "abbiamo aiutato molte aziende"
  ];
  return signals.some((signal) => normalized.includes(signal));
}

function hasConcreteSoreyaPitch(text: string) {
  const normalized = normalizeForValidation(text);
  const hasTimeSaving =
    normalized.includes("senza perdere tempo") ||
    normalized.includes("risparmia tempo") ||
    normalized.includes("risparmiare tempo") ||
    normalized.includes("meno tempo");
  const hasReplyWork =
    normalized.includes("cosa rispondere") ||
    normalized.includes("cosa scrivere") ||
    normalized.includes("prepara una risposta") ||
    normalized.includes("prepara la risposta") ||
    normalized.includes("risposta pronta") ||
    normalized.includes("risposte pronte");
  const hasCalendarWork =
    normalized.includes("calendario") &&
    (normalized.includes("date") ||
      normalized.includes("orari") ||
      normalized.includes("disponibilita") ||
      normalized.includes("appuntamenti") ||
      normalized.includes("visite"));
  const hasManualSend =
    (normalized.includes("controllare") || normalized.includes("rivedere")) &&
    normalized.includes("inviare");

  return (
    normalized.includes("messaggi") &&
    hasTimeSaving &&
    hasReplyWork &&
    hasCalendarWork &&
    hasManualSend
  );
}

function repeatsAiutaTooOften(text: string) {
  const matches = normalizeForValidation(text).match(/\baiuta\b/g);
  return (matches?.length || 0) > 1;
}

export function validateOutboundMessage(text: string, companyName: string) {
  const normalized = normalizeForValidation(text);
  const companyPattern = normalizedCompanyPattern(companyName);

  if (!normalized) return false;
  if (looksLikeCustomerCare(text)) return false;
  if (usesColdOrOvermarketedFormula(text)) return false;
  if (repeatsAiutaTooOften(text)) return false;
  if (normalized.includes("ciao siamo")) return false;
  if (normalized.includes("siamo il centro") || normalized.includes("siamo un centro")) return false;
  if (normalized.includes("siamo la clinica") || normalized.includes("siamo lo studio") || normalized.includes("siamo uno studio")) return false;
  if (normalized.includes("siamo estetica") || normalized.includes("siamo centro estetico")) return false;

  if (companyPattern) {
    const companyRegex = new RegExp(`\\bsiamo\\s+(?:il\\s+|lo\\s+|la\\s+|l\\s+|un\\s+|una\\s+)?${companyPattern}\\b`, "i");
    if (companyRegex.test(normalized)) return false;
  }

  return true;
}

export function validateSendableDraftMessage(text: string | null | undefined, companyName: string | null | undefined) {
  const normalized = normalizeForValidation(asText(text));
  const companyPattern = normalizedCompanyPattern(asText(companyName));

  if (!normalized) return false;
  if (looksLikeCustomerCare(asText(text))) return false;
  if (normalized.includes("ciao siamo")) return false;
  if (normalized.includes("siamo il centro") || normalized.includes("siamo un centro")) return false;
  if (normalized.includes("siamo la clinica") || normalized.includes("siamo lo studio") || normalized.includes("siamo uno studio")) return false;
  if (normalized.includes("siamo estetica") || normalized.includes("siamo centro estetico")) return false;
  if (normalized.includes("invia automaticamente") || normalized.includes("invio automatico")) return false;
  if (normalized.includes("modifica appuntamenti da solo") || normalized.includes("modifica automaticamente")) return false;

  if (companyPattern) {
    const companyRegex = new RegExp(`\\bsiamo\\s+(?:il\\s+|lo\\s+|la\\s+|l\\s+|un\\s+|una\\s+)?${companyPattern}\\b`, "i");
    if (companyRegex.test(normalized)) return false;
  }

  return true;
}

function requiredEndingForChannel(channel?: "whatsapp" | "email" | "instagram") {
  return channel === "email" ? requiredEmailBodyEnding : requiredMainBodyEnding;
}

function requiredFullEndingForChannel(channel?: "whatsapp" | "email" | "instagram") {
  return channel === "email" ? requiredEmailFullEnding : requiredMainFullEnding;
}

function hasRequiredMainEnding(text: string, channel?: "whatsapp" | "email" | "instagram") {
  return stripKnownSignatures(text).trim().endsWith(requiredEndingForChannel(channel));
}

function hasRequiredChannelFocus(text: string, channel: "whatsapp" | "email" | "instagram") {
  const normalized = normalizeForValidation(text);
  if (channel === "whatsapp") {
    return normalized.includes("messaggi") && (normalized.includes("calendario") || normalized.includes("appuntamenti"));
  }
  if (channel === "instagram") {
    return normalized.includes("messaggi") && (normalized.includes("calendario") || normalized.includes("appuntamenti"));
  }
  return normalized.includes("messaggi") && normalized.includes("calendario");
}

function safeOutboundMessage(
  text: string | undefined,
  companyName: string,
  fallback: string,
  maxLength: number,
  options: { requireMainEnding?: boolean; channel?: "whatsapp" | "email" | "instagram" } = {}
) {
  const candidate = text || fallback;
  const hasSafeOpening = /^Buongiorno,?(?:\s+|\r?\n|$)/.test(candidate);
  const hasParagraphs = candidate.includes("\n\n");
  const hasSafeEnding = !options.requireMainEnding || hasRequiredMainEnding(candidate, options.channel);
  const hasSafeChannelFocus = !options.channel || hasRequiredChannelFocus(candidate, options.channel);
  const hasConcretePitch = hasConcreteSoreyaPitch(candidate);
  const safeText =
    validateOutboundMessage(candidate, companyName) && hasSafeOpening && hasParagraphs && hasSafeEnding && hasSafeChannelFocus && hasConcretePitch
      ? candidate
      : fallback;
  const limited = limitWithSignature(safeText, maxLength);

  if (options.requireMainEnding && !limited.endsWith(requiredFullEndingForChannel(options.channel))) {
    return limitWithSignature(fallback, maxLength);
  }

  return limited;
}

function safeOutboundSubject(subject: string | undefined, companyName: string, fallbackSubject: string) {
  const fallback = fallbackSubject;
  const candidate = removeForbiddenPhrases(subject || fallback).slice(0, 120);
  if (!candidate || !validateOutboundMessage(candidate, companyName)) return fallback;
  return candidate;
}

function sanitizeMessages(
  messages: Partial<GeneratedMessages>,
  companyName: string,
  variantId?: string | null,
  options: { primaryChannel?: OutboundChannel; hook?: string | null } = {}
): GeneratedMessages {
  const templates = templatesForVariant(variantId);
  const primaryChannel = options.primaryChannel || "whatsapp";
  const hook = options.hook || null;

  const buildForChannel = (ch: OutboundChannel, template: string, maxLength: number, raw?: string) => {
    const withHook = ch === primaryChannel && hook ? mergeHookIntoTemplate(template, hook) : template;
    return safeOutboundMessage(raw || withHook, companyName, withHook, maxLength, {
      requireMainEnding: true,
      channel: ch
    });
  };

  const whatsapp = buildForChannel("whatsapp", templates.whatsapp, 650, primaryChannel === "whatsapp" ? messages.whatsapp_message : undefined);
  const instagram = buildForChannel(
    "instagram",
    templates.instagram,
    650,
    primaryChannel === "instagram" ? messages.instagram_message || messages.whatsapp_message : undefined
  );
  const email = buildForChannel("email", templates.email, 1000, primaryChannel === "email" ? messages.email_message : undefined);
  const followupTemplate = followupTemplatesForVariant(variantId, primaryChannel);
  const followup = limitWithSignature(
    safeOutboundMessage(messages.followup_message, companyName, followupTemplate, 350, {
      requireMainEnding: true,
      channel: primaryChannel === "email" ? "email" : "whatsapp"
    }),
    350
  );

  return {
    whatsapp_message: whatsapp,
    email_subject: safeOutboundSubject(messages.email_subject, companyName, templates.subject),
    email_message: email,
    instagram_message: instagram,
    followup_message: followup
  };
}

export function fallbackMessages(variantId?: string | null): GeneratedMessages {
  return sanitizeMessages({}, "azienda", variantId);
}

function safePreparedReply(text: string | undefined, fallback: string) {
  const candidate = normalizeSignature(text || fallback);
  if (!candidate || usesColdOrOvermarketedFormula(candidate) || repeatsAiutaTooOften(candidate) || looksLikeCustomerCare(candidate)) {
    return limitWithSignature(fallback, 850);
  }
  return limitWithSignature(candidate, 850);
}

export async function generateMessagesForLead(
  lead: LeadRow,
  campaign?: CampaignRow | null,
  variantId?: MessageVariantId | string | null,
  options: GenerateMessagesOptions = {}
) {
  const templates = templatesForVariant(variantId);
  const scored = scoreLead(lead, campaign || undefined);
  const primaryChannel = normalizeOutboundChannel(options.channel || scored.bestChannel);
  const hook = await generatePersonalizedHook(lead, campaign, templates.variantId, primaryChannel);

  return sanitizeMessages({}, lead.company_name, templates.variantId, {
    primaryChannel,
    hook
  });
}

export function fallbackReply(incomingText: string): ReplySuggestion {
  const lowered = asText(incomingText).toLowerCase();
  let category = "unclear";
  let priority: ReplySuggestion["priority"] = "normal";
  let suggested_action = "Valuta la risposta e prepara un messaggio breve.";
  let reply = `Grazie per il riscontro.

Soreya aiuta a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.

Posso mandarvi due informazioni rapide?`;

  if (/(numero sbagliato|contatto sbagliato|persona sbagliata|non sono io|non siamo noi|avete sbagliato|sbagliato numero|contatto errato)/.test(lowered)) {
    category = "wrong_contact";
    priority = "low";
    suggested_action = "Segna il lead come contatto errato e non insistere.";
    reply = `Grazie per avermelo detto.

Segno il contatto come non corretto e non vi disturbo oltre.`;
  } else if (/(prezzo|costo|quanto|listino|tariff)/.test(lowered)) {
    category = "asked_info";
    suggested_action = "Rispondi con contesto e proponi una breve chiamata.";
    reply = `Grazie, ha senso partire dal contesto.

Il costo dipende da quanti messaggi, richieste di appuntamento e cambi orario gestite ogni giorno.

Soreya legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Possiamo sentirci brevemente per capire se può esservi utile?`;
  } else if (/(chiam|call|telefono|parlar|sentirci)/.test(lowered)) {
    category = "wants_call";
    priority = "high";
    suggested_action = "Proponi due finestre orarie e prepara la call.";
    reply = `Volentieri.

Possiamo sentirci per capire come gestite oggi messaggi dei clienti, appuntamenti e disponibilità.

Così vediamo se Soreya può farvi risparmiare tempo preparando risposte con date e orari già adatti.

Quale fascia oraria vi è più comoda?`;
  } else if (/(privacy|gdpr|dati)/.test(lowered)) {
    category = "asked_info";
    priority = "high";
    suggested_action = "Chiarisci il controllo manuale e approfondisci i vincoli privacy.";
    reply = `Domanda corretta.

Soreya legge la richiesta e prepara una risposta da controllare e inviare. Non invia messaggi e non modifica appuntamenti al posto vostro.

La gestione dei dati va configurata in base ai canali e alle procedure della vostra attività. Ha senso approfondire i vincoli principali?`;
  } else if (/(non interessa|no grazie|non siamo interessati)/.test(lowered)) {
    category = "not_interested";
    priority = "low";
    suggested_action = "Ringrazia e chiudi senza insistere.";
    reply = `Grazie per aver risposto.

Nessun problema, non vi disturbo oltre.`;
  } else if (/(più avanti|non ora|settimana|mese)/.test(lowered)) {
    category = "follow_up_later";
    suggested_action = "Segna follow-up futuro.";
    reply = `Capisco, grazie.

Vi ricontatto più avanti con un messaggio breve. L'idea resta semplice: meno tempo sui messaggi dei clienti e risposte pronte da controllare e inviare.`;
  } else if (/(come funziona|spiega|info|link|sito)/.test(lowered)) {
    category = "asked_info";
    priority = "high";
    suggested_action = "Invia spiegazione breve o link approvato.";
    reply = `Certo.

Soreya aiuta a gestire i messaggi dei clienti senza perdere tempo a pensare cosa rispondere.

Legge la richiesta, controlla il calendario e prepara una risposta con date e orari adatti.

Voi dovete solo controllare e inviare.`;
  } else if (/(interessa|interessante|ok|va bene|mandami|mandate|volentieri|sì|si grazie)/.test(lowered)) {
    category = "interested";
    priority = "high";
    suggested_action = "Invia due informazioni rapide e proponi il prossimo passo.";
  }

  return {
    category,
    priority,
    suggested_action,
    prepared_reply: normalizeSignature(reply)
  };
}

export async function classifyReplyWithOllama(lead: LeadRow, incomingText: string): Promise<ReplySuggestion> {
  const prompt = `Classifica questa risposta ricevuta per outreach Soreya.
Categorie ammesse:
interested, asked_info, wants_call, follow_up_later, not_interested, wrong_contact, unclear.

Genera anche una risposta pronta in italiano, breve, naturale e professionale.
Vincoli risposta pronta:
- tono umano, semplice, diretto e concreto
- frasi brevi, niente pressione
- comunica che Soreya riduce il tempo speso sui messaggi dei clienti
- comunica che Soreya legge la richiesta e prepara la risposta
- comunica che Soreya controlla il calendario e propone date e orari quando serve
- usa "voi dovete solo controllare e inviare" quando naturale
- usa "aiuta" al massimo una volta nello stesso messaggio
- non dire mai che Soreya invia automaticamente messaggi o modifica appuntamenti da solo
- evita formule fredde o rigide
- non usare queste espressioni: puo' capitare che qualcosa resti indietro, nei momenti piu' pieni, mettere ordine, richieste importanti, Naturalmente decidete sempre voi cosa inviare, conferma umana, supervisione, controllo finale, senza perdere il controllo, sto sviluppando, sto lavorando, demo, prototipo, rappresentante, sostituire, abbiamo aiutato molte aziende, ho sentito parlare, siamo un centro estetico, spero di poter aiutare, rivoluzionario, innovativo, automatizzato, all-in-one, potenziare, ottimizzare, scalare
- non usare nomi personali
- non aggiungere firma, slogan o tagline

Lead: ${lead.company_name}
Risposta ricevuta:
${incomingText}

Rispondi solo JSON:
{
  "category": "...",
  "priority": "low|normal|high",
  "suggested_action": "...",
  "prepared_reply": "..."
}`;

  const parsed = await ollamaJson<Partial<ReplySuggestion>>(prompt, {
    timeoutMs: 30000,
    temperature: 0.2,
    model: ollamaModelFor("general")
  });
  const fallback = fallbackReply(incomingText);
  const parsedCategory = typeof parsed?.category === "string" ? parsed.category : "";

  return {
    category: replyClassificationCategories.has(parsedCategory) ? parsedCategory : fallback.category,
    priority: parsed?.priority === "low" || parsed?.priority === "high" ? parsed.priority : fallback.priority,
    suggested_action: parsed?.suggested_action || fallback.suggested_action,
    prepared_reply: safePreparedReply(parsed?.prepared_reply, fallback.prepared_reply)
  };
}
