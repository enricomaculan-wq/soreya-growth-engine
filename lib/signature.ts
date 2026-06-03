import { asText } from "./text";

export const officialSignature = "";

export const forbiddenMessagePhrases = [
  "sto sviluppando",
  "sto lavorando",
  "demo",
  "prototipo",
  "conferma umana",
  "supervisione",
  "controllo finale",
  "rivoluzionario",
  "rivoluzionaria",
  "innovativo",
  "innovativa",
  "automatizzato",
  "automatizzata",
  "automatizzati",
  "automatizzate",
  "automazione completa",
  "all-in-one",
  "soluzione all-in-one",
  "potenziare",
  "potenzia",
  "potenziamo",
  "ottimizzare",
  "ottimizza",
  "ottimizziamo",
  "scalare",
  "scala su",
  "invia automaticamente",
  "invio automatico",
  "modifica automaticamente",
  "rappresentante",
  "sostituire",
  "abbiamo aiutato molte aziende",
  "ho sentito parlare",
  "siamo un centro estetico",
  "spero di poter aiutare",
  "confermare l'appuntamento",
  "confermare l’appuntamento",
  "può capitare che qualcosa resti indietro",
  "puo capitare che qualcosa resti indietro",
  "qualcosa resti indietro",
  "nei momenti più pieni",
  "nei momenti piu pieni",
  "mettere ordine",
  "richieste importanti",
  "Naturalmente decidete sempre voi cosa inviare",
  "naturalmente decidete sempre voi cosa inviare",
  "decidete sempre voi cosa inviare",
  "l'ultima parola resta sempre a voi",
  "l’ultima parola resta sempre a voi",
  "senza perdere il controllo",
  "la tua richiesta",
  "rispondici"
] as const;

function escapeRegExp(value: string) {
  return asText(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function stripKnownSignatures(input: string) {
  let text = asText(input).replace(/\r\n/g, "\n");

  text = text.replace(/Soreya System\s*\n?\s*Semplice\.\s*Sicuro\.\s*Soreya\./gi, "");
  text = text.replace(/Semplice\.\s*\n\s*Sicuro\.\s*\n\s*Soreya\./gi, "");
  text = text.replace(/^\s*Soreya System\s*$/gim, "");
  text = text.replace(/^\s*(Enrico Maculan|Enrico|Cordiali saluti,?|Cordiali saluti|Grazie,\s*Enrico|Grazie\s+Enrico)\s*$/gim, "");

  return text.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function removeForbiddenPhrases(input: string) {
  let text = asText(input);
  for (const phrase of forbiddenMessagePhrases) {
    text = text.replace(new RegExp(escapeRegExp(phrase), "gi"), "");
  }
  return text.replace(/[ \t]{2,}/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function normalizeSignature(input: string) {
  const body = removeForbiddenPhrases(stripKnownSignatures(input));
  return body;
}

export function limitWithSignature(input: string, maxLength: number) {
  const normalized = normalizeSignature(input);
  if (normalized.length <= maxLength) return normalized;

  const bodyBudget = Math.max(32, maxLength);
  let body = stripKnownSignatures(normalized).slice(0, bodyBudget).trimEnd();
  body = body.replace(/[,:;]$/, ".");
  return normalizeSignature(body);
}

export function findForbiddenPhrases(input: string) {
  const lowered = asText(input).toLowerCase();
  return forbiddenMessagePhrases.filter((phrase) => lowered.includes(phrase));
}
