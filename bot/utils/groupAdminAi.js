import { isJidGroup } from "@whiskeysockets/baileys";
import { getCommandPrefix } from "./commandPrefix.js";
import { communityScope, readCommunity } from "./communityState.js";
import { answerFromProxy, externalAiSettings } from "./configuredAi.js";
import { adminFor, botIds, identities, senderIds } from "./groupFeatures.js";
import { setMemberMute } from "./groupMute.js";
import { linkedGhostBotIds } from "./subbotManager.js";

const tenMinutes = 10 * 60_000;
const maxWarnings = 3;
const pending = new Set();
const interactiveTypes = new Set(["interactiveMessage", "buttonsMessage", "listMessage", "templateMessage"]);
const outputLabels = /(?:^|\n)\s*[>│•❖✩❀ⴵ›*\s]*(?:canal|duraci[oó]n|vistas|enlace|publicado|versi[oó]n|tiempo activo|resultados|servidor|estado)\s*[*\s]*[:›→]/gim;

function automationSignals(message) {
  const text = (message.body || "").slice(0, 2000);
  return {
    interactive: interactiveTypes.has(message.type),
    formattedFields: Math.min(5, [...text.matchAll(outputLabels)].length),
    automationLabel: /\b(?:descargando|procesando comando|lista de comandos|comando ejecutado|men[uú] de comandos|bot info)\b/i.test(text)
  };
}

async function confirmedByAi(key, signals) {
  if (pending.has(key) || pending.size >= 16) return false;
  pending.add(key);
  try {
    const { text } = await answerFromProxy(externalAiSettings("gpt"), null, {
      messages: [
        {
          role: "system",
          content: "Aplicá esta regla exacta a los datos JSON. Si interactive es true, respondé BOT. " +
            "Si interactive es false, respondé BOT únicamente cuando automationLabel sea true y formattedFields sea al menos 2. " +
            "En cualquier otro caso respondé NO. Devolvé una sola palabra."
        },
        { role: "user", content: JSON.stringify(signals) }
      ],
      timeout: 15_000,
      maxTokens: 200
    });
    return text.trim().toUpperCase() === "BOT";
  } catch {
    return false;
  } finally {
    pending.delete(key);
  }
}

export async function botReplyEvidence(sock, message, configuredPrefix, maxAge = 120_000) {
  const jid = message.from;
  if (!isJidGroup(jid) || message.fromMe || !message.quotedId) return;
  const sources = senderIds(message, sock);
  if (!sources.length) return;
  const signals = automationSignals(message);
  if (!signals.interactive && !(signals.automationLabel && signals.formattedFields >= 2)) return;

  // Only use the original group event. Reply payloads can contain fabricated quoted text.
  const original = await message.getQuotedMessage({ cachedOnly: true }).catch(() => null);
  if (!original || original.from !== jid || original.fromMe) return;
  const prompt = (original.body || "").trim();
  const prefix = getCommandPrefix(prompt, configuredPrefix) || /^[./#!]/.exec(prompt)?.[0];
  const name = prefix && /^([\p{L}\d][\p{L}\d_+-]{0,39})(?:\s|$)/u.exec(prompt.slice(prefix.length))?.[1].toLowerCase();
  if (!name) return;
  const age = Date.now() - Number(original.raw?.messageTimestamp) * 1000;
  if (!Number.isFinite(age) || age < -15_000 || age > maxAge) return;
  return { original, name, sources, signals };
}

export async function moderateUnofficialBot(sock, message, configuredPrefix, client) {
  const jid = message.from;
  if (!isJidGroup(jid)) return;
  const scope = communityScope(sock, jid);
  if (!readCommunity(scope).adminAi) return;
  const evidence = await botReplyEvidence(sock, message, configuredPrefix);
  if (!evidence) return;
  const { original, name, sources, signals } = evidence;
  const official = linkedGhostBotIds(client);
  if (sources.some(id => official.includes(id))) return;

  const senders = senderIds(original, sock);
  if (!senders.length || senders.some(id => sources.includes(id) || official.includes(id))) return;

  const group = await sock.groupMetadata(jid);
  const sourceMember = group.participants.find(member => identities(member).some(id => sources.includes(id)));
  const target = group.participants.find(member => identities(member).some(id => senders.includes(id)));
  if (!sourceMember || !target || sourceMember === target || !adminFor(group, botIds(sock)) ||
      identities(sourceMember).some(id => official.includes(id))) return;
  const ids = identities(target);
  if (adminFor(group, ids) || ids.some(id => official.includes(id))) return;
  if (client.commands.has(name)) {
    const replyTo = original.quotedId
      ? await original.getQuotedMessage({ cachedOnly: true }).catch(() => null) : null;
    const addressed = [...(original.mentionedIds || []), ...(replyTo ? senderIds(replyTo, sock) : [])];
    const sourceIds = identities(sourceMember);
    if (!addressed.some(id => identities({ id }).some(normalized => sourceIds.includes(normalized)))) return;
  }
  if (!await confirmedByAi(`${scope}|${original.key.id}`, signals)) return;

  const now = Date.now();
  const state = readCommunity(scope);
  if (!state.adminAi || ids.some(id => (state.muted?.[id] || 0) > now)) return;

  const warnings = { ...state.adminAiWarnings };
  const previous = Math.max(0, ...ids.map(id => warnings[id]?.count || 0));
  if (ids.some(id => warnings[id]?.command === original.key.id)) return;
  const count = Math.min(maxWarnings, previous + 1);
  const privateJid = ids.find(id => id.endsWith("@s.whatsapp.net")) || target.id;
  for (const id of ids) delete warnings[id];
  warnings[privateJid] = { count, command: original.key.id };
  setMemberMute(sock, jid, ids, now + tenMinutes, { adminAiWarnings: warnings });

  const next = count < maxWarnings ? "Si llegás a 3 advertencias, serás baneado del grupo."
    : "Alcanzaste el límite de advertencias. Serás expulsado del grupo.";
  try {
    await sock.sendMessage(privateJid, {
      text: `Usá el bot oficial. Tenés ${count}/${maxWarnings} advertencias y un silencio de 10 minutos. ${next}`
    });
  } finally {
    if (count === maxWarnings && readCommunity(scope).adminAi) {
      const current = await sock.groupMetadata(jid);
      if (readCommunity(scope).adminAi && adminFor(current, botIds(sock)) && !adminFor(current, ids)) {
        const [result] = await sock.groupParticipantsUpdate(jid, [target.id], "remove");
        if (Number(result?.status) !== 200) throw new Error("WhatsApp no confirmó la expulsión.");
      }
    }
  }
}
