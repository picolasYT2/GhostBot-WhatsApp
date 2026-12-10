import { isJidGroup } from "@whiskeysockets/baileys";
import { communityScope, readCommunity, updateCommunity } from "./communityState.js";
import { adminFor, botIds, senderIds } from "./groupFeatures.js";

export function setMemberMute(sock, jid, ids, until, patch = {}) {
  const scope = communityScope(sock, jid);
  const now = Date.now();
  const muted = Object.fromEntries(Object.entries(readCommunity(scope).muted || {})
    .filter(([id, expires]) => expires > now && !ids.includes(id)));
  if (until > now) for (const id of ids) muted[id] = until;
  updateCommunity(scope, { ...patch, muted });
}

export async function enforceGroupMute(sock, message) {
  if (!isJidGroup(message.from) || message.fromMe || !message.key?.id ||
      !message.key?.participant || message.type === "protocolMessage") return false;
  const scope = communityScope(sock, message.from);
  const ids = senderIds(message, sock);
  const isMuted = () => ids.some(id => (readCommunity(scope).muted?.[id] || 0) > Date.now());
  if (!isMuted()) return false;
  const group = await sock.groupMetadata(message.from);
  if (!isMuted() || adminFor(group, ids) || !adminFor(group, botIds(sock))) return false;
  await sock.sendMessage(message.from, { delete: message.key });
  return true;
}
