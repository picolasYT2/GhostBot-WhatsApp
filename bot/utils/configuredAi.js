import { readHttpText } from "./readHttpText.js";
import { answerFromGeminiGuest } from "./geminiGuest.js";

const maxResponse = 12 * 1024 * 1024;

function endpoint(value) {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash) throw new Error("invalid URL");
  const host = url.hostname;
  const lan = host === "localhost" || host === "[::1]" ||
    /^(?:(?:127|10)\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(?:1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(host);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && lan)) throw new Error("invalid URL");
  const route = url.pathname.replace(/\/+$/, "");
  url.pathname = route.endsWith("/chat/completions") ? route
    : route.endsWith("/v1") ? route + "/chat/completions" : route + "/v1/chat/completions";
  return url;
}

export class AiProviderError extends Error {
  constructor(message, { retry = false, rateLimited = false, status } = {}) {
    super(message);
    this.retry = retry;
    this.rateLimited = rateLimited;
    this.status = status;
  }
}

async function postAi(url, headers, payload, timeout) {
  const response = await fetch(url, {
    method: "POST", headers, redirect: "error", signal: AbortSignal.timeout(timeout),
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    const status = response.status;
    const rateLimited = status === 429;
    const message = rateLimited ? "El proveedor alcanzó su límite de consultas. Probá más tarde."
      : status === 503 ? "El proveedor está temporalmente fuera de servicio."
      : [401, 403].includes(status) ? "El proveedor no aceptó el acceso automático."
      : `El proveedor devolvió un error HTTP ${status}.`;
    throw new AiProviderError(message, { status, retry: rateLimited || status >= 500, rateLimited });
  }
  return JSON.parse(await readHttpText(response, maxResponse));
}

export async function answerFromProxy(config, question, { messages, maxTokens, timeout = 30_000 } = {}) {
  const url = endpoint(config.url);
  const headers = { "Content-Type": "application/json", Accept: "application/json" };
  if (config.key) headers.Authorization = `Bearer ${config.key}`;
  const body = await postAi(url, headers, {
    model: config.model,
    messages: messages || [{ role: "user", content: question }],
    ...(maxTokens ? { max_tokens: maxTokens } : {}),
    stream: false
  }, timeout);
  if (config.expectedModel && !config.expectedModel.test(body?.model || "")) {
    throw new AiProviderError("El proveedor no confirmó el modelo esperado.");
  }
  const message = body?.choices?.[0]?.message;
  const parts = Array.isArray(message?.content) ? message.content : [];
  const text = typeof message?.content === "string" ? message.content
    : parts.filter(part => typeof part.text === "string").map(part => part.text).join("\n");
  const attachments = Array.isArray(message?.images) ? message.images : Array.isArray(body?.images) ? body.images : [];
  const images = [...attachments, ...parts].map(part => {
    const data = typeof part?.data === "string" && /^image\/(?:png|jpeg|webp)$/i.test(part.mime_type || "")
      ? `data:${part.mime_type};base64,${part.data}` : null;
    return {
      url: data || (part?.image_url?.url ?? part?.image_url),
      caption: part?.caption,
      source: part?.source_url
    };
  }).filter(part => typeof part.url === "string");
  if (!text.trim() && !images.length) throw new Error("invalid response");
  return { text, images, model: body.model, finishReason: body?.choices?.[0]?.finish_reason };
}

const providers = {
  gpt: { model: "auto", url: "https://chatgpt-proxy-chi-five.vercel.app" },
  deepseek: {
    model: "DeepSeek-V4.1-Flash-1017", url: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
    expectedModel: /^(?:deepseek\/)?deepseek-v4\.1-flash-1017$/i
  },
  nemotron: {
    model: "nvidia/nemotron-3.5-lightning:free", url: "https://ai-gateway.kilo.ai/api/v1",
    expectedModel: /nemotron-3\.5-lightning/i
  }
};

export function externalAiSettings(provider) {
  const config = providers[provider];
  if (!config || process.env.GHOST_HOSTED !== "1") return config;
  const prefix = "GHOST_" + provider.toUpperCase();
  const url = process.env[prefix + "_URL"];
  if (!url) return config;
  const model = process.env[prefix + "_MODEL"] || config.model;
  return { url, model, key: process.env[prefix + "_KEY"] };
}

export function askConfiguredAi(question, options = {}) {
  if (process.env.GHOST_HOSTED === "1" && process.env.GHOST_GEMINI_URL && process.env.GHOST_GEMINI_MODEL) {
    return answerFromProxy({
      url: process.env.GHOST_GEMINI_URL,
      model: process.env.GHOST_GEMINI_MODEL,
      key: process.env.GHOST_GEMINI_KEY
    }, question, { timeout: 55_000, ...options });
  }
  return answerFromGeminiGuest(question, options);
}
