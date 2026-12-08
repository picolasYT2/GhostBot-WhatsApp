import { randomBytes } from "node:crypto";
import {
  Curve, S_WHATSAPP_NET, aesEncryptCTR, bytesToCrockford, derivePairingCodeKey,
  getBinaryNodeChild, getBinaryNodeChildBuffer, getCompanionPlatformId, jidEncode
} from "@whiskeysockets/baileys";

export async function requestConfirmedPairingCode(sock, phone, browser) {
  const creds = sock.authState.creds;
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
    if (!creds.account && creds.pairingCode === code) {
      delete creds.me;
      delete creds.pairingCode;
    }
    const status = Number(error?.output?.statusCode || error?.data?.code);
    if (status === 429) throw new Error("WhatsApp limitó los intentos de vínculo. Esperá antes de volver a pedir un código.");
    if (status === 408) throw new Error("WhatsApp tardó demasiado en confirmar el vínculo (408).");
    if (status >= 400 && status < 600) throw new Error(`WhatsApp rechazó la solicitud de vínculo (${status}).`);
    throw new Error("WhatsApp no confirmó el código de vínculo.");
  }
}
