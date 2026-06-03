import type { CampaignRow } from "../db";
import { consumeSerpQuery } from "../serp-budget";
import { asText } from "../text";
import { getLocalityCoordinates } from "./geocode-cache";
import type { DiscoveredLead } from "./types";
import { leadFromLocalPlace } from "./lead-mapping";

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  nationalPhoneNumber?: string;
  websiteUri?: string;
  googleMapsUri?: string;
  types?: string[];
};

type GooglePlacesSearchResponse = {
  places?: GooglePlace[];
  error?: { message?: string; status?: string };
};

function discoveryRadiusMeters() {
  return Math.max(3000, Number(process.env.PLACES_SEARCH_RADIUS_M || 12) * 1000);
}

function maxResultCount(deep: boolean) {
  const configured = Number(process.env.PLACES_MAX_RESULT_COUNT || 20);
  const fallback = deep ? 20 : 20;
  return Math.min(Math.max(configured, 1), deep ? 20 : 20) || fallback;
}

export function googleMapsApiKey() {
  return asText(process.env.GOOGLE_MAPS_API_KEY || process.env.GOOGLE_PLACES_API_KEY);
}

export function discoveryProviderName() {
  return asText(process.env.DISCOVERY_PROVIDER || "places").toLowerCase();
}

export function serpEnrichmentEnabled() {
  const provider = discoveryProviderName();
  return provider === "serpapi" || provider === "hybrid";
}

export async function searchGooglePlaces(
  query: string,
  campaign: CampaignRow,
  locality: string,
  options: { deep?: boolean; timeoutMs?: number } = {}
) {
  const apiKey = googleMapsApiKey();
  if (!apiKey || !consumeSerpQuery()) return { places: [] as DiscoveredLead[], error: apiKey ? "budget_exhausted" : "missing_api_key" };

  const timeoutMs = options.timeoutMs ?? Number(process.env.PLACES_TIMEOUT_MS || 8000);
  if (timeoutMs <= 0) return { places: [] as DiscoveredLead[], error: "timeout" };

  const coordinates = await getLocalityCoordinates(locality, campaign.country || "Italia", apiKey, Math.min(timeoutMs, 5000));
  const body: Record<string, unknown> = {
    textQuery: query,
    languageCode: campaign.language || "it",
    regionCode: "IT",
    maxResultCount: maxResultCount(Boolean(options.deep))
  };

  if (coordinates) {
    body.locationBias = {
      circle: {
        center: { latitude: coordinates.latitude, longitude: coordinates.longitude },
        radius: discoveryRadiusMeters()
      }
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": apiKey,
        "X-Goog-FieldMask":
          "places.id,places.displayName,places.formattedAddress,places.nationalPhoneNumber,places.websiteUri,places.googleMapsUri,places.types"
      },
      body: JSON.stringify(body),
      signal: controller.signal
    });

    const payload = (await response.json()) as GooglePlacesSearchResponse;
    if (!response.ok) {
      return {
        places: [] as DiscoveredLead[],
        error: payload.error?.message || `places_http_${response.status}`
      };
    }

    const places = (payload.places || []).map((place) => leadFromLocalPlace(place, campaign, locality));
    return { places, error: null as string | null };
  } catch {
    return { places: [] as DiscoveredLead[], error: "places_request_failed" };
  } finally {
    clearTimeout(timeout);
  }
}
