import { asText } from "./text";

function digitsOnly(value: string | null | undefined) {
  return asText(value).replace(/\D/g, "");
}

function italianLocalDigits(raw: string | null | undefined) {
  const digits = digitsOnly(raw);
  if (!digits) return "";
  if (digits.startsWith("0039")) return digits.slice(4);
  if (digits.startsWith("39")) return digits.slice(2);
  return digits;
}

export function normalizePhoneForWaMe(raw: string | null | undefined) {
  const local = italianLocalDigits(raw);
  if (!local) return "";
  if (/^[30]\d{5,}$/.test(local)) return `39${local}`;
  return "";
}

function chunkMobile(local: string) {
  if (local.length <= 3) return local;
  if (local.length <= 6) return `${local.slice(0, 3)} ${local.slice(3)}`;
  return `${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
}

function chunkFixedLine(local: string) {
  if (local.length <= 4) return local;
  if (local.length <= 7) return `${local.slice(0, 4)} ${local.slice(4)}`;
  return `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`;
}

export function formatItalianPhoneForDisplay(raw: string | null | undefined) {
  const normalized = normalizePhoneForWaMe(raw);
  if (!normalized) return asText(raw).trim();
  const local = normalized.slice(2);
  const readable = local.startsWith("3") ? chunkMobile(local) : chunkFixedLine(local);
  return `+39 ${readable}`.trim();
}
