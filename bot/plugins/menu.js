import { readFile } from "node:fs/promises";
import { generateWAMessageFromContent, isJidGroup, prepareWAMessageMedia } from "@whiskeysockets/baileys";
import { JimpMime } from "jimp";
import { readProfilePhoto } from "../utils/profilePhoto.js";

const defaultPhoto = new URL("../assets/ghost-menu.jpg", import.meta.url);
const defaultThumbnail = new URL("../assets/ghost-menu-thumb.jpg", import.meta.url);

const categoryInfo = {
  main: ["Información", "Comandos principales", "general", "inicio", "informacion", "perfil", "profile"],
  ai: ["Inteligencia artificial", "Modelos de IA y creación de imágenes", "ia", "inteligenciaartificial"],
  game: ["Juegos", "Desafíos y juegos rápidos", "juegos"],
  tools: ["Herramientas", "QR, cálculo y texto", "herramientas", "utilidades", "utils"],
  search: ["Búsquedas", "Buscadores y consultas", "buscar", "busqueda", "busquedas"],
  download: ["Descargas", "Videos y audio", "downloads", "descarga", "descargas"],
  media: ["Multimedia", "Stickers, audio y conversiones", "multimedia", "convertir", "conversion", "stickers"],
  group: ["Grupos", "Herramientas de administración", "grupo", "grupos", "admin"],
  system: ["Sistema", "Estado y ajustes del bot", "sistema", "owner", "dev"],
  subbots: ["Subbots", "Vinculación y gestión", "subbot", "bots", "serbot", "sockets", "socket"]
};

function normalize(text) {
  return text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "").replace(/s$/, "");
}

function groupCommands(commands) {
  const categories = new Map();
  for (const command of commands) {
    const slug = command.category || "main";
    if (!categories.has(slug)) categories.set(slug, []);
    categories.get(slug).push(command);
  }
  return categories;
}

function resolveCategory(raw, categories) {
  const wanted = normalize(raw);
  return [...categories.keys()].find((slug) =>
    [slug, categoryInfo[slug]?.[0], ...(categoryInfo[slug] || []).slice(2)].some((name) => name && normalize(name) === wanted));
}

function listCategories(categories) {
  return [...categories.keys()].sort((a, b) => {
    const order = Object.keys(categoryInfo);
    const position = (key) => order.includes(key) ? order.indexOf(key) : order.length;
    return position(a) - position(b) || a.localeCompare(b);
  });
}


async function prepareMenuPhoto(sock) {
  const image = await readProfilePhoto(sock, { lookupTimeout: 1200, downloadTimeout: 1200 });
  let bytes, thumbnail, width, height;
  if (image) {
    if (image.width > 640 || image.height > 640) image.scaleToFit({ w: 640, h: 640 });
    ({ width, height } = image);
    bytes = await image.getBuffer(JimpMime.jpeg, { quality: 88 });
    thumbnail = await image.scaleToFit({ w: 96, h: 96 }).getBuffer(JimpMime.jpeg, { quality: 76 });
  } else {
    [bytes, thumbnail] = await Promise.all([readFile(defaultPhoto), readFile(defaultThumbnail)]);
    width = height = 512;
  }
  const { imageMessage } = await prepareWAMessageMedia({
    image: bytes, mimetype: "image/jpeg", width, height, jpegThumbnail: thumbnail
  }, { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 2500 });
  return imageMessage;
}

async function optionalMenuPhoto(sock) {
  if (!sock?.waUploadToServer || !sock.user?.id) return null;
  let timer;
  try {
    return await Promise.race([
      prepareMenuPhoto(sock),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), 5500); })
    ]);
  } catch (error) {
    console.warn("Foto del menú:", error.message);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function sendInteractiveMenu(sock, message, { title, button, groupText, showPhoto }) {
  const jid = message.from;
  const photo = showPhoto ? await optionalMenuPhoto(sock) : null;
  const interactiveMessage = {
    header: { title, hasMediaAttachment: Boolean(photo), ...(photo ? { imageMessage: photo } : {}) },
    body: { text: groupText },
    nativeFlowMessage: { buttons: [button], messageVersion: 1 }
  };
  const content = {
    viewOnceMessage: {
      message: {
        messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 },
        interactiveMessage
      }
    }
  };
  const quoted = !message.fromMe && message.raw?.key?.remoteJid === jid ? message.raw : undefined;
  const generated = generateWAMessageFromContent(jid, content, { userJid: sock.user.id, quoted });
  const additionalNodes = [{
    tag: "biz", attrs: {}, content: [{
      tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{
        tag: "native_flow", attrs: { v: "9", name: "mixed" }
      }]
    }]
  }];
  return sock.relayMessage(jid, generated.message, { messageId: generated.key.id, additionalNodes });
}

const maxInteractiveLength = 1024;
const maxTextLength = 3900;
const menuFrame = "✦ ─────── ◇ 👻 ◇ ─────── ✦";
const categoryTop = "╭─── ✧ ─────────────── ✧ ───╮";
const categoryBottom = "╰─── ✧ ─────────────── ✧ ───╯";

function displayName(value) {
  return String(value).replace(/[\r\n*_`]/g, "").trim().slice(0, 42);
}

function menuIntroduction({ message, client, botName, total }) {
  const name = displayName(message._data?.notifyName || message.raw?.pushName || "") || "visitante";
  const hour = Number(new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires", hour: "numeric", hourCycle: "h23"
  }).format(new Date()));
  const greeting = hour < 6 || hour >= 20 ? "Buenas noches" : hour < 12 ? "Buen día" : "Buenas tardes";
  const time = Math.floor(process.uptime());
  const type = client.isSubbot ? "Subbot" : "Principal";
  const salutation = `> ¡${greeting}, *${name}*! Soy *${botName}* 𖤐`;
  const duration = new Intl.ListFormat("es-AR").format([
    [Math.floor(time / 3600), "hora"], [Math.floor(time / 60) % 60, "minuto"], [time % 60, "segundo"]
  ].map(([amount, label]) => `${amount} ${label}${amount === 1 ? "" : "s"}`));
  return {
    full: [
      salutation, "", menuFrame,
      `✧ *ʙᴏᴛ* › ${botName}`,
      `◇ *ᴛɪᴘᴏ* › ${type}`,
      `☾ *ᴀᴄᴛɪᴠᴏ* › ${duration}`,
      `✦ *ᴄᴏᴍᴀɴᴅᴏs* › ${total}`,
      menuFrame
    ].join("\n"),
    short: [salutation, menuFrame, `◇ ${type} · Activo ${Math.floor(time / 3600)} h ${Math.floor(time / 60) % 60} min`].join("\n")
  };
}

function commandList(title, commands, prefix) {
  const rows = commands.map(command => {
    const names = [command.name, ...(command.aliases || [])].map(name => `*${prefix}${name}*`);
    const description = String(command.description || "Comando de Ghost Bot.").replace(/\s+/g, " ");
    const sample = command.example?.replace(/^[.!]/, prefix);
    return [`✦ ${names.join(" · ")}`, `> ${description}`, ...(sample ? [`> ↳ ${sample}`] : [])].join("\n");
  });
  return [`${categoryTop}\n◇ *${title.toUpperCase()}*`, ...rows, categoryBottom].join("\n\n");
}

function textPages(blocks) {
  const pages = [];
  let page = "";
  for (const block of blocks.flatMap(block => block.length > maxTextLength ? block.split("\n\n") : [block])) {
    const next = page ? `${page}\n\n${block}` : block;
    if (page && next.length > maxTextLength) {
      pages.push(page);
      page = block;
    } else {
      page = next;
    }
  }
  if (page) pages.push(page);
  return pages;
}

async function replyMenu({ socket, message }, menu) {
  if (menu.button && isJidGroup(message.from) && socket?.user?.id && socket.relayMessage &&
      menu.groupText.length <= maxInteractiveLength) {
    try {
      return await sendInteractiveMenu(socket, message, menu);
    } catch (error) {
      console.warn("Menú interactivo:", error.message);
    }
  }
  for (const page of textPages(menu.blocks)) await message.reply(page);
}

const menu = {
  name: "menu",
  aliases: ["help", "ayuda", "comandos", "allmenu", "menú"],
  category: "main",
  description: "Consulta los comandos y sus categorías.",
  example: ".menu descargas",

  async execute({ client, message, args, config, sock, commandPrefix }) {
    const socket = sock || client.sock;
    const prefix = commandPrefix || config.prefix || "!";
    const botName = displayName(config.botName || "") || "Ghost Bot";
    const command = `${prefix}menu`;
    const commands = [...new Set(client.commands.values())].sort((a, b) => a.name.localeCompare(b.name));
    const categories = groupCommands(commands);
    const rows = listCategories(categories).map(slug => ({
      slug,
      title: categoryInfo[slug]?.[0] || slug,
      description: `${categoryInfo[slug]?.[1] || "Comandos"} · ${categories.get(slug).length}`,
      id: `${command} ${slug}`
    }));
    const input = args.join(" ").trim();
    const complete = /^completo$/i.test(input);
    const category = resolveCategory(input.replace(/^cats\s+/i, ""), categories);
    const categoryButton = {
      name: "single_select",
      buttonParamsJson: JSON.stringify({ title: "Ver categorías", sections: [{ title: "Categorías", rows }] })
    };
    const intro = menuIntroduction({ message, client, botName, total: commands.length });
    if (/^cats$/i.test(input)) {
      const list = rows.map(row => `✦ *${row.title}* · ${row.id}`).join("\n");
      const groupText = `◇ *CATEGORÍAS*\n\n${list}`;
      return replyMenu({ socket, message }, { title: botName, blocks: [intro.full, groupText], groupText, button: categoryButton });
    }
    if (input && !category && !complete) {
      return message.reply(`No encontré esa categoría. Usá *${command} cats* para verlas.`);
    }
    if (category) {
      const title = rows.find(row => row.slug === category).title;
      const listing = commandList(title, categories.get(category), prefix);
      const groupText = `${listing}\n\n> Volvé con *${command}*.`;
      return replyMenu({ socket, message }, {
        title, blocks: [groupText], groupText,
        button: {
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({ display_text: "Volver al menú", id: command })
        }
      });
    }

    const help = [
      "◇ *GUÍA DE COMANDOS*",
      `> *${command} cats* · Ver categorías`,
      `> *${prefix}code* por privado · Vincular un subbot`
    ].join("\n");
    const blocks = [intro.full, help, ...rows.map(({ slug, title }) => commandList(title, categories.get(slug), prefix))];
    if (complete) return replyMenu({ socket, message }, { blocks });

    const smallTitle = `◇ *COMANDOS* · ${commands.length}\n> Alias y detalles en *${command} completo*.`;
    const compact = rows.map(({ slug, title }) => {
      const names = categories.get(slug).map(item => prefix + item.name).join(" ");
      return `✧ *${title}*\n${names}`;
    }).join("\n\n");
    const compactText = `${smallTitle}\n\n${compact}`;
    const groupText = [`${intro.short}\n\n${compactText}`, compactText,
      `${smallTitle}\n\n${commands.map(item => prefix + item.name).join(" ")}`]
      .find(text => text.length <= maxInteractiveLength) || compactText;
    return replyMenu({ socket, message }, { title: botName, blocks, groupText, showPhoto: true, button: categoryButton });
  }
};

export default menu;
