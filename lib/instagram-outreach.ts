import { asText } from "./text";

export function extractInstagramHandle(value: string | null | undefined): string | null {
  const raw = asText(value).trim();
  if (!raw) return null;
  if (raw.startsWith("@")) {
    const handle = raw.slice(1).split(/[/?#]/)[0];
    return /^[A-Za-z0-9_.]{3,30}$/.test(handle) ? handle : null;
  }
  if (/^[A-Za-z0-9_.]{3,30}$/.test(raw)) return raw;

  try {
    const url = raw.startsWith("http") ? new URL(raw) : new URL(`https://${raw}`);
    if (!url.hostname.includes("instagram.com")) return null;
    const segment = url.pathname.split("/").filter(Boolean)[0];
    if (!segment || ["p", "reel", "explore", "direct", "accounts", "stories"].includes(segment.toLowerCase())) return null;
    return /^[A-Za-z0-9_.]{3,30}$/.test(segment) ? segment : null;
  } catch {
    return null;
  }
}

export function formatInstagramHandle(value: string | null | undefined) {
  const handle = extractInstagramHandle(value);
  return handle ? `@${handle}` : asText(value) || "n/d";
}

/** Opens profile in Instagram app (iOS app on Mac or mobile). */
export function instagramNativeProfileUrl(handle: string) {
  return `instagram://user?username=${encodeURIComponent(handle)}`;
}

export function instagramNativeInboxUrl() {
  return "instagram://direct-inbox";
}

export function instagramWebProfileUrl(handle: string) {
  return `https://www.instagram.com/${encodeURIComponent(handle)}/`;
}

export function instagramWebInboxUrl() {
  return "https://www.instagram.com/direct/inbox/";
}

/** Meta click-to-message link; opens DM thread when available. */
export function instagramIgMeUrl(handle: string) {
  return `https://ig.me/m/${encodeURIComponent(handle)}`;
}

export function instagramOutreachSteps(handle: string) {
  return [
    `Messaggio copiato negli appunti.`,
    `Si apre il profilo di @${handle} (app o browser Instagram).`,
    `Clicca «Messaggio», incolla con ⌘V e invia.`,
    `Torna qui e conferma con «Sì, inviato».`
  ];
}
