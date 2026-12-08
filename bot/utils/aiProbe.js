import { AiProviderError } from "./configuredAi.js";
import { aiNames, providerRequest } from "./aiRouter.js";

const provider = process.argv[2];
const started = Date.now();
const prompt = "Esta es una prueba de conexión. Respondé exactamente GHOST_OK y nada más.";
let result;
if (!Object.hasOwn(aiNames, provider)) {
  result = { status: "error", detail: "Proveedor desconocido." };
} else {
  try {
    const answer = await providerRequest(provider, prompt, { timeout: 25_000, maxTokens: 384 });
    if (!/\bGHOST_OK\b/.test(answer?.text || "")) {
      result = { status: "unexpected", detail: "Respondió, pero no completó la prueba." };
    } else {
      const name = typeof answer.model === "string" && /^[a-zA-Z0-9:._/-]{1,140}$/.test(answer.model) ? answer.model : "";
      result = { status: "ok", detail: name || aiNames[provider] };
    }
  } catch (error) {
    const status = error.rateLimited ? "limited" : error.status === 503 ? "maintenance"
      : error.name === "TimeoutError" || error.name === "AbortError" ? "timeout" : "unavailable";
    const details = {
      limited: "El proveedor alcanzó su límite de uso.",
      maintenance: "El proveedor está temporalmente fuera de servicio.",
      timeout: "El proveedor tardó demasiado en responder.",
      unavailable: "El proveedor no pudo responder."
    };
    result = { status, detail: error instanceof AiProviderError ? error.message : details[status] };
  }
}
process.stdout.write(JSON.stringify({ ...result, durationMs: Date.now() - started }) + "\n");
