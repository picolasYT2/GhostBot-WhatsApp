import { createHash } from "node:crypto";
import { isJidGroup } from "@whiskeysockets/baileys";
import { setAway, setChatTimer } from "../utils/chatFeatures.js";

const signs = ["aries", "tauro", "geminis", "cancer", "leo", "virgo", "libra", "escorpio", "sagitario", "capricornio", "acuario", "piscis"];
const signNames = ["Aries", "Tauro", "Géminis", "Cáncer", "Leo", "Virgo", "Libra", "Escorpio", "Sagitario", "Capricornio", "Acuario", "Piscis"];
const themes = [
  "Una conversación tranquila puede ayudarte a poner en palabras lo que venís pensando.",
  "Si te cuesta arrancar, probá con una tarea corta que te deje ver un avance.",
  "Dejá un rato libre para cambiar de aire y volver con más claridad.",
  "Puede ser un buen día para retomar esa idea que dejaste a medias.",
  "Escuchar otra opinión puede mostrarte una salida que no habías considerado.",
  "Dedicale un rato a algo que disfrutes sin ponerte una meta.",
  "Ordená tus pendientes antes de aceptar un compromiso nuevo.",
  "Una pregunta directa puede aclarar algo que venías dando por sentado.",
  "En vez de resolver todo de una, elegí qué merece tu atención hoy.",
  "Si algo te entusiasma, compartilo con alguien que tenga ganas de escucharte.",
  "Una pausa corta te puede ayudar a decidir con más calma.",
  "Probá una manera distinta de hacer algo que ya conocés."
];

const multipliers = { s: 1000, m: 60_000, h: 3_600_000 };

function normalizedWord(value) {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export default [
  {
    name: "horoscopo", aliases: ["horóscopo"], category: "game",
    description: "Muestra un horóscopo recreativo del día.",
    example: ".horoscopo leo",
    execute({ message, args }) {
      const sign = signs.indexOf(normalizedWord(args.join(" ").trim()));
      if (sign < 0) return message.reply("Elegí un signo. Ejemplo: .horoscopo leo");
      const day = new Intl.DateTimeFormat("es-AR", { dateStyle: "short", timeZone: "America/Argentina/Buenos_Aires" }).format(new Date());
      const value = createHash("sha256").update(`${day}|${sign}`).digest().readUInt32BE(0);
      return message.reply(`✦ *${signNames[sign]} · ${day}*\n\n${themes[value % themes.length]}\n\n_Horóscopo recreativo._`);
    }
  },
  {
    name: "temporizador", category: "tools", description: "Inicia una cuenta regresiva con aviso en el chat.",
    example: ".temporizador 5m",
    execute({ sock, message, args }) {
      const value = args.join("").toLowerCase();
      if (value === "cancelar") {
        const status = setChatTimer(sock, message, "", 0);
        return message.reply(status === "canceled" ? "Temporizador cancelado."
          : status === "sending" ? "El aviso del temporizador ya se está enviando." : "No tenés un temporizador activo en este chat.");
      }
      const match = /^(\d+)([smh])$/.exec(value);
      const time = match ? Number(match[1]) * multipliers[match[2]] : 0;
      if (time < 1000 || time > 86_400_000) return message.reply("Usá .temporizador 5m, .temporizador 30s o .temporizador 1h. El máximo es 24 horas.");
      const duration = `${Number(match[1])}${match[2]}`;
      const status = setChatTimer(sock, message, duration, time);
      if (status === "full") return message.reply("Hay demasiados temporizadores activos. Probá en un momento.");
      if (status === "sending") return message.reply("El aviso del temporizador anterior ya se está enviando.");
      return message.reply(`⏳ Temporizador ${status === "replaced" ? "reiniciado" : "iniciado"} por ${duration}. Te aviso en este chat. Para cancelarlo usá .temporizador cancelar.`);
    }
  },
  {
    name: "afk", category: "tools", description: "Marca tu ausencia y avisa a quien te mencione en el grupo.",
    example: ".afk Estudiando",
    execute({ sock, message, args }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .afk en el grupo donde querés activar el aviso.");
      const reason = args.join(" ").trim();
      if (reason.length > 240) return message.reply("El motivo puede tener hasta 240 caracteres.");
      if (normalizedWord(reason) === "volver") {
        setAway(sock, message, "");
        return message.reply("Ya figurás como disponible en este grupo.");
      }
      setAway(sock, message, reason || "Vuelvo en un rato.");
      return message.reply("💤 Ausencia activada en este grupo. Se desactiva cuando volvés a escribir o usás .afk volver.");
    }
  },
  {
    name: "ayudacomando", category: "main", description: "Explica un comando y muestra sus alias y un ejemplo.",
    example: ".ayudacomando ai",
    execute({ client, message, args, commandPrefix = "." }) {
      const name = (args[0] || "").replace(/^[.!/#]+/, "").trim().toLowerCase();
      if (!name) return message.reply(`Usá ${commandPrefix}ayudacomando ai. También podés buscar por alias.`);
      const command = client.commands.get(name);
      if (!command) return message.reply(`No encuentro ese comando. Mirá las opciones con ${commandPrefix}menu.`);
      const alias = (command.aliases || []).map(item => commandPrefix + item).join(", ");
      const example = command.example || command.description?.match(/Ejemplo:\s*(.+)/i)?.[1] ||
        command.description?.match(/\.[\p{L}][\p{L}\d-]*(?: [^.!?\n]+)?/u)?.[0] ||
        `.${command.name}`;
      return message.reply([
        `✦ *${commandPrefix}${command.name}*`,
        command.description || "Disponible en el menú.",
        alias ? `Alias · ${alias}` : "",
        `Ejemplo · ${example.startsWith(".") ? commandPrefix + example.slice(1) : example}`
      ].filter(Boolean).join("\n"));
    }
  }
];
