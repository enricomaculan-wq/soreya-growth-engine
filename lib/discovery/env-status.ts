import { discoveryProviderName, googleMapsApiKey, serpEnrichmentEnabled } from "./places-provider";

export function getDiscoveryEnvStatus() {
  return {
    provider: discoveryProviderName(),
    googleMapsKeyConfigured: Boolean(googleMapsApiKey()),
    serpApiKeyConfigured: Boolean(process.env.SERPAPI_API_KEY),
    serpEnrichmentEnabled: serpEnrichmentEnabled(),
    skipInlineEnrichment: process.env.DISCOVERY_SKIP_INLINE_ENRICHMENT !== "false",
    discoveryMaxMs: Number(process.env.DISCOVERY_MAX_MS || 180000),
    discoveryDeepMaxMs: Number(process.env.DISCOVERY_DEEP_MAX_MS || 3600000),
    maxQueriesPerRun: Number(process.env.DISCOVERY_MAX_QUERIES_PER_RUN || process.env.SERPAPI_MAX_QUERIES_PER_RUN || 40),
    pauseReadyCount: Number(process.env.DISCOVERY_PAUSE_READY_COUNT || 50),
    pauseTotalLeads: Number(process.env.DISCOVERY_PAUSE_TOTAL_LEADS || 80),
    priorityMaxLeads: Number(process.env.DISCOVERY_PRIORITY_MAX_LEADS || 20),
    placesMaxResultCount: Number(process.env.PLACES_MAX_RESULT_COUNT || 20),
    placesSearchRadiusM: Number(process.env.PLACES_SEARCH_RADIUS_M || 12)
  };
}
