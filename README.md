# Soreya Growth Engine

Dashboard locale per gestire campagne e outreach assistito per i prodotti Soreya System.

Il sistema crea campagne, cerca lead pubblici con SerpAPI, deduplica, valuta con Ollama locale, genera bozze WhatsApp/email/Instagram, prepara follow-up e report. Non invia mai messaggi: l'utente deve sempre rivedere, approvare e inviare manualmente.

## Setup

1. `npm install`
2. `cp .env.example .env.local`
3. Inserisci `SERPAPI_API_KEY` in `.env.local`
4. Installa i modelli Ollama locali:
   - `ollama pull llama3.1:8b`
   - `ollama pull qwen2.5:32b`
   - `ollama pull qwen2.5-coder:32b`
5. `npm run db:init`
6. `npm run dev`
7. Apri `http://localhost:3000`
8. Crea una campagna
9. Usa `Discover`, `Generate drafts` e poi apri il canale scelto per l'outreach manuale
10. Esegui `npm run nightly` per la routine notturna

## Script

- `npm run dev`: avvia Next.js in locale
- `npm run build`: build di produzione
- `npm run lint`: controlli lint
- `npm run db:init`: crea `data/soreya-growth.db` e le tabelle
- `npm run nightly`: routine notturna standard (discovery rotativa + preparazione invio)
- `npm run nightly:deep`: scansione profonda manuale, più SerpApi
- `npm run nightly:standard`: alias della routine standard
- `npm run report`: crea `output/report-YYYY-MM-DD.md`

## Nightly Campaign Machine

La routine notturna lavora sulle campagne `active`. `npm run nightly` usa la modalità `standard`: ogni notte fa discovery Serp su **una sola campagna** (rotazione automatica, budget ~40 query) e poi prepara bozze + coda per **tutte**.

- discovery rotativa su 1 campagna per notte (risparmio SerpApi)
- zone/località dedicate per campagna (meno overlap)
- enrichment crawl-first del sito, Serp solo se serve
- dedupe, IG→email, bozze e coda Invia oggi su tutte le campagne
- report in `output/nightly-YYYY-MM-DD-HHMM.md`
- stato persistente in dashboard: running, completed, completed_with_warnings o failed

Non apre canali e non invia mai messaggi automaticamente. Al mattino apri `/queue/today` e invia manualmente.

Puoi lanciare la stessa routine dal sito in Settings o Dashboard con **Lancia scansione profonda**. L'API accetta:

```json
{
  "mode": "deep",
  "campaignId": 1,
  "force": false
}
```

### macOS launchd consigliato

Sostituisci `ABSOLUTE_PROJECT_PATH` con il percorso assoluto del progetto, poi salva il file come `~/Library/LaunchAgents/com.soreya.growth-nightly.plist`.

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>com.soreya.growth-nightly</string>
  <key>WorkingDirectory</key>
  <string>ABSOLUTE_PROJECT_PATH</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>-lc</string>
    <string>cd ABSOLUTE_PROJECT_PATH &amp;&amp; npm run nightly</string>
  </array>
  <key>StartCalendarInterval</key>
  <dict>
    <key>Hour</key>
    <integer>3</integer>
    <key>Minute</key>
    <integer>30</integer>
  </dict>
  <key>StandardOutPath</key>
  <string>ABSOLUTE_PROJECT_PATH/output/nightly.log</string>
  <key>StandardErrorPath</key>
  <string>ABSOLUTE_PROJECT_PATH/output/nightly.err.log</string>
</dict>
</plist>
```

Carica il job:

```bash
launchctl load ~/Library/LaunchAgents/com.soreya.growth-nightly.plist
```

## Sicurezza operativa

- WhatsApp apre solo `wa.me` con testo precompilato.
- Email apre Outlook Web con destinatario, oggetto e corpo precompilati.
- Instagram/LinkedIn copia il messaggio negli appunti e apre il profilo se disponibile.
- Nessuna API invia messaggi o modifica appuntamenti.
- I dati discovery sono fonti pubbliche; non vengono bypassati login, captcha o protezioni anti-scraping.

## Variabili ambiente

```bash
SERPAPI_API_KEY=
OLLAMA_MODEL=llama3.1:8b
OLLAMA_FAST_MODEL=llama3.1:8b
OLLAMA_GENERAL_MODEL=qwen2.5:32b
OLLAMA_CODER_MODEL=qwen2.5-coder:32b
OLLAMA_BASE_URL=http://localhost:11434
APP_BASE_URL=http://localhost:3000
```

- `OLLAMA_MODEL` resta il fallback legacy quando una chiamata non specifica un modello o quando una variabile di ruolo non è impostata.
- `OLLAMA_FAST_MODEL` viene usato per estrazioni leggere da SerpAPI, normalizzazioni assistite e classificazioni semplici.
- `OLLAMA_GENERAL_MODEL` viene usato per generare bozze WhatsApp, email, Instagram, follow-up, call prep e proposal con tono umano e naturale.
- `OLLAMA_CODER_MODEL` è disponibile per attività tecniche o future automazioni di sviluppo locale.
