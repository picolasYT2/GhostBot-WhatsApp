import { communityScope, readCommunity, updateCommunity } from "../utils/communityState.js";
import { answerFromProxy, externalAiSettings } from "../utils/configuredAi.js";
import { botReplyEvidence } from "../utils/groupAdminAi.js";
import { identities, memberTag, requireAdmin, senderIds } from "../utils/groupFeatures.js";
import { linkedGhostBotIds } from "../utils/subbotManager.js";

const fifteenMinutes = 15 * 60_000;
const oneDay = 24 * 60 * 60_000;

async function invitation() {
  const fallback = "Por favor, conectate a Ghost Bot para seguir participando en el grupo.";
  try {
    const { text } = await answerFromProxy(externalAiSettings("gpt"),
      "Escribí solo una frase breve y amable en español rioplatense. Pedí por favor que vinculen la cuenta a Ghost Bot para seguir en el grupo. Sin enlaces, comandos ni amenazas.",
      { timeout: 12_000, maxTokens: 120 });
    const line = text.trim();
    if (line.length <= 140 && /^[\p{L}\p{M} ,.!¡]+$/u.test(line) &&
        /ghost bot/i.test(line) && /grupo/i.test(line) && /por favor/i.test(line) &&
        /vincul|conect/i.test(line) && !/expuls|bane|eliminar|bloque/i.test(line)) return line;
  } catch {}
  return fallback;
}

export default {
  name: "bots",
  category: "group",
  description: "Lista los bots vinculados y avisa a los bots detectados sin vínculo.",

  async execute({ client, sock = client.sock, message, config, commandPrefix }) {
    const group = await requireAdmin(sock, message);
    if (!group) return;
    const jid = message.from;
    const official = linkedGhostBotIds(client);
    const linked = group.participants.filter(member => identities(member).some(id => official.includes(id)));
    const unlinked = new Set();
    for (const candidate of client.recentGroupMessages(jid)) {
      const evidence = await botReplyEvidence(sock, candidate, config?.prefix, fifteenMinutes);
      if (!evidence) continue;
      const member = group.participants.find(item => identities(item).some(id => evidence.sources.includes(id)));
      if (!member || linked.includes(member)) continue;
      const senders = senderIds(evidence.original, sock);
      if (!senders.length || identities(member).some(id => senders.includes(id))) continue;
      unlinked.add(member);
    }

    const list = members => [...members].map(member => `• ${memberTag(member.id)}`).join("\n") || "Ninguno.";
    await message.reply([
      "🤖 *Bots del grupo*",
      `*Vinculados a Ghost Bot*\n${list(linked)}`,
      `*Sin vínculo detectados en los últimos 15 minutos*\n${list(unlinked)}`
    ].join("\n\n"), null, { mentions: [...linked, ...unlinked].map(member => member.id) });

    const scope = communityScope(sock, jid);
    const now = Date.now();
    const times = Object.fromEntries(Object.entries(readCommunity(scope).botInviteTimes || {})
      .filter(([, time]) => time > now - oneDay));
    const recipients = [...unlinked].filter(member => !identities(member).some(id => times[id]));
    if (!recipients.length) return;

    const text = `${await invitation()}\nMandá ${commandPrefix || "."}code en este chat para vincularte.`;
    const current = await sock.groupMetadata(jid);
    let sent = 0;
    for (const member of recipients) {
      const ids = identities(member);
      if (linkedGhostBotIds(client).some(id => ids.includes(id)) ||
          !current.participants.some(item => identities(item).some(id => ids.includes(id)))) continue;
      const target = ids.find(id => id.endsWith("@s.whatsapp.net")) || member.id;
      try {
        await sock.sendMessage(target, { text });
      } catch {
        continue;
      }
      times[target] = Date.now();
      updateCommunity(scope, { botInviteTimes: times });
      sent++;
    }
    await message.reply(`Avisos privados enviados: ${sent} de ${recipients.length}.`);
  }
};
