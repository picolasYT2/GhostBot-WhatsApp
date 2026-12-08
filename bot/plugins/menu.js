import { sendMenuPoll } from "../utils/menuPoll.js";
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

async function sendInteractiveMenu(sock, jid, { title, button, buttonHint }) {
  const interactiveMessage = {
    header: { title, hasMediaAttachment: false },
    body: { text: buttonHint },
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
  const generated = generateWAMessageFromContent(jid, content, { userJid: sock.user.id });
  const additionalNodes = [{
    tag: "biz", attrs: {}, content: [{
      tag: "interactive", attrs: { type: "native_flow", v: "1" }, content: [{
        tag: "native_flow", attrs: { v: "9", name: "mixed" }
      }]
    }]
  }];
  if (!isJidGroup(jid)) additionalNodes.push({ tag: "bot", attrs: { biz_bot: "1" } });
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
  const fallback = menu.text;
  let sent = false;
  if (menu.showPhoto) {
    const image = await optionalMenuPhoto(socket);
    if (image) {
      try {
        const caption = fallback.length <= 980 ? fallback : menu.intro;
        const content = { imageMessage: { ...image, caption } };
        const outgoing = generateWAMessageFromContent(message.from, content, { userJid: socket.user.id });
        await socket.relayMessage(message.from, outgoing.message, { messageId: outgoing.key.id });
        sent = caption === fallback;
      } catch (error) {
        console.warn("Menú con foto:", error.message);
      }
    }
  }
  if (!sent) await message.reply(fallback);

  // The client can silently omit an accepted native-flow message, including in
  // the linked account's self-chat. Send controls after the readable menu.
  if (menu.button && socket?.user?.id && socket.relayMessage) {
    void sendInteractiveMenu(socket, message.from, menu)
      .catch((error) => console.warn("Botones del menú:", error.message));
  }
}

const menu = {
  name: "menu",
  aliases: ["help", "ayuda", "comandos", "allmenu", "menú"],
  category: "main",
  description: "Muestra los comandos por categoría.",

  async execute({ client, message, args, config, sock, commandPrefix, pollMode = false }) {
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
      return replyMenu({ socket, message }, {
        title, intro,
        text: [intro, commandList(title, description, commands, prefix),
          `> Volvé con ${prefix}${pollMode ? "menu2" : "menu"}.`].join("\n\n"),
        buttonHint: "Volvé al inicio para elegir otra categoría.",
        button: pollMode ? null : {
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
    await replyMenu({ socket, message }, {
      title: config.botName || "Ghost Bot",
      intro,
      text: [intro, ...sections, `Para ver detalles: ${prefix}${pollMode ? "menu2" : "menu"} tools`].join("\n\n"),
      showPhoto: true,
      buttonHint: "Abrí la lista de categorías.",
      button: pollMode ? null : {
        name: "single_select",
        buttonParamsJson: JSON.stringify({ title: "Ver categorías", sections: [{ title: "Categorías", rows }] })
      }
    });
    if (pollMode) {
      try {
        await sendMenuPoll(socket, message, rows, (slug) => menu.execute({
          client, message, args: [slug], config, sock: socket, commandPrefix: prefix, pollMode: true
        }));
      } catch (error) {
        console.warn("Encuesta del menú:", error.message);
      }
    }
  }
};

export default menu;
