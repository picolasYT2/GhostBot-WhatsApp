import { adminFor, identities, memberTag, requireAdmin, resolveGroupMember } from "../utils/groupFeatures.js";

export default {
  name: "kick",
  aliases: ["expulsar"],
  category: "group",
  description: "Expulsa del grupo a la persona mencionada o citada.",

  async execute({ sock, message }) {
    const group = await requireAdmin(sock, message, true);
    if (!group) return;
    const target = await resolveGroupMember(group, message, sock);
    if (!target) return;
    if (adminFor(group, identities(target))) return message.reply("No se puede expulsar a un administrador con este comando.");
    const [result] = await sock.groupParticipantsUpdate(message.from, [target.id], "remove");
    if (Number(result?.status) !== 200) return message.reply("WhatsApp no confirmó la expulsión.");
    return message.reply(`👢 ${memberTag(target.id)} fue expulsado del grupo.`, null, { mentions: [target.id] });
  }
};
