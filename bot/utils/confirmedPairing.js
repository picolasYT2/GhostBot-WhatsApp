import { randomBytes } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import {
  Curve, S_WHATSAPP_NET, aesEncryptCTR, bytesToCrockford, derivePairingCodeKey,
  getBinaryNodeChild, getBinaryNodeChildBuffer, getCompanionPlatformId, jidEncode
} from "@whiskeysockets/baileys";

const retryDelay = 2500;
const retryableStatuses = new Set([500, 502, 503, 504]);

export class PairingRateLimitError extends Error {
  constructor(retryAt) {
    const minutes = Math.max(1, Math.ceil((retryAt - Date.now()) / 60_000));
    super(`WhatsApp pausó la generación de códigos. Volvé a intentar en ${minutes} ${minutes === 1 ? "minuto" : "minutos"}.`);
    this.retryAt = retryAt;
  }
}

export async function requestConfirmedPairingCode(sock, phone, browser) {
  for (let attempt = 0; ; attempt++) {
    try {
      await sock.waitForSocketOpen();
      return await requestCode(sock, phone, browser);
    } catch (error) {
      // Baileys puts an IQ error's real status in data, while Boom defaults to 500.
      const iqStatus = Number(error?.data?.code ?? error?.data);
      const status = (iqStatus >= 400 && iqStatus < 600) ? iqStatus : Number(error?.output?.statusCode);
      if (status === 429) {
        const hint = error?.output?.headers?.["retry-after"] ?? error?.data?.["retry-after"];
        const seconds = Number(hint);
        const wait = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : Date.parse(hint) - Date.now();
        throw new PairingRateLimitError(Date.now() + (wait > 0 ? wait : 120_000));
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
  const keys = Curve.generateKeyPair();
  const salt = randomBytes(32);
  const iv = randomBytes(16);
  const key = await derivePairingCodeKey(code, salt);
  const wrapped = Buffer.concat([salt, iv, aesEncryptCTR(keys.public, key, iv)]);
  const jid = jidEncode(phone, "s.whatsapp.net");

  // The receive handler needs these in memory even if the approval arrives quickly.
  creds.pairingCode = code;
  creds.pairingEphemeralKeyPair = keys;
  creds.me = { id: jid, name: "~" };
  try {
    const result = await sock.query({
      tag: "iq",
      attrs: { to: S_WHATSAPP_NET, type: "set", xmlns: "md" },
      content: [{
        tag: "link_code_companion_reg",
        attrs: { jid, stage: "companion_hello", should_show_push_notification: "true" },
        content: [
          { tag: "link_code_pairing_wrapped_companion_ephemeral_pub", attrs: {}, content: wrapped },
          { tag: "companion_server_auth_key_pub", attrs: {}, content: creds.noiseKey.public },
          { tag: "companion_platform_id", attrs: {}, content: getCompanionPlatformId(browser) },
          { tag: "companion_platform_display", attrs: {}, content: `${browser[1]} (${browser[0]})` },
          { tag: "link_code_pairing_nonce", attrs: {}, content: Buffer.from([0]) }
        ]
      }]
    }, 15_000);
    const confirmation = getBinaryNodeChild(result, "link_code_companion_reg");
    const ref = getBinaryNodeChildBuffer(confirmation || result, "link_code_pairing_ref");
    if (result?.attrs?.type !== "result" || !ref?.length) {
      throw new Error("WhatsApp no confirmó el código de vínculo.");
    }
    return code;
  } catch (error) {
    if (!creds.account && !creds.registered && creds.pairingCode === code) {
      Object.assign(creds, { me, pairingCode, pairingEphemeralKeyPair });
    }
    throw error;
  }
}
