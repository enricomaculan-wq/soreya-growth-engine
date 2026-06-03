export function asText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

export function compactWhitespace(value: unknown) {
  return asText(value).replace(/\s+/g, " ").trim();
}

