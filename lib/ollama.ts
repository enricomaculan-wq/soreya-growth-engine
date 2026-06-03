import { loadLocalEnv } from "./env";

loadLocalEnv();

export type OllamaOptions = {
  temperature?: number;
  json?: boolean;
  timeoutMs?: number;
  model?: string;
};

export type OllamaModelRole = "fast" | "general" | "coder";

const defaultModel = "llama3.1:8b";
const roleDefaults: Record<OllamaModelRole, string> = {
  fast: "llama3.1:8b",
  general: "qwen2.5:32b",
  coder: "qwen2.5-coder:32b"
};

function cleanEnv(value: string | undefined) {
  return value?.trim() || undefined;
}

function ollamaKeepAlive() {
  return cleanEnv(process.env.OLLAMA_KEEP_ALIVE) || "30m";
}

function ollamaParallelLimit() {
  const parsed = Number(process.env.OLLAMA_NUM_PARALLEL || 3);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(Math.floor(parsed), 8) : 3;
}

let activeRequests = 0;
const waitQueue: Array<() => void> = [];

async function acquireOllamaSlot() {
  if (activeRequests < ollamaParallelLimit()) {
    activeRequests += 1;
    return;
  }
  await new Promise<void>((resolve) => waitQueue.push(resolve));
  activeRequests += 1;
}

function releaseOllamaSlot() {
  activeRequests = Math.max(0, activeRequests - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export function ollamaModelFor(role: OllamaModelRole) {
  const modelByRole: Record<OllamaModelRole, string | undefined> = {
    fast: cleanEnv(process.env.OLLAMA_FAST_MODEL),
    general: cleanEnv(process.env.OLLAMA_GENERAL_MODEL),
    coder: cleanEnv(process.env.OLLAMA_CODER_MODEL)
  };

  return modelByRole[role] || cleanEnv(process.env.OLLAMA_MODEL) || roleDefaults[role];
}

export async function ollamaGenerate(prompt: string, options: OllamaOptions = {}) {
  const baseUrl = process.env.OLLAMA_BASE_URL || "http://localhost:11434";
  const model = cleanEnv(options.model) || cleanEnv(process.env.OLLAMA_MODEL) || defaultModel;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), options.timeoutMs ?? 45000);

  await acquireOllamaSlot();
  try {
    const response = await fetch(`${baseUrl.replace(/\/$/, "")}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        prompt,
        stream: false,
        keep_alive: ollamaKeepAlive(),
        format: options.json ? "json" : undefined,
        options: {
          temperature: options.temperature ?? 0.2
        }
      }),
      signal: controller.signal
    });

    if (!response.ok) return null;
    const data = (await response.json()) as { response?: string };
    return data.response?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
    releaseOllamaSlot();
  }
}

export function parseJsonFromText<T>(text: string | null): T | null {
  if (!text) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]) as T;
    } catch {
      return null;
    }
  }
}

export async function ollamaJson<T>(prompt: string, options: OllamaOptions = {}) {
  const text = await ollamaGenerate(prompt, { ...options, json: true });
  return parseJsonFromText<T>(text);
}
