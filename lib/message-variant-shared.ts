export const messageVariantIds = ["control_human_confirmation", "missed_requests", "operational_workload"] as const;

export type MessageVariantId = (typeof messageVariantIds)[number];

export type MessageVariant = {
  id: MessageVariantId;
  label: string;
  description: string;
};

export const messageVariants: MessageVariant[] = [
  {
    id: "control_human_confirmation",
    label: "Control: calendario",
    description: "Messaggio base centrato su messaggi clienti, calendario, date e orari."
  },
  {
    id: "missed_requests",
    label: "Appuntamenti",
    description: "Messaggio centrato su richieste di appuntamento, disponibilità e cambi orario."
  },
  {
    id: "operational_workload",
    label: "Tempo risparmiato",
    description: "Messaggio centrato sul tempo risparmiato nello scrivere risposte ai clienti."
  }
];

export function normalizeMessageVariantId(value: string | null | undefined): MessageVariantId {
  return messageVariantIds.includes(value as MessageVariantId) ? (value as MessageVariantId) : "control_human_confirmation";
}

export function variantLabel(value: string | null | undefined) {
  const normalized = normalizeMessageVariantId(value);
  return messageVariants.find((variant) => variant.id === normalized)?.label || normalized;
}
