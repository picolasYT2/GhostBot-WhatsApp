import { isHostedLidUser, isLidUser } from "@whiskeysockets/baileys";
import { senderIds } from "./chatFeatures.js";

const internationalPhone = /^[1-9][0-9]{7,14}$/;

export function normalizePairingPhone(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!/^\+?[0-9][0-9\s().-]*$/.test(text)) return "";
  const phone = text.replace(/\D/g, "");
  return internationalPhone.test(phone) ? phone : "";
}

function phoneFromJid(jid) {
  return /^([1-9][0-9]{7,14})(?::[0-9]+)?@(?:s\.whatsapp\.net|c\.us|hosted)$/.exec(jid)?.[1] || "";
}

export function isPrivatePairingChat(jid) {
  return typeof jid === "string" && /@(?:lid|hosted\.lid|s\.whatsapp\.net|c\.us|hosted)$/.test(jid);
}

export async function senderPairingPhone(sock, message) {
  if (!sock) return "";
  const ids = senderIds(sock, message);
  const direct = ids.map(phoneFromJid).find(Boolean);
  if (direct) return direct;

  const lid = ids.find(id => isLidUser(id) || isHostedLidUser(id));
  const mapping = sock.signalRepository?.lidMapping;
  if (!lid || !mapping?.getPNForLID) return "";
  try {
    return phoneFromJid(await mapping.getPNForLID(lid));
  } catch {
    return "";
  }
}
