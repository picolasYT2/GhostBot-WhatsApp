import { createHash } from "node:crypto";
import { jidNormalizedUser } from "@whiskeysockets/baileys";

const pollsBySocket = new WeakMap();
const ttl = 30 * 60_000;
const maxPolls = 64;

function pollStore(socket) {
  let polls = pollsBySocket.get(socket);
  if (!polls) {
    polls = new Map();
    pollsBySocket.set(socket, polls);
  }
  return polls;
}

function menuPoll(socket, key) {
  const store = pollsBySocket.get(socket);
  const poll = store?.get(key?.id);
  if (!poll) return;
  if (poll.expires <= Date.now()) {
    store.delete(key.id);
    return;
  }
  if ([key.remoteJid, key.remoteJidAlt].some(jid => poll.chats.has(jidNormalizedUser(jid)))) return poll;
}

export function getMenuPollMessage(socket, key) {
  return menuPoll(socket, key)?.outgoing.message;
}

export async function sendMenuPoll(socket, message, rows, onPick) {
  const options = rows.slice(0, 12).map(row => [
    row.title.slice(0, 100),
    row.slug
  ]);
  if (!socket?.sendMessage || options.length < 2) return;
  const delivery = await socket.sendMessage(message.from, {
    poll: { name: "Ghost Bot · Elegí una categoría", values: options.map(([label]) => label), selectableCount: 1 }
  });
  if (!delivery?.key?.id || !delivery.message) throw new Error("Missing poll message");
  const chats = new Set([
    message.from, delivery.key.remoteJid, message.key?.remoteJid, message.key?.remoteJidAlt
  ].map(jidNormalizedUser).filter(Boolean));
  const me = [socket.user?.id, socket.user?.lid, socket.authState?.creds?.me?.id, socket.authState?.creds?.me?.lid]
    .map(jidNormalizedUser).filter(Boolean);
  if (me.some(jid => chats.has(jid))) me.forEach(jid => chats.add(jid));
  const store = pollStore(socket);
  if (store.size >= maxPolls) store.delete(store.keys().next().value);
  store.set(delivery.key.id, {
    outgoing: delivery,
    chats,
    expires: Date.now() + ttl,
    options: new Map(options.map(([label, slug]) => [createHash("sha256").update(label, "utf8").digest("hex"), slug])),
    choices: new Map(),
    onPick
  });
}

export async function handleMenuPollUpdates(socket, updates) {
  for (const { key, update } of updates) {
    if (!update.pollUpdates?.length) continue;
    const poll = menuPoll(socket, key);
    if (!poll) continue;
    for (const entry of update.pollUpdates) {
      const voterKey = entry.pollUpdateMessageKey;
      if (!voterKey) continue;
      const voter = voterKey.fromMe ? "self" : jidNormalizedUser(voterKey.participant ||
        voterKey.participantAlt || voterKey.remoteJid);
      if (!voter) continue;
      const hashes = entry.vote?.selectedOptions || [];
      if (hashes.length > 1) continue;
      const slug = hashes.length ? poll.options.get(Buffer.from(hashes[0]).toString("hex")) : null;
      if (!slug) {
        if (!hashes.length) poll.choices.delete(voter);
        continue;
      }
      if (poll.choices.get(voter) === slug) continue;
      if (poll.choices.size >= 300) poll.choices.delete(poll.choices.keys().next().value);
      poll.choices.set(voter, slug);
      try { await poll.onPick(slug); }
      catch (error) {
        if (poll.choices.get(voter) === slug) poll.choices.delete(voter);
        console.warn("Selección de menú:", error.message);
      }
    }
  }
}
