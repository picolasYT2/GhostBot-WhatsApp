import { askDuckLocal } from "./duckLocal.js";
import { AiProviderError, answerFromProxy } from "./configuredAi.js";
import { readHttpText } from "./readHttpText.js";

export const duckModels = {
  claude: {
    name: "Claude Haiku 5.5",
    pickerLabel: "Haiku 5.5",
    ids: ["claude-haiku-5-5", "anthropic/claude-haiku-5.5"]
  }
};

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
  const valid = catalog.filter(entry => typeof entry?.id === "string" &&
    /^[a-zA-Z0-9._:/-]{1,140}$/.test(entry.id));
  const preferred = valid.find(entry =>
    [entry.id.split("/").at(-1), entry.id, entry.name, entry.display_name].some(name => names.has(normalize(name))));
  if (preferred || process.env.GHOST_HOSTED !== "1") return preferred;
  const claude = valid.filter(entry => /^claude/i.test(entry.id.split("/").at(-1)));
  return claude.find(entry => /haiku/i.test(entry.id)) || claude[0];
}

const catalogCache = new Map();

async function getModels(base, key, timeout) {
  const cached = catalogCache.get(base);
  if (cached && cached.key === key && cached.expires > Date.now()) return cached.catalog;
  const response = await fetch(base + "/models", {
    headers: { Accept: "application/json", ...(key ? { Authorization: "Bearer " + key } : {}) },
    signal: AbortSignal.timeout(Math.min(process.env.GHOST_HOSTED === "1" ? 35_000 : 10_000, timeout)),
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
  if (Object.hasOwn(process.env, "GHOST_DUCK_LOCAL")) return askDuckLocal(model, question, timeout);
  const url = process.env.DUCKAPI_URL;
  const key = process.env.DUCKAPI_KEY;
  if (!url) throw new AiProviderError("DuckAPI no está configurado en esta instancia de Ghost Bot.");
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
