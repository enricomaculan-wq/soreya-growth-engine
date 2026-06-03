export type DiscoveredLead = {
  company_name: string;
  sector: string;
  city: string;
  country: string;
  website: string | null;
  instagram: string | null;
  whatsapp: string | null;
  email: string | null;
  source_url: string | null;
  public_text: string;
  google_place_id?: string | null;
  source_kind?: "local_place" | "organic" | "directory_extracted";
};

export type DiscoveryStats = {
  leadsFound: number;
  candidatesReturned: number;
  instagramOnlyLeads: number;
  enrichmentAttempted: number;
  whatsappFoundAfterEnrichment: number;
  emailFoundAfterEnrichment: number;
  finalLeadsSaved: number;
  queriesUsed?: number;
  provider?: string;
};

export type DiscoveryMode = "standard" | "deep";

export type DiscoveryOptions = {
  mode?: DiscoveryMode;
  queryRotationOffset?: number;
  /** Fase 1: salva lead Places senza crawl/Ollama inline; enrichment in backlog separato. */
  skipInlineEnrichment?: boolean;
};

export type DiscoveryRunMeta = {
  provider: string;
  queriesRun: number;
  providerWarning?: string | null;
};
