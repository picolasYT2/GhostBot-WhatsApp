import { isJidGroup, jidNormalizedUser } from "@whiskeysockets/baileys";
import { communityScope, readCommunity } from "./communityState.js";

const lastAlert = new Map();

export function identities(account) {
  return [account?.id, account?.lid, account?.phoneNumber, account?.pn]
    .map(jidNormalizedUser).filter(Boolean);
}

export function groupAdmins(group) {
  return group.participants.filter(member => ["admin", "superadmin"].includes(member.admin));
}

export function adminFor(group, ids) {
  return groupAdmins(group).some(member => identities(member).some(jid => ids.includes(jid)));
}

export function botIds(sock) {
  return [...identities(sock.user), ...identities(sock.authState?.creds?.me)];
}

export function memberTag(jid) {
  return "@" + jid.split("@")[0];
}

export async function greetGroupMembers(sock, { id, participants, action }) {
  if (!isJidGroup(id) || !["add", "remove"].includes(action)) return;
  const settings = readCommunity(communityScope(sock, id));
  const template = action === "add" ? settings.welcome : settings.farewell;
  if (!template) return;
  const bot = botIds(sock);
  const members = [...new Set((participants || []).flatMap(member => {
    const ids = typeof member === "string" ? identities({ id: member }) : identities(member);
    return ids.length && !ids.some(jid => bot.includes(jid)) ? [ids[0]] : [];
  }))];
  if (!members.length) return;
  const tags = members.map(memberTag).join(", ");
  const text = template.includes("@usuario") ? template.replaceAll("@usuario", tags) : `${template} ${tags}`;
  await sock.sendMessage(id, { text, mentions: members });
}

export async function checkGroupLinks(sock, message) {
  if (!isJidGroup(message.from) || message.fromMe || !message.body) return;
  const links = [...message.body.matchAll(/(?:^|[^\w./@-])(?:https?:\/\/)?chat\.whatsapp\.com\/([A-Za-z0-9_-]{16,})(?![A-Za-z0-9_-])/gi)];
  if (!links.length) return;
  const scope = communityScope(sock, message.from);
  if (!readCommunity(scope).antiLink || (lastAlert.get(scope) || 0) > Date.now()) return;
  const ownCode = await sock.groupInviteCode(message.from);
  if (!ownCode || links.every(([, code]) => code === ownCode)) return;
  const group = await sock.groupMetadata(message.from);
  const bot = botIds(sock);
  const mentions = groupAdmins(group).flatMap(member => {
    const ids = identities(member);
    return ids.length && !ids.some(id => bot.includes(id)) ? [ids[0]] : [];
  });
  if ((lastAlert.get(scope) || 0) > Date.now()) return;
  if (lastAlert.size >= 500) lastAlert.delete(lastAlert.keys().next().value);
  lastAlert.set(scope, Date.now() + 20_000);
  const tags = mentions.map(memberTag).join(" ");
  await sock.sendMessage(message.from, {
    text: ["⚠️ Se detectó una invitación a otro grupo de WhatsApp.", tags].filter(Boolean).join("\n"),
    mentions
  }, { quoted: message.raw });
}
