import { setTimeout as delay } from "node:timers/promises";
import { readHttpText } from "./readHttpText.js";
import { downloadAiImage } from "./aiPresentation.js";

const api = "https://aihorde.net/api/v2/generate";
const imageHost = "a223539ccf6caa2d76459c9727d276e6.r2.cloudflarestorage.com";
const headers = {
  apikey: "0000000000",
  "Client-Agent": "GhostBot:0.7.5:https://github.com/picolasYT/Ghost-BOT-BETA",
  Accept: "application/json"
};

export class HordeImageError extends Error {}

async function request(route, { method = "GET", payload, signal } = {}) {
  const timeout = AbortSignal.timeout(10_000);
  const response = await fetch(api + route, {
    method, redirect: "error",
    signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    headers: payload ? { ...headers, "Content-Type": "application/json" } : headers,
    body: payload ? JSON.stringify(payload) : undefined
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    if (response.status === 429) {
      throw new HordeImageError("AI Horde alcanzó el límite de solicitudes de invitado. Probá más tarde.");
    }
    if (method === "POST" && [400, 403].includes(response.status)) {
      throw new HordeImageError("AI Horde rechazó la solicitud. Probá con otra descripción.");
    }
    throw new Error(`AI Horde HTTP ${response.status}`);
  }
  if (method === "DELETE") {
    void response.body?.cancel().catch(() => {});
    return;
  }
  return JSON.parse(await readHttpText(response, 64 * 1024));
}

function isHordeImageUrl(url) {
  return url.origin === `https://${imageHost}` && !url.username && !url.password &&
    url.pathname.startsWith("/stable-horde/");
}

export async function generateHordeImage(prompt, { waitMs = 180_000, pollMs = 6000 } = {}) {
  const deadline = AbortSignal.timeout(waitMs);
  const { id } = await request("/async", {
    method: "POST", signal: deadline,
    payload: {
      prompt, params: { n: 1, width: 512, height: 512, steps: 15 },
      r2: true, nsfw: false, censor_nsfw: true, shared: false
    }
  });
  if (typeof id !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id)) {
    throw new Error("Invalid AI Horde request ID");
  }
  const statusRoute = `/status/${id}`;
  let done = false;
  try {
    for (;;) {
      await delay(pollMs, undefined, { signal: deadline });
      const status = await request(`/check/${id}`, { signal: deadline });
      if (status.faulted) throw new HordeImageError("AI Horde no pudo completar la imagen. Probá más tarde.");
      if (!status.done) continue;
      done = true;
      const result = await request(statusRoute, { signal: deadline });
      if (result.generations?.some(item => item.censored || item.state === "censored" || item.state === "csam")) {
        throw new HordeImageError("AI Horde filtró el resultado. Probá con otra descripción.");
      }
      const url = result.generations?.find(item => item.state === "ok")?.img;
      if (typeof url !== "string" || !isHordeImageUrl(new URL(url))) throw new Error("No AI Horde image");
      const media = await downloadAiImage({ url }, {
        validateUrl: isHordeImageUrl,
        signal: AbortSignal.any([deadline, AbortSignal.timeout(12_000)])
      });
      if (!media) throw new Error("Invalid AI Horde image");
      return media;
    }
  } catch (error) {
    if (deadline.aborted) {
      throw new HordeImageError("La cola de AI Horde tardó más de lo esperado. Probá de nuevo en unos minutos.");
    }
    throw error;
  } finally {
    if (!done) void request(statusRoute, { method: "DELETE" }).catch(() => {});
  }
}
