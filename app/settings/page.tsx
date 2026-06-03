"use client";

import { useCallback, useEffect, useState } from "react";
import { api, Badge, Button, Field, inputClass, PageTitle, Panel } from "../ui";

const products = ["soreya", "humansurface", "identityguard", "ads-sentinel", "creator-copilot"];
const forbidden = [
  "sto sviluppando",
  "sto lavorando",
  "demo",
  "prototipo",
  "conferma umana",
  "supervisione",
  "controllo finale",
  "rivoluzionario",
  "innovativo",
  "automatizzato",
  "all-in-one",
  "potenziare",
  "ottimizzare",
  "scalare",
  "rappresentante",
  "sostituire",
  "abbiamo aiutato molte aziende",
  "ho sentito parlare",
  "siamo un centro estetico",
  "spero di poter aiutare"
];

type NightlyStatus = {
  status: string;
  mode: string;
  campaignsProcessed: number;
  leadsFound: number;
  candidatesSaved: number;
  duplicatesMerged: number;
  readyToContact: number;
  draftsGenerated: number;
  queueItems: number;
  reportPath: string | null;
  warnings: string[];
  errors: string[];
  startedAt: string;
  finishedAt: string | null;
};

type DiscoveryEnv = {
  provider: string;
  googleMapsKeyConfigured: boolean;
  serpApiKeyConfigured: boolean;
  serpEnrichmentEnabled: boolean;
  skipInlineEnrichment: boolean;
  discoveryMaxMs: number;
  maxQueriesPerRun: number;
  pauseReadyCount: number;
  pauseTotalLeads: number;
  priorityMaxLeads: number;
};

export default function SettingsPage() {
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [nightly, setNightly] = useState<NightlyStatus | null>(null);
  const [discovery, setDiscovery] = useState<DiscoveryEnv | null>(null);
  const [settings, setSettings] = useState({
    auto_approve_min_score: 8,
    auto_reject_below_score: 6,
    prefer_whatsapp: true,
    max_daily_ready_per_campaign: 50,
    followup_after_days: 3,
    max_whatsapp_per_day: 25,
    max_email_per_day: 50,
    max_instagram_per_day: 20,
    cooldown_after_batch: 10
  });

  const loadSettings = useCallback(async () => {
    const data = await api<{ settings: typeof settings; discovery: DiscoveryEnv }>("/api/settings");
    setSettings(data.settings);
    setDiscovery(data.discovery);
  }, []);

  const loadNightly = useCallback(async () => {
    const data = await api<{ latest: NightlyStatus | null }>("/api/nightly");
    setNightly(data.latest);
  }, []);

  useEffect(() => {
    loadSettings().catch((error) => setNotice(error.message));
    loadNightly().catch((error) => setNotice(error.message));
  }, [loadNightly, loadSettings]);

  async function saveSettings() {
    setBusy(true);
    setNotice("");
    try {
      const data = await api<{ settings: typeof settings }>("/api/settings", {
        method: "PATCH",
        body: JSON.stringify(settings)
      });
      setSettings(data.settings);
      setNotice("Impostazioni salvate.");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore salvataggio impostazioni");
    } finally {
      setBusy(false);
    }
  }

  async function runNightly() {
    setBusy(true);
    setNotice("Scansione profonda avviata. Nessun messaggio viene inviato automaticamente.");
    try {
      const result = await api<{ status?: string; reportPath?: string }>("/api/nightly", { method: "POST", body: JSON.stringify({ mode: "deep" }) });
      setNotice(`Scansione profonda ${result.status || "completata"}.${result.reportPath ? ` Report: ${result.reportPath}` : ""}`);
      await loadNightly();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Errore routine");
      await loadNightly().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }

  const nightlyLabel =
    nightly?.status === "running"
      ? "Sta lavorando"
      : nightly?.status === "completed"
        ? "Completata"
        : nightly?.status === "completed_with_warnings"
          ? "Completata con avvisi"
          : nightly?.status === "failed"
            ? "Errore"
            : "Non eseguita";
  const nightlyTone: "neutral" | "good" | "warn" | "bad" =
    nightly?.status === "completed" ? "good" : nightly?.status === "running" || nightly?.status === "completed_with_warnings" ? "warn" : nightly ? "bad" : "neutral";

  return (
    <main>
      <PageTitle title="Settings" subtitle="Configurazione locale, prodotti supportati, firma e vincoli di sicurezza." />

      {notice ? <div className="mb-4 rounded-md border border-mint/20 bg-mint/10 p-3 text-sm text-mint">{notice}</div> : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Auto-approval</h2>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Auto approve min score">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={10}
                value={settings.auto_approve_min_score}
                onChange={(event) => setSettings({ ...settings, auto_approve_min_score: Number(event.target.value) })}
              />
            </Field>
            <Field label="Auto reject below score">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={10}
                value={settings.auto_reject_below_score}
                onChange={(event) => setSettings({ ...settings, auto_reject_below_score: Number(event.target.value) })}
              />
            </Field>
            <Field label="Max daily ready/campaign">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={500}
                value={settings.max_daily_ready_per_campaign}
                onChange={(event) => setSettings({ ...settings, max_daily_ready_per_campaign: Number(event.target.value) })}
              />
            </Field>
            <Field label="Follow-up after days">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={60}
                value={settings.followup_after_days}
                onChange={(event) => setSettings({ ...settings, followup_after_days: Number(event.target.value) })}
              />
            </Field>
            <Field label="Max WhatsApp/day">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={500}
                value={settings.max_whatsapp_per_day}
                onChange={(event) => setSettings({ ...settings, max_whatsapp_per_day: Number(event.target.value) })}
              />
            </Field>
            <Field label="Max email/day">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={1000}
                value={settings.max_email_per_day}
                onChange={(event) => setSettings({ ...settings, max_email_per_day: Number(event.target.value) })}
              />
            </Field>
            <Field label="Max Instagram/day">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={500}
                value={settings.max_instagram_per_day}
                onChange={(event) => setSettings({ ...settings, max_instagram_per_day: Number(event.target.value) })}
              />
            </Field>
            <Field label="Cooldown after batch">
              <input
                className={inputClass}
                type="number"
                min={1}
                max={100}
                value={settings.cooldown_after_batch}
                onChange={(event) => setSettings({ ...settings, cooldown_after_batch: Number(event.target.value) })}
              />
            </Field>
            <label className="flex items-center gap-3 rounded-md border border-white/10 bg-ink/70 px-3 py-3 text-sm text-slate-200 md:col-span-2">
              <input
                type="checkbox"
                checked={settings.prefer_whatsapp}
                onChange={(event) => setSettings({ ...settings, prefer_whatsapp: event.target.checked })}
              />
              Prefer WhatsApp quando disponibile
            </label>
          </div>
          <div className="mt-4">
            <Button disabled={busy} onClick={saveSettings}>
              Salva impostazioni
            </Button>
          </div>
        </Panel>

        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Discovery</h2>
          <div className="space-y-2 text-sm text-slate-300">
            <div className="flex flex-wrap items-center gap-2">
              <span>Provider attivo:</span>
              <Badge>{discovery?.provider || "places"}</Badge>
            </div>
            <div>Google Places API: {discovery?.googleMapsKeyConfigured ? "configurata" : "mancante"}</div>
            <div>SerpApi (fallback): {discovery?.serpApiKeyConfigured ? "presente" : "assente"}</div>
            <div>Enrichment Serp: {discovery?.serpEnrichmentEnabled ? "attivo" : "disattivo (solo crawl siti)"}</div>
            <div>Discovery fast (2 fasi): {discovery?.skipInlineEnrichment ? "attiva" : "disattiva"}</div>
            <div>Timeout discovery: {Math.round((discovery?.discoveryMaxMs || 180000) / 1000)}s</div>
            <div>Query max per run: {discovery?.maxQueriesPerRun || 40}</div>
            <div>Pausa discovery se ready≥{discovery?.pauseReadyCount || 50} o lead≥{discovery?.pauseTotalLeads || 80}</div>
            <div>Priorità campagne con &lt;{discovery?.priorityMaxLeads || 20} lead</div>
          </div>
        </Panel>

        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Env</h2>
          <div className="space-y-2 text-sm text-slate-300">
            <div>DISCOVERY_PROVIDER=places</div>
            <div>GOOGLE_MAPS_API_KEY</div>
            <div>DISCOVERY_MAX_MS=180000</div>
            <div>DISCOVERY_SKIP_INLINE_ENRICHMENT=true</div>
            <div>SERPAPI_API_KEY (opzionale)</div>
            <div>OLLAMA_MODEL=llama3.1:8b</div>
            <div>OLLAMA_FAST_MODEL=llama3.1:8b</div>
            <div>OLLAMA_GENERAL_MODEL=qwen2.5:32b</div>
            <div>OLLAMA_CODER_MODEL=qwen2.5-coder:32b</div>
            <div>OLLAMA_BASE_URL=http://localhost:11434</div>
            <div>APP_BASE_URL=http://localhost:3000</div>
          </div>
        </Panel>

        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Prodotti</h2>
          <div className="flex flex-wrap gap-2">
            {products.map((product) => (
              <span key={product} className="rounded-md border border-white/10 bg-white/10 px-2 py-1 text-sm text-slate-200">
                {product}
              </span>
            ))}
          </div>
        </Panel>

        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Firma</h2>
          <div className="rounded-md border border-white/10 bg-ink/70 p-3 text-sm leading-6 text-slate-200">
            Le bozze non aggiungono una firma obbligatoria. Restano brevi e già pronte da rivedere prima dell&apos;invio.
          </div>
        </Panel>

        <Panel>
          <h2 className="mb-3 text-lg font-semibold text-white">Espressioni vietate</h2>
          <div className="flex flex-wrap gap-2">
            {forbidden.map((item) => (
              <span key={item} className="rounded-md border border-coral/20 bg-coral/10 px-2 py-1 text-xs text-coral">
                {item}
              </span>
            ))}
          </div>
        </Panel>
      </div>

      <Panel className="mt-4">
        <div className="grid gap-4 lg:grid-cols-[1fr_auto]">
          <div>
            <h2 className="text-lg font-semibold text-white">Nightly automation</h2>
            <p className="mt-2 text-sm leading-6 text-slate-300">
              Il sistema prepara lead e bozze, ma non invia mai messaggi automaticamente.
            </p>
            <div className="mt-3 grid gap-2 text-sm text-slate-300 md:grid-cols-3">
              <div className="rounded-md border border-white/10 bg-ink/70 p-3">
                <div className="text-xs uppercase tracking-[0.12em] text-slate-500">Comando</div>
                <div className="mt-2 font-mono text-mint">npm run nightly</div>
                <div className="mt-1 font-mono text-xs text-slate-400">npm run nightly:deep</div>
              </div>
              <div className="rounded-md border border-white/10 bg-ink/70 p-3">
                <div className="text-xs uppercase tracking-[0.12em] text-slate-500">Orario suggerito</div>
                <div className="mt-2 text-white">03:30</div>
              </div>
              <div className="rounded-md border border-white/10 bg-ink/70 p-3">
                <div className="text-xs uppercase tracking-[0.12em] text-slate-500">Output</div>
                <div className="mt-2 font-mono text-white">output/nightly-YYYY-MM-DD-HHMM.md</div>
              </div>
            </div>
            <div className="mt-3 rounded-md border border-white/10 bg-ink/70 p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={nightlyTone}>{nightlyLabel}</Badge>
                {nightly?.mode ? <Badge>{nightly.mode}</Badge> : null}
                <span className="text-slate-300">avvio {nightly?.startedAt ? new Date(nightly.startedAt).toLocaleString("it-IT") : "n/d"}</span>
                <span className="text-slate-300">fine {nightly?.finishedAt ? new Date(nightly.finishedAt).toLocaleString("it-IT") : "n/d"}</span>
              </div>
              {nightly?.status === "running" ? (
                <p className="mt-3 leading-6 text-mint">
                  Scansione notturna in corso. Il sistema sta cercando, pulendo e preparando i lead. Non invia nulla automaticamente.
                </p>
              ) : null}
              <div className="mt-3 grid gap-2 md:grid-cols-4">
                <div>Lead trovati: {nightly?.leadsFound || 0}</div>
                <div>Salvati CRM: {nightly?.candidatesSaved || 0}</div>
                <div>Duplicati fusi: {nightly?.duplicatesMerged || 0}</div>
                <div>Ready: {nightly?.readyToContact || 0}</div>
                <div>Bozze: {nightly?.draftsGenerated || 0}</div>
                <div>Queue: {nightly?.queueItems || 0}</div>
                <div>Campagne: {nightly?.campaignsProcessed || 0}</div>
                <div>{nightly?.reportPath ? `Report: ${nightly.reportPath}` : "Report: n/d"}</div>
              </div>
            </div>
            <p className="mt-3 text-xs leading-5 text-slate-400">
              La routine deep esegue discovery più ampia, enrichment più lento, deduplica, scoring, generazione bozze e preparazione della daily queue. Non apre canali e non invia email, WhatsApp o Instagram.
            </p>
          </div>
          <div className="self-end">
            <Button disabled={busy || nightly?.status === "running"} onClick={runNightly}>
              Lancia scansione profonda
            </Button>
          </div>
        </div>
      </Panel>
    </main>
  );
}
