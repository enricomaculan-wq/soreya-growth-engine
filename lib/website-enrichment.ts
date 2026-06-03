import { extractValidWhatsappFromText, isDirectWebsiteUrl, isValidEmail } from "./scoring";
import { asText } from "./text";

export type WebsiteContactFound = {
  website: string | null;
  email: string | null;
  whatsapp: string | null;
  public_text: string | null;
  source_url: string | null;
};

const CONTACT_PATHS = [
  "/contatti",
  "/contattaci",
  "/contact",
  "/contact-us",
  "/contacts",
  "/chi-siamo",
  "/about",
  "/about-us",
  "/prenota",
  "/prenotazioni"
];

const GENERIC_EMAIL_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.it",
  "hotmail.com",
  "hotmail.it",
  "outlook.com",
  "outlook.it",
  "live.com",
  "live.it",
  "icloud.com",
  "libero.it",
  "virgilio.it",
  "tin.it",
  "alice.it",
  "aruba.it",
  "pec.it"
]);

function normalizeFetchUrl(value: string) {
  const text = asText(value).trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!isDirectWebsiteUrl(url.toString())) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function decodeHtmlEntities(value: string) {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function stripHtml(html: string) {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function firstEmailInText(text: string, options: { allowGeneric?: boolean } = {}) {
  const matches = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  let genericFallback: string | null = null;
  for (const match of matches) {
    const email = match.toLowerCase();
    const domain = email.split("@")[1];
    if (!domain || !isValidEmail(email)) continue;
    if (GENERIC_EMAIL_DOMAINS.has(domain)) {
      if (options.allowGeneric && !genericFallback) genericFallback = email;
      continue;
    }
    return email;
  }
  return genericFallback;
}

function mailtoLinks(html: string) {
  const links: string[] = [];
  const pattern = /href\s*=\s*["']mailto:([^"'?>\s]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    links.push(decodeURIComponent(match[1]).trim());
  }
  return links;
}

function absoluteUrl(base: string, href: string) {
  try {
    return new URL(href, base).toString();
  } catch {
    return null;
  }
}

function contactLinksFromHtml(html: string, baseUrl: string) {
  const links = new Set<string>();
  const pattern = /href\s*=\s*["']([^"'#]+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const href = match[1].trim();
    if (!href || href.startsWith("javascript:") || href.startsWith("mailto:") || href.startsWith("tel:")) continue;
    const lower = href.toLowerCase();
    if (!/(contatt|contact|chi-siamo|about|prenot)/i.test(lower)) continue;
    const absolute = absoluteUrl(baseUrl, href);
    if (absolute && isDirectWebsiteUrl(absolute)) links.add(absolute);
  }
  return Array.from(links).sort((a, b) => contactLinkPriority(a) - contactLinkPriority(b));
}

function contactLinkPriority(url: string) {
  const lower = url.toLowerCase();
  if (/(contatt|contact)/i.test(lower)) return 1;
  if (/prenot/i.test(lower)) return 2;
  if (/(chi-siamo|about)/i.test(lower)) return 3;
  return 4;
}

function extractContactsFromHtml(html: string, sourceUrl: string, options: { allowGenericEmail?: boolean } = {}): WebsiteContactFound {
  const mailto = mailtoLinks(html).map((value) => value.toLowerCase()).find((value) => isValidEmail(value)) || null;
  const text = stripHtml(html);
  const email = mailto || firstEmailInText(text, { allowGeneric: options.allowGenericEmail });
  const whatsapp = extractValidWhatsappFromText(`${text}\n${html}`);
  return {
    website: sourceUrl,
    email,
    whatsapp,
    public_text: text.slice(0, 4000) || null,
    source_url: sourceUrl
  };
}

async function fetchHtml(url: string, timeoutMs: number) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "SoreyaGrowthEngine/1.0 (+contact-enrichment)"
      },
      signal: controller.signal,
      redirect: "follow"
    });
    if (!response.ok) return null;
    const contentType = response.headers.get("content-type") || "";
    if (!contentType.includes("text/html") && !contentType.includes("application/xhtml")) return null;
    return await response.text();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function mergeContactFound(base: WebsiteContactFound, found: WebsiteContactFound): WebsiteContactFound {
  return {
    website: base.website || found.website,
    email: base.email || found.email,
    whatsapp: base.whatsapp || found.whatsapp,
    public_text: [base.public_text, found.public_text].filter(Boolean).join("\n").slice(0, 6000) || null,
    source_url: base.source_url || found.source_url
  };
}

export async function enrichFromWebsite(
  websiteUrl: string,
  timeoutMs = 8000,
  options: { emailOnly?: boolean; allowGenericEmail?: boolean } = {}
): Promise<WebsiteContactFound> {
  const normalized = normalizeFetchUrl(websiteUrl);
  if (!normalized) {
    return { website: null, email: null, whatsapp: null, public_text: null, source_url: null };
  }

  let origin: URL;
  try {
    origin = new URL(normalized);
  } catch {
    return { website: null, email: null, whatsapp: null, public_text: null, source_url: null };
  }

  const perPageTimeout = Math.max(2500, Math.floor(timeoutMs / 4));
  let merged: WebsiteContactFound = {
    website: normalized,
    email: null,
    whatsapp: null,
    public_text: null,
    source_url: normalized
  };

  const urls = new Set<string>([normalized]);
  for (const path of CONTACT_PATHS) {
    try {
      urls.add(new URL(path, origin).toString());
    } catch {
      // ignore invalid path
    }
  }

  for (const url of urls) {
    if (merged.email && (options.emailOnly || merged.whatsapp)) break;
    const html = await fetchHtml(url, perPageTimeout);
    if (!html) continue;
    merged = mergeContactFound(merged, extractContactsFromHtml(html, url, { allowGenericEmail: options.allowGenericEmail }));
    if (!merged.email || (!options.emailOnly && !merged.whatsapp)) {
      for (const contactUrl of contactLinksFromHtml(html, url).slice(0, 5)) {
        if (merged.email && (options.emailOnly || merged.whatsapp)) break;
        const contactHtml = await fetchHtml(contactUrl, perPageTimeout);
        if (!contactHtml) continue;
        merged = mergeContactFound(
          merged,
          extractContactsFromHtml(contactHtml, contactUrl, { allowGenericEmail: options.allowGenericEmail })
        );
      }
    }
  }

  return merged;
}
