import { isJidGroup } from "@whiskeysockets/baileys";
import { communityScope } from "./communityState.js";
import { botIds, identities, memberTag } from "./groupFeatures.js";

const awayByChat = new Map();
const timers = new Map();
const connectedSockets = new Map();

export function senderIds(sock, message) {
  if (message.fromMe) return botIds(sock);
  return identities({ id: message.author || message.from, lid: message.key?.participantAlt || message.key?.remoteJidAlt });
}

export function setAway(sock, message, reason) {
  const scope = communityScope(sock, message.from);
  const ids = senderIds(sock, message);
  const existing = (awayByChat.get(scope) || []).filter(item => !item.ids.some(id => ids.includes(id)));
  if (!reason && !existing.length) awayByChat.delete(scope);
  else awayByChat.set(scope, reason ? [...existing, { ids, reason, notifiedAt: 0 }] : existing);
}

export async function notifyAway(sock, message, prefix) {
  if (!isJidGroup(message.from) || !message.body && !message.hasMedia) return;
  const scope = communityScope(sock, message.from);
  const current = awayByChat.get(scope);
  if (!current?.length) return;
  const command = message.body.trim().split(/\s+/, 1)[0].toLowerCase();
  if ([".", "!", prefix].some(mark => mark && command === mark + "afk")) return;

  const ids = senderIds(sock, message);
  if (current.some(item => item.ids.some(id => ids.includes(id)))) {
    setAway(sock, message, "");
  }
  const mentioned = [];
  for (const jid of message.mentionedIds || []) mentioned.push(...identities({ id: jid }));
  if (message.hasQuotedMsg) {
    const quoted = await message.getQuotedMessage().catch(() => null);
    if (quoted) mentioned.push(...senderIds(sock, quoted));
  }
  const statuses = (awayByChat.get(scope) || []).flatMap(item => {
    const jid = item.ids.find(id => mentioned.includes(id));
    if (!jid || item.notifiedAt + 30_000 > Date.now()) return [];
    item.notifiedAt = Date.now();
    return [{ jid, reason: item.reason }];
  });
  if (statuses.length) {
    await message.reply(statuses.map(({ jid, reason }) => `💤 ${memberTag(jid)} está ausente. ${reason}`).join("\n"),
      undefined, { mentions: statuses.map(item => item.jid) });
  }
}

export function timerSession(sock, online) {
  const account = communityScope(sock, "");
  if (online) {
    connectedSockets.set(account, sock);
    for (const timer of timers.values()) {
      if (timer.account === account && !timer.handle) void deliverTimer(timer);
    }
  } else if (connectedSockets.get(account) === sock) {
    connectedSockets.delete(account);
  }
}

async function deliverTimer(timer) {
  const sock = connectedSockets.get(timer.account);
  if (!sock || timer.sending) return;
  timer.sending = true;
  const mention = timer.mention ? memberTag(timer.mention) + " " : "";
  try {
    await sock.sendMessage(timer.chat, {
      text: `⏰ ${mention}Terminó el temporizador de ${timer.duration}.`,
      mentions: timer.mention ? [timer.mention] : []
    });
    timers.delete(timer.key);
  } catch {
    // A pending timer can be delivered when this account reconnects.
  } finally {
    timer.sending = false;
  }
}

export function setChatTimer(sock, message, duration, milliseconds) {
  const account = communityScope(sock, "");
  const ids = senderIds(sock, message);
  const chat = message.from;
  const key = JSON.stringify([account, chat, ids[0]]);
  const prior = timers.get(key);
  if (prior?.sending) return "sending";
  if (!milliseconds) {
    if (!prior) return "missing";
    clearTimeout(prior.handle);
    timers.delete(key);
    return "canceled";
  }
  if (!prior && timers.size >= 100) return "full";
  if (prior) clearTimeout(prior.handle);
  const timer = { key, account, chat, duration, mention: isJidGroup(chat) ? ids[0] : null };
  timer.handle = setTimeout(() => {
    timer.handle = null;
    void deliverTimer(timer);
  }, milliseconds);
  timer.handle.unref();
  timers.set(key, timer);
  return prior ? "replaced" : "started";
}
