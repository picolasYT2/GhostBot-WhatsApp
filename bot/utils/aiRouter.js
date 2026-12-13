import { AiProviderError, answerFromProxy, askConfiguredAi, externalAiSettings } from "./configuredAi.js";

import { askDuck, duckModels } from "./duckApi.js";

export const aiNames = {
  gemini: "Gemini", gpt: "ChatGPT", deepseek: "DeepSeek", nemotron: "NVIDIA Nemotron",
  ...Object.fromEntries(Object.entries(duckModels).map(([id, model]) => [id, model.name]))
};

const researchIntent = /\b(?:fuentes|sources|busca(?:me|r)?|search|noticias|news|actualiza(?:do|da|das|dos)?|web|imagenes|images|foto(?:grafias?)?|fotos)\b/;
const technicalIntent = /\b(?:programa(?:r|cion|me)?|programming|script|codigo|code|debug|bug|typescript|javascript|python|rust|kotlin|sql|algoritmo|algorithm|matematicas?|math|ecuacion(?:es)?|integral(?:es)?|razonamiento|reasoning|calcula(?:r|me)?|repositorio|terminal|error\s+(?:de|en))\b/;
const writingIntent = /\b(?:redacta(?:r|me)?|redaccion|reescrib\w*|escribi(?:me|r)?|write|rewrite|cuento|poema|poesia|cancion|story|poem|creativo|creativa|email|correo|guion|discurso|slogan|brainstorm)\b/;

export function aiOrder(question) {
  const text = question.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (researchIntent.test(text)) return ["gemini", "gpt", "nemotron", "deepseek"];
  if (technicalIntent.test(text) || /\d\s*[+×÷=]\s*\d/.test(text)) return ["deepseek", "nemotron", "gpt", "gemini"];
  if (writingIntent.test(text)) return ["gpt", "gemini", "nemotron", "deepseek"];
  return ["gemini", "gpt", "nemotron", "deepseek"];
}

export function providerRequest(id, question, options = {}) {
  if (id === "gemini") return askConfiguredAi(question, options);
  if (Object.hasOwn(duckModels, id)) return askDuck(id, question, options);
  const config = externalAiSettings(id);
  if (!config) throw new Error("unknown AI provider");
  const timeout = id === "nemotron" || id === "deepseek" ? 55_000 : 30_000;
  return answerFromProxy(config, question, { timeout, ...options });
}

export function prepareAi(requested, question) {
  const order = requested === "ai" ? aiOrder(question) : [requested];
  if (process.env.GHOST_HOSTED === "1") {
    order.push(...["nemotron", "gpt"].filter(id => !order.includes(id)));
  }
  return order.map(id => ({ id, ask: () => providerRequest(id, question) }));
}

export async function askAi(candidates) {
  for (const [index, provider] of candidates.entries()) {
    try {
      return { id: provider.id, answer: await provider.ask() };
    } catch (error) {
      const retry = error instanceof AiProviderError ? error.retry
        : error.rateLimited || ["AbortError", "TimeoutError", "TypeError"].includes(error.name);
      if ((!retry && process.env.GHOST_HOSTED !== "1") || index + 1 >= candidates.length) return { id: provider.id, error };
    }
  }
}
