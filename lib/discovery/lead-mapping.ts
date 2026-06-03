import type { CampaignRow } from "../db";
import { extractValidWhatsappFromText, isDirectWebsiteUrl, isValidEmail, isValidInstagram, isValidWhatsapp, normalizeItalianPhone } from "../scoring";
import { asText } from "../text";
import type { DiscoveredLead } from "./types";

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  types?: string[];
};

type SerpApiPlace = {
  title?: string;
  website?: string;
  phone?: string;
  address?: string;
  type?: string;
  types?: string[];
  links?: { website?: string };
};

function normalizeGooglePlaceId(value: string | null | undefined) {
  const text = asText(value).trim();
  if (!text) return null;
  return text.replace(/^places\//, "");
}

function firstEmail(text: string) {
  return asText(text).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || null;
}

function firstPhone(text: string) {
  return extractValidWhatsappFromText(asText(text));
}

function firstInstagram(text: string) {
  const safeText = asText(text);
  const url = safeText.match(/https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.]+\/?/i)?.[0];
  if (url) return url.replace(/\?.*$/, "");
  const handle = safeText.match(/(?:instagram|ig)\s*[:@]\s*([A-Za-z0-9_.]{3,30})/i)?.[1];
  return handle ? `https://instagram.com/${handle}` : null;
}

export function cleanCompanyName(value: string | undefined, fallback: string) {
  const text = (asText(value) || asText(fallback))
    .replace(/\s*[-|]\s*(Home|Contatti|Prenota.*|Instagram|Facebook).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return text || fallback;
}

export function leadFromLocalPlace(
  place: GooglePlace | SerpApiPlace,
  campaign: CampaignRow,
  locality?: string
): DiscoveredLead {
  const isGoogle = "displayName" in place;
  const title = isGoogle ? place.displayName?.text : place.title;
  const website = isGoogle ? place.websiteUri : place.website || place.links?.website || null;
  const phone = isGoogle ? place.nationalPhoneNumber : place.phone;
  const address = isGoogle ? place.formattedAddress : place.address;
  const types = isGoogle ? place.types : [place.type, ...(place.types || [])].filter(Boolean);
  const sourceUrl = isGoogle ? place.googleMapsUri || website : website;
  const publicText = [title, types?.join(", "), address, phone, website].filter(Boolean).join("\n");

  return {
    company_name: cleanCompanyName(title, campaign.sector),
    sector: campaign.sector,
    city: locality || campaign.city,
    country: campaign.country,
    website: isDirectWebsiteUrl(website) ? website || null : null,
    instagram: firstInstagram(publicText),
    whatsapp: firstPhone(publicText),
    email: firstEmail(publicText),
    source_url: sourceUrl || null,
    public_text: publicText,
    google_place_id: isGoogle ? normalizeGooglePlaceId(place.id) : null,
    source_kind: "local_place"
  };
}

export function sanitizeDiscoveredLead(lead: DiscoveredLead): DiscoveredLead {
  const instagram = isValidInstagram(lead.instagram) ? lead.instagram : isValidInstagram(lead.source_url) ? lead.source_url : null;
  const website = isDirectWebsiteUrl(lead.website) ? lead.website : isDirectWebsiteUrl(lead.source_url) ? lead.source_url : null;

  return {
    ...lead,
    website,
    instagram,
    whatsapp: isValidWhatsapp(lead.whatsapp, lead.public_text) ? normalizeItalianPhone(lead.whatsapp) : null,
    email: isValidEmail(lead.email) ? lead.email : null
  };
}
