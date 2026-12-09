import { isJidGroup } from "@whiskeysockets/baileys";
import { communityScope, readCommunity, updateCommunity } from "../utils/communityState.js";
import { adminFor, botIds, groupAdmins, identities, memberTag } from "../utils/groupFeatures.js";
import { setGroupPromo } from "../utils/groupPromos.js";

async function requireAdmin(sock, message, needsBotAdmin = false) {
  if (!isJidGroup(message.from)) {
    await message.reply("Usá este comando en un grupo.");
    return null;
  }
  const group = await sock.groupMetadata(message.from);
  const bot = botIds(sock);
  const sender = message.fromMe ? bot : identities({ id: message.author, lid: message.key?.participantAlt });
  if (!adminFor(group, sender)) {
    await message.reply("Solo los administradores del grupo pueden hacer este cambio.");
    return null;
  }
  if (needsBotAdmin && !adminFor(group, bot)) {
    await message.reply("Ghost Bot también tiene que ser administrador del grupo.");
    return null;
  }
  return group;
}

function greetingCommand(name, field, defaultText, description) {
  return {
    name, category: "group", description, example: `.${name} ${defaultText}`,
    async execute({ message, args, sock }) {
      if (!await requireAdmin(sock, message)) return;
      const scope = communityScope(sock, message.from);
      const value = args.join(" ").trim();
      if (!value) {
        const current = readCommunity(scope)[field];
        return message.reply(current ? `Mensaje activo: ${current}`
          : `Desactivado. Usá .${name} activar o .${name} ${defaultText}`);
      }
      if (value.length > 500) return message.reply("El mensaje puede tener hasta 500 caracteres.");
      const action = value.toLowerCase();
      const current = readCommunity(scope);
      if (action === "desactivar") {
        const text = current[field];
        updateCommunity(scope, { [field]: "", ...(text ? { [field + "Template"]: text } : {}) });
        return message.reply("Mensaje automático desactivado.");
      }
      const text = action === "activar" ? current[field] || current[field + "Template"] || defaultText : value;
      updateCommunity(scope, { [field]: text });
      return message.reply(`Mensaje automático activado:\n${text}`);
    }
  };
}

function announcementCommand(name, close) {
  return {
    name, category: "group",
    description: close ? "Deja el envío de mensajes solo para administradores." : "Habilita los mensajes de todos los integrantes.",
    async execute({ message, sock }) {
      const group = await requireAdmin(sock, message, true);
      if (!group) return;
      if (Boolean(group.announce) !== close) await sock.groupSettingUpdate(message.from, close ? "announcement" : "not_announcement");
      return message.reply(close ? "🔒 Grupo cerrado. Solo pueden escribir los administradores."
        : "🔓 Grupo abierto. Todos los integrantes pueden escribir.");
    }
  };
}

export default [
  {
    name: "promo", category: "group",
    description: "Programa la promoción de Ghost Bot en el grupo.",
    example: ".promo 10m",
    async execute({ message, args, sock, commandPrefix = "." }) {
      if (!isJidGroup(message.from)) return message.reply("Usá este comando en un grupo.");
      const command = `${commandPrefix}promo`;
      const scope = communityScope(sock, message.from);
      const action = args.join(" ").trim().toLowerCase();
      if (!action || action === "estado") {
        const interval = readCommunity(scope).promoInterval;
        return message.reply(interval
          ? `Promoción activa cada ${interval / 60_000} minutos. Para apagarla, usá ${command} off.`
          : `Promoción apagada. Un administrador puede activarla con ${command} 10m.`);
      }
      const disable = action === "off" || action === "desactivar";
      const match = /^(\d+)(m|h)$/.exec(action);
      const interval = match ? Number(match[1]) * (match[2] === "h" ? 3_600_000 : 60_000) : 0;
      if (!disable && (interval < 60_000 || interval > 2_147_483_647)) {
        return message.reply(`Indicá cada cuánto querés enviar el mensaje. Ejemplos ${command} 10m o ${command} 2h.`);
      }
      if (!await requireAdmin(sock, message)) return;
      updateCommunity(scope, { promoInterval: interval });
      setGroupPromo(sock, message.from, interval);
      return message.reply(disable
        ? "Promoción desactivada en este grupo."
        : `Promoción activada en este grupo cada ${interval / 60_000} minutos.`);
    }
  },
  {
    name: "moderacion", aliases: ["modai"], category: "group",
    description: "Configura los avisos automáticos por insultos o lenguaje explícito.",
    async execute({ message, args, sock, commandPrefix = "." }) {
      if (!isJidGroup(message.from)) return message.reply("Usá este comando en un grupo.");
      const scope = communityScope(sock, message.from);
      const action = args.join(" ").trim().toLowerCase();
      if (!action || action === "estado") {
        const enabled = readCommunity(scope).aiModeration !== false;
        return message.reply(`La moderación automática está ${enabled ? "activada" : "desactivada"}. Los administradores pueden cambiarla con ${commandPrefix}moderacion activar o desactivar.`);
      }
      if (action !== "activar" && action !== "desactivar") {
        return message.reply(`Usá ${commandPrefix}moderacion activar, desactivar o estado.`);
      }
      if (!await requireAdmin(sock, message)) return;
      const enabled = action === "activar";
      updateCommunity(scope, { aiModeration: enabled });
      return message.reply(`Moderación automática ${enabled ? "activada" : "desactivada"}.`);
    }
  },
  {
    name: "encuesta", aliases: ["poll"], category: "group",
    description: "Crea una encuesta nativa. Ejemplo: .encuesta ¿Qué jugamos?|Minecraft|Roblox.",
    async execute({ client, sock = client.sock, message, args }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .encuesta en un grupo.");
      const [name, ...values] = args.join(" ").split("|").map(part => part.trim());
      if (!name || name.length > 240 || values.length < 2 || values.length > 12 ||
          values.some(option => !option || option.length > 100) || new Set(values.map(option => option.toLowerCase())).size !== values.length) {
        return message.reply("Ingresá una pregunta y entre 2 y 12 opciones distintas. Ejemplo: .encuesta ¿Qué jugamos?|Minecraft|Roblox");
      }
      return sock.sendMessage(message.from, { poll: { name, values, selectableCount: 1 } });
    }
  },
  {
    name: "infogrupo", aliases: ["groupinfo", "infogp"], category: "group",
    description: "Muestra el nombre, participantes y configuración del grupo.",
    async execute({ client, sock = client.sock, message }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .infogrupo en un grupo.");
      const group = await sock.groupMetadata(message.from);
      const admins = group.participants.filter(item => ["admin", "superadmin"].includes(item.admin)).length;
      return message.reply([
        "╭─ ✦ *Información del grupo*",
        `│ *${group.subject || "Grupo de WhatsApp"}*`,
        `│ Participantes • ${group.participants.length}`,
        `│ Administradores • ${admins}`,
        `│ Mensajes • ${group.announce ? "Solo administradores" : "Todos"}`,
        "╰──────────"
      ].join("\n"));
    }
  },
  {
    name: "link", aliases: ["linkgroup", "linkgrupo"], category: "group",
    description: "Muestra el enlace del grupo a pedido de un administrador.",
    async execute({ client, sock = client.sock, message }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .link en un grupo.");
      const group = await sock.groupMetadata(message.from);
      const bot = identities(sock.user);
      const sender = message.fromMe ? bot : identities({
        id: message.author,
        lid: message.key?.participantAlt
      });
      if (!adminFor(group, sender) || !adminFor(group, bot)) {
        return message.reply("Para ver el enlace, tanto vos como el bot tienen que ser administradores.");
      }
      const code = await sock.groupInviteCode(message.from);
      if (!/^[a-zA-Z0-9_-]+$/.test(code || "")) return message.reply("WhatsApp no devolvió el enlace del grupo.");
      return message.reply(`✦ Invitación del grupo\nhttps://chat.whatsapp.com/${code}`);
    }
  },
  greetingCommand("bienvenida", "welcome", "¡Hola, @usuario!", "Saluda automáticamente a quienes entran al grupo."),
  greetingCommand("despedida", "farewell", "Hasta pronto, @usuario.", "Avisa cuando alguien sale del grupo."),
  {
    name: "reglas", category: "group", description: "Muestra las reglas guardadas del grupo.",
    execute({ message, sock }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .reglas en un grupo.");
      const rules = readCommunity(communityScope(sock, message.from)).rules;
      return message.reply(rules ? `✦ *Reglas del grupo*\n\n${rules}` : "Todavía no hay reglas guardadas.");
    }
  },
  {
    name: "setreglas", category: "group", description: "Guarda las reglas del grupo.",
    example: ".setreglas Respetá a los demás y evitá el spam.",
    async execute({ message, args, sock }) {
      const rules = (message.body?.trim().match(/^\S+\s+([\s\S]+)$/)?.[1] || args.join(" ")).trim();
      if (!rules || rules.length > 3500) return message.reply("Escribí .setreglas seguido de las reglas del grupo (máximo 3500 caracteres).");
      if (!await requireAdmin(sock, message)) return;
      updateCommunity(communityScope(sock, message.from), { rules });
      return message.reply("Reglas guardadas. Podés verlas con .reglas.");
    }
  },
  {
    name: "antilink", category: "group",
    description: "Avisa a los administradores cuando se comparte una invitación a otro grupo.",
    example: ".antilink activar",
    async execute({ message, args, sock }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .antilink en un grupo.");
      const scope = communityScope(sock, message.from);
      const action = args.join(" ").trim().toLowerCase();
      if (!action) return message.reply(readCommunity(scope).antiLink ? "Antilink activo." : "Antilink desactivado.");
      if (!["activar", "desactivar"].includes(action)) return message.reply("Usá .antilink activar o .antilink desactivar.");
      const active = action === "activar";
      if (!await requireAdmin(sock, message, active)) return;
      updateCommunity(scope, { antiLink: active });
      return message.reply(active ? "Antilink activo. Voy a avisar si se comparte un enlace a otro grupo." : "Antilink desactivado.");
    }
  },
  {
    name: "admins", category: "group", description: "Muestra a los administradores del grupo.",
    async execute({ message, sock }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .admins en un grupo.");
      const group = await sock.groupMetadata(message.from);
      const ids = groupAdmins(group).map(member => identities(member)[0]).filter(Boolean);
      if (!ids.length) return message.reply("WhatsApp no devolvió la lista de administradores.");
      return sock.sendMessage(message.from, { text: `✦ *Administradores*\n${ids.map(id => "• " + memberTag(id)).join("\n")}`, mentions: ids });
    }
  },
  announcementCommand("cerrargrupo", true),
  announcementCommand("abrirgrupo", false)
];
