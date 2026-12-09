import { adminFor, identities, memberTag, requireAdmin, resolveGroupMember } from "../utils/groupFeatures.js";
import { setMemberMute } from "../utils/groupMute.js";

const units = { m: 60_000, h: 3_600_000, d: 86_400_000 };

function muteCommand(enabled) {
  const name = enabled ? "mute" : "unmute";
  return {
    name, aliases: enabled ? ["silenciar"] : ["dessilenciar"],
    category: "group",
    description: enabled ? "Borra los mensajes de un integrante durante el tiempo indicado." : "Levanta el silencio de un integrante.",
    example: enabled ? ".mute @usuario 10m" : ".unmute @usuario",
    async execute({ sock, message, args }) {
      const group = await requireAdmin(sock, message, enabled);
      if (!group) return;
      const member = await resolveGroupMember(group, message, sock);
      if (!member) return;
      const ids = identities(member);
      if (enabled && adminFor(group, ids)) return message.reply("No se puede silenciar a un administrador.");
      let until = 0;
      let duration = "";
      if (enabled) {
        const values = args.filter(arg => !arg.startsWith("@"));
        duration = (values[0] || "10m").toLowerCase();
        const match = /^([1-9][0-9]*)(m|h|d)$/.exec(duration);
        const ms = match ? Number(match[1]) * units[match[2]] : NaN;
        until = Date.now() + ms;
        if (values.length > 1 || !Number.isSafeInteger(until) || until > 8_640_000_000_000_000) {
          return message.reply("Indicá una duración como 10m, 2h o 1d. Sin duración, se aplica por 10 minutos.");
        }
      }
      setMemberMute(sock, message.from, ids, until);
      const tag = memberTag(member.id);
      return message.reply(enabled ? `🔇 ${tag} quedó silenciado por ${duration}.` : `🔊 Se levantó el silencio de ${tag}.`,
        null, { mentions: [member.id] });
    }
  };
}

export default [
  muteCommand(true),
  muteCommand(false),
  {
    name: "del", aliases: ["borrarmensaje"], category: "group",
    description: "Elimina para todos el mensaje al que respondés.",
    async execute({ sock, message }) {
      if (!await requireAdmin(sock, message, true)) return;
      const quoted = message.hasQuotedMsg ? await message.getQuotedMessage().catch(() => null) : null;
      if (!quoted?.key?.id || quoted.key.remoteJid !== message.from) {
        return message.reply("Respondé al mensaje de este grupo que quieras borrar.");
      }
      await sock.sendMessage(message.from, { delete: quoted.key });
    }
  }
];
