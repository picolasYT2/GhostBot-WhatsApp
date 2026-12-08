import fs from "node:fs";
import { AiProviderError, answerFromProxy } from "./configuredAi.js";
import { readHttpText } from "./readHttpText.js";

export const duckModels = {
  claude: { name: "Claude Haiku 5.5", ids: ["claude-haiku-5-5", "anthropic/claude-haiku-5.5"] },
  gpt6luna: { name: "GPT-6 Luna", ids: ["gpt-6-luna", "openai/gpt-6-luna"] },
  gpt54mini: { name: "GPT-5.4 mini", ids: ["gpt-5.4-mini", "openai/gpt-5.4-mini"] },
  mistral: { name: "Mistral Small 4", ids: ["mistral-small-2603", "mistralai/mistral-small-2603"] },
  gptoss: { name: "GPT-OSS 120B", ids: ["tinfoil/gpt-oss-120b", "openai/gpt-oss-120b"] },
  gemma: { name: "Gemma 4 31B", ids: ["tinfoil/gemma4-31b", "google/gemma-4-31b"] }
};

function settings() {
  if (process.env.DUCKAPI_URL) return { url: process.env.DUCKAPI_URL, key: process.env.DUCKAPI_KEY };
  if (!process.env.GHOST_DUCKAPI_CONFIG) return {};
  try {
    return JSON.parse(fs.readFileSync(process.env.GHOST_DUCKAPI_CONFIG, "utf8")) || {};
  } catch (error) {
    if (error.code === "ENOENT") return {};
    throw new AiProviderError("No se pudo leer la configuración de DuckAPI.");
  }
}

function apiBase(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) throw new Error();
    const route = url.pathname.replace(/\/+$/, "").replace(/\/v1\/chat\/completions$/, "/v1");
    url.pathname = route.endsWith("/v1") ? route : route + "/v1";
    return url.href;
  } catch {
    throw new AiProviderError("Ingresá una dirección HTTPS válida para DuckAPI.");
  }
}

const normalize = value => String(value || "").normalize("NFKC").toLowerCase().replace(/[^a-z0-9]/g, "");

function findModel(catalog, model) {
  const names = new Set([model.name, ...model.ids].map(normalize));
  return catalog.find(entry => typeof entry?.id === "string" &&
    /^[a-zA-Z0-9._:/-]{1,140}$/.test(entry.id) &&
    [entry.id.split("/").at(-1), entry.id, entry.name, entry.display_name].some(name => names.has(normalize(name))));
}

const catalogCache = new Map();

async function getModels(base, key, timeout) {
  const cached = catalogCache.get(base);
  if (cached?.key === key && cached.expires > Date.now()) return cached.catalog;
  const response = await fetch(base + "/models", {
    headers: { Accept: "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) },
    signal: AbortSignal.timeout(Math.min(10_000, timeout)),
    redirect: "error"
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new AiProviderError(`DuckAPI devolvió HTTP ${response.status} al consultar el catálogo.`,
      { status: response.status, rateLimited: response.status === 429 });
  }
  const { data } = JSON.parse(await readHttpText(response, 512_000));
  if (!Array.isArray(data)) throw new AiProviderError("DuckAPI devolvió un catálogo inválido.");
  if (catalogCache.size >= 4) catalogCache.clear();
  catalogCache.set(base, { key, catalog: data, expires: Date.now() + 60_000 });
  return data;
}

export async function askDuck(id, question, { timeout = 50_000, maxTokens } = {}) {
  const model = duckModels[id];
  const { url, key } = settings();
  if (!url) throw new AiProviderError("DuckAPI todavía no está conectado. Abrí Opciones de IA en Ghost Bot.");
  const base = apiBase(url);
  const started = Date.now();
  const selected = findModel(await getModels(base, key, timeout), model);
  if (!selected) throw new AiProviderError(`${model.name} no está disponible en este servidor DuckAPI.`);
  return answerFromProxy({
    url: base,
    key,
    model: selected.id,
    expectedModel: new RegExp("^" + selected.id.replace(/[.*+?^{}${}()|[\]\\]/g, "\\$&") + "$", "i")
  }, question, { timeout: Math.max(1, timeout - (Date.now() - started)), maxTokens });
}
