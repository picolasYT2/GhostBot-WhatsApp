import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  S_WHATSAPP_NET, aesEncryptCTR, bytesToCrockford, derivePairingCodeKey,
  getCompanionPlatformId, jidEncode
} from "@whiskeysockets/baileys";

const retryDelay = 2500;
const retryableStatuses = new Set([500, 502, 503, 504]);

export function formatPairingWait(retryAt) {
  const seconds = Math.max(1, Math.ceil((retryAt - Date.now()) / 1000));
  if (seconds < 60) return `${seconds} ${seconds === 1 ? "segundo" : "segundos"}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} ${minutes === 1 ? "minuto" : "minutos"}`;
}

export class PairingRateLimitError extends Error {
  constructor(retryAt, { cooldown = false } = {}) {
    super(`WhatsApp pausó la generación de códigos. Podés volver a pedirlo en ${formatPairingWait(retryAt)}.`);
    this.retryAt = retryAt;
    this.cooldown = cooldown;
  }
}

function rateLimit(hint) {
  const now = Date.now();
  const retryAt = /^\d+$/.test(String(hint).trim())
    ? now + Number(hint) * 1000 : Date.parse(hint);
  return new PairingRateLimitError(Number.isSafeInteger(retryAt) && retryAt > now
    ? retryAt : now + 120_000);
}

export async function requestConfirmedPairingCode(sock, phone, browser) {
  for (let attempt = 0; ; attempt++) {
    try {
      await sock.waitForSocketOpen();
      return await requestCode(sock, phone, browser);
    } catch (error) {
      if (error instanceof PairingRateLimitError) throw error;
      // Baileys puts an IQ error's real status in data, while Boom defaults to 500.
      const iqStatus = Number(error?.data?.code ?? error?.data);
      const status = (iqStatus >= 400 && iqStatus < 600) ? iqStatus : Number(error?.output?.statusCode);
      if (status === 429) {
        const headers = error?.output?.headers;
        const hint = headers?.get?.("retry-after") ?? headers?.["retry-after"] ??
          headers?.["Retry-After"] ?? error?.data?.["retry-after"];
        throw rateLimit(hint);
      }
      if (retryableStatuses.has(iqStatus)) {
        if (attempt === 0 && sock.ws.isOpen && !sock.authState.creds.account &&
            !sock.authState.creds.registered) {
          await delay(retryDelay);
          continue;
        }
        throw new Error(`WhatsApp tuvo un error temporal al generar el código (${status}).`);
      }
      if (status === 408) throw new Error("WhatsApp tardó demasiado en confirmar el vínculo (408).");
      if (status === 428) throw new Error("WhatsApp cerró la conexión antes de confirmar el vínculo.");
      if (status >= 400 && status < 600) throw new Error(`WhatsApp rechazó la solicitud de vínculo (${status}).`);
      throw new Error("WhatsApp no confirmó el código de vínculo.");
    }
  }
}

async function requestCode(sock, phone, browser) {
  const creds = sock.authState.creds;
  const { me, pairingCode, pairingEphemeralKeyPair } = creds;
  const code = bytesToCrockford(randomBytes(5));
  const salt = randomBytes(32);
  const iv = randomBytes(16);
  const key = await derivePairingCodeKey(code, salt);
  const wrapped = Buffer.concat([salt, iv, aesEncryptCTR(pairingEphemeralKeyPair.public, key, iv)]);
  const jid = jidEncode(phone, "s.whatsapp.net");

  // The receive handler needs these in memory even if the approval arrives quickly.
  creds.pairingCode = code;
  creds.me = { id: jid, name: "~" };
  // Baileys reduces IQ errors to a numeric code. Keep only this request's retry hint.
  const id = sock.generateMessageTag();
  const event = `TAG:${id}`;
  let retryAfter;
  const captureDelay = frame => {
    const attrs = Array.isArray(frame?.content)
      ? frame.content.find(child => child?.tag === "error")?.attrs : null;
    if (Number(attrs?.code) === 429) retryAfter = attrs["retry-after"] ?? frame.attrs?.["retry-after"];
  };
  try {
    sock.ws.on(event, captureDelay);
    const result = await sock.query({
      tag: "iq",
      attrs: { id, to: S_WHATSAPP_NET, type: "set", xmlns: "md" },
      content: [{
        tag: "link_code_companion_reg",
        attrs: { jid, stage: "companion_hello", should_show_push_notification: "true" },
        content: [
          { tag: "link_code_pairing_wrapped_companion_ephemeral_pub", attrs: {}, content: wrapped },
          { tag: "companion_server_auth_key_pub", attrs: {}, content: creds.noiseKey.public },
          { tag: "companion_platform_id", attrs: {}, content: getCompanionPlatformId(browser) },
          { tag: "companion_platform_display", attrs: {}, content: `${browser[1]} (${browser[0]})` },
          { tag: "link_code_pairing_nonce", attrs: {}, content: "0" }
        ]
      }]
    }, 15_000);
    if (result?.attrs?.type !== "result") {
      throw new Error("WhatsApp no confirmó el código de vínculo.");
    }
    return code;
  } catch (error) {
    if (!creds.account && !creds.registered && creds.pairingCode === code) {
      Object.assign(creds, { me, pairingCode });
    }
    if (retryAfter && Number(error?.data) === 429) {
      throw rateLimit(retryAfter);
    }
    throw error;
  } finally {
    sock.ws.off(event, captureDelay);
  }
}
