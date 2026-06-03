import type { LeadRow, MessageRow } from "./db";
import {
  extractInstagramHandle,
  formatInstagramHandle,
  instagramIgMeUrl,
  instagramNativeInboxUrl,
  instagramNativeProfileUrl,
  instagramOutreachSteps,
  instagramWebInboxUrl,
  instagramWebProfileUrl
} from "./instagram-outreach";
import { normalizePhoneForWaMe } from "./phone";
import { isValidEmail, isValidInstagram, isValidWhatsapp } from "./scoring";
import { asText } from "./text";

export type OutreachOpenResult = {
  mode: "open" | "copy";
  url: string | null;
  fallbackUrl: string | null;
  message: string;
  contact: string | null;
  appHint: string | null;
  instagramHandle?: string | null;
  steps?: string[];
};

function whatsappWebUrl(phone: string, body: string) {
  const normalized = normalizePhoneForWaMe(phone);
  if (!normalized) return null;
  return `https://wa.me/${normalized}?text=${encodeURIComponent(asText(body))}`;
}

/** Opens WhatsApp desktop/mobile app (Mac/iOS). */
export function whatsappNativeUrl(phone: string, body: string) {
  const normalized = normalizePhoneForWaMe(phone);
  if (!normalized) return null;
  return `whatsapp://send?phone=${normalized}&text=${encodeURIComponent(asText(body))}`;
}

/** Opens Apple Mail / default mail client on Mac. */
export function mailtoUrl(email: string, subject: string | null, body: string) {
  const trimmed = asText(email).trim();
  if (!trimmed) return null;
  const parts: string[] = [];
  if (subject) parts.push(`subject=${encodeURIComponent(asText(subject))}`);
  if (body) parts.push(`body=${encodeURIComponent(asText(body))}`);
  const query = parts.join("&");
  return query ? `mailto:${trimmed}?${query}` : `mailto:${trimmed}`;
}

export function outlookUrl(email: string, subject: string | null, body: string) {
  const url = new URL("https://outlook.office.com/mail/deeplink/compose");
  url.searchParams.set("to", asText(email));
  url.searchParams.set("subject", asText(subject));
  url.searchParams.set("body", asText(body));
  return url.toString();
}

export function buildOutreachOpen(lead: LeadRow, message: MessageRow, channel: string): OutreachOpenResult {
  if (channel === "whatsapp") {
    const validWhatsapp = isValidWhatsapp(lead.whatsapp, lead.public_text) ? normalizePhoneForWaMe(lead.whatsapp) : null;
    const nativeUrl = validWhatsapp ? whatsappNativeUrl(validWhatsapp, message.body) : null;
    const webUrl = validWhatsapp ? whatsappWebUrl(validWhatsapp, message.body) : null;
    return {
      mode: nativeUrl ? "open" : "copy",
      url: nativeUrl,
      fallbackUrl: webUrl,
      message: message.body,
      contact: validWhatsapp,
      appHint: nativeUrl ? "WhatsApp (app Mac)" : null
    };
  }

  if (channel === "email") {
    const email = isValidEmail(lead.email) ? asText(lead.email).trim() : null;
    const nativeUrl = email ? mailtoUrl(email, message.subject, message.body) : null;
    const webUrl = email ? outlookUrl(email, message.subject, message.body) : null;
    return {
      mode: nativeUrl ? "open" : "copy",
      url: nativeUrl,
      fallbackUrl: webUrl,
      message: message.body,
      contact: email,
      appHint: nativeUrl ? "Mail (app Mac)" : null
    };
  }

  if (channel === "instagram") {
    const profileUrl = isValidInstagram(lead.instagram) ? lead.instagram : null;
    const handle = extractInstagramHandle(profileUrl || lead.instagram);
    if (!handle) {
      return {
        mode: "copy",
        url: null,
        fallbackUrl: null,
        message: message.body,
        contact: null,
        appHint: "Instagram: profilo non valido, incolla il messaggio manualmente."
      };
    }

    return {
      mode: "open",
      url: instagramNativeProfileUrl(handle),
      fallbackUrl: instagramWebProfileUrl(handle),
      message: message.body,
      contact: formatInstagramHandle(handle),
      appHint: "Instagram: messaggio copiato, profilo in apertura.",
      instagramHandle: handle,
      steps: instagramOutreachSteps(handle)
    };
  }

  return { mode: "copy", url: null, fallbackUrl: null, message: message.body, contact: null, appHint: null };
}

export function isNativeOutreachUrl(url: string | null | undefined) {
  return Boolean(url && /^(whatsapp:|mailto:|instagram:)/i.test(url));
}

export {
  extractInstagramHandle,
  formatInstagramHandle,
  instagramIgMeUrl,
  instagramNativeInboxUrl,
  instagramWebInboxUrl,
  instagramWebProfileUrl
};
