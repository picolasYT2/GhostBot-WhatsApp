import { readFile } from "node:fs/promises";
import { generateWAMessageFromContent, getDevice, isJidGroup, prepareWAMessageMedia } from "@whiskeysockets/baileys";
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

function groupCommands(client) {
  const commands = [...new Set(client.commands.values())];
  const categories = new Map();
  for (const command of commands.sort((a, b) => a.name.localeCompare(b.name))) {
    const slug = command.category || "main";
    if (!categories.has(slug)) categories.set(slug, []);
    categories.get(slug).push(command);
  }
  return categories;
}

function resolveCategory(raw, categories) {
  const wanted = normalize(raw);
  return [...categories.keys()].find((slug) =>
    [slug, ...(categoryInfo[slug] || []).slice(2)].some((name) => normalize(name) === wanted));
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

// Decorative frames adapted from iamDestroy/YukiBot-MD (MIT).
const frameTop = "╭┈ࠢ͜┅ࠦ͜͜╾݊͜─ؕ͜─ׄ͜─֬͜─֟͜─֫͜─ׄ͜─ؕ͜─݊͜┈ࠦ͜┅ࠡ͜͜┈࠭͜͜۰۰͜۰";
const frameBottom = "╰ׅ┈ࠢ͜─ׄ͜─ׄ֟፝͜─ׄ͜─ׄ͜╴ ⋱࣭ ᩴ  ⋮֔   ᩴ ⋰╶͜─ׄ͜─ׄ֟፝͜─ׄ͜─ׄ͜┈ࠢ͜╯ׅ";
const sectionBottom = "╰ׅ͜─֟͜─͜─ٞ͜─͜─๊͜─͜─๋͜─⃔═̶፝֟͜═̶⃔─๋͜─͜─͜─๊͜─ٞ͜─͜─֟͜┈ࠢ͜╯ׅ";

function menuIntroduction({ message, client, config, prefix, title, total }) {
  const name = String(message._data?.notifyName || message.raw?.pushName || "Usuario")
    .replace(/[\r\n*_`]/g, "").slice(0, 42);
  const now = new Intl.DateTimeFormat("es-AR", {
    timeZone: "America/Argentina/Buenos_Aires", dateStyle: "medium", timeStyle: "short"
  }).format(new Date());
  const time = Math.floor(process.uptime());
  const uptime = `${Math.floor(time / 3600)}h ${Math.floor(time / 60) % 60}m ${time % 60}s`;
  const device = message.raw?.key?.id ? getDevice(message.raw.key.id) : null;
  return [
    `> 𖧧 ¡Hola! *${name}*, soy *${config.botName || "Ghost Bot"}*. ${title ? "Comandos de *" + title + "*." : "Acá tenés la lista de comandos. *(˶ᵔ ᵕ ᵔ˶)*"}`,
    "", frameTop,
    `│✿ *ᴅᴇᴠᴇʟᴏᴘᴇʀ ::* ${config.ownerName || "Picolas"}`,
    `│ꕥ *ᴛʏᴘᴇ ::* ${client.isSubbot ? "Sub Bot" : "Principal/Owner"}`,
    "│⸙ *ᴠᴇʀsɪᴏɴ ::* 0.7.5",
    `│⚘ *sʏsᴛᴇᴍ/ᴏᴘʀ ::* ${device || "WhatsApp"}`,
    `│○ *ᴛɪᴍᴇ ::* ${now}`,
    `│𓏸 *ᴜᴘᴛɪᴍᴇ ::* ${uptime} · ${total} comandos`,
    frameBottom,
    `> Vinculá un subbot con *${prefix}code* o *${prefix}code qr*.`,
    "‧꒷︶꒷꒥꒷‧₊˚꒷︶꒷꒥꒷︶꒷˚₊‧꒷꒥꒷︶꒷‧"
  ].join("\n");
}

function commandList(title, description, commands, prefix) {
  const rows = commands.flatMap(command => {
    const names = [command.name, ...(command.aliases || [])].map(name => prefix + name);
    return [`ꕤ *${names.join(" » ")}*`, `> ${command.description || "Comando de Ghost Bot."}`];
  });
  return [`╭┈ࠢ͜─ׄ֟፝͜─ׄ͜─ׄ͜╴𐔌 *${title.toUpperCase()}* 𐦯╶͜─ׄ͜─ׄ֟፝͜─ׄ͜─ׄ͜`,
    `> ✐ ${description}`, ...rows, sectionBottom].join("\n");
}

async function replyMenu({ socket, message }, menu) {
  if (isJidGroup(message.from) && socket?.user?.id && socket.relayMessage) {
    try {
      return await sendInteractiveMenu(socket, message, menu);
    } catch (error) {
      console.warn("Menú interactivo:", error.message);
    }
  }
  return message.reply(menu.text);
}

const menu = {
  name: "menu",
  aliases: ["help", "ayuda", "comandos", "allmenu", "menú"],
  category: "main",
  description: "Muestra los comandos por categoría.",

  async execute({ client, message, args, config, sock, commandPrefix }) {
    const socket = sock || client.sock;
    const prefix = commandPrefix || config.prefix || "!";
    const categories = groupCommands(client);
    const order = listCategories(categories);
    const category = resolveCategory(args.join(" ").trim(), categories);
    if (args.length && !category) {
      return message.reply(`Categoría no encontrada. Escribí ${prefix}menu para ver todas las categorías.`);
    }

    if (category) {
      const commands = categories.get(category);
      const [title, description] = categoryInfo[category] || [category, "Comandos"];
      const intro = menuIntroduction({ message, client, config, prefix, title, total: commands.length });
      const listing = commandList(title, description, commands, prefix);
      return replyMenu({ socket, message }, {
        title,
        text: [intro, listing, `> Volvé con ${prefix}menu.`].join("\n\n"),
        groupText: listing.length <= 1000 ? listing : commands.map(command => `• ${prefix}${command.name}`).join("\n"),
        button: {
          name: "quick_reply",
          buttonParamsJson: JSON.stringify({ display_text: "Volver al menú", id: `${prefix}menu` })
        }
      });
    }

    const rows = order.map((slug) => ({
      slug,
      title: categoryInfo[slug]?.[0] || slug,
      description: `${categoryInfo[slug]?.[1] || "Comandos"} · ${categories.get(slug).length}`,
      id: `${prefix}menu ${slug}`
    }));
    const total = [...categories.values()].reduce((sum, commands) => sum + commands.length, 0);
    const intro = menuIntroduction({ message, client, config, prefix, total });
    const sections = order.map(slug => {
      const [title, description] = categoryInfo[slug] || [slug, "Comandos"];
      return commandList(title, description, categories.get(slug), prefix);
    });
    const groupCategories = rows.map(row => `• ${row.title} · ${row.id}`).join("\n");
    const groupText = `${intro}\n\n${groupCategories}`;
    return replyMenu({ socket, message }, {
      title: config.botName || "Ghost Bot",
      text: [intro, ...sections, `Para ver detalles: ${prefix}menu tools`].join("\n\n"),
      showPhoto: true,
      groupText: groupText.length <= 1000 ? groupText : `Categorías del menú\n\n${groupCategories}`,
      button: {
        name: "single_select",
        buttonParamsJson: JSON.stringify({ title: "Ver categorías", sections: [{ title: "Categorías", rows }] })
      }
    });
  }
};

export default menu;
