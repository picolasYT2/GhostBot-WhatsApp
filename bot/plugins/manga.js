import { sanitizeFileName } from "../utils/fare.js";
import {
  MangaDexError, downloadMangaChapter, listMangaChapters, mangaDexId, mangaTitle, searchManga
} from "../utils/mangaDex.js";

const pageSize = 8;
const documentType = "application/zip";

export default {
  name: "manga",
  aliases: ["mangas"],
  category: "download",
  description: "Busca mangas, lista capítulos por idioma y los descarga en ZIP.",

  async execute({ args, message, commandPrefix, config, sock, client, MessageMedia }) {
    const command = `${commandPrefix || config?.prefix || "."}manga`;
    const [action, input, language = "auto", pageArg = "1"] = args;
    const usage = `📚 MangaDex\n` +
      `${command} <título> · Buscar\n` +
      `${command} caps <enlace o ID del manga> [idioma] [página] · Ver capítulos\n` +
      `${command} descargar <enlace o ID del capítulo> · Recibir ZIP\n` +
      "Idiomas: es (español), es-la (latino) y en (inglés). Por defecto muestra ambos en español.";
    if (!action) return message.reply(usage);

    try {
      if (action.toLowerCase() === "descargar") {
        const id = mangaDexId(input, "chapter");
        if (!id || args.length !== 2) return message.reply(usage);
        const { title, chapter, credit, zip } = await downloadMangaChapter(id, text => message.reply(text));
        const fileName = `${sanitizeFileName(`${title} - ${chapter}`.replace(/[\u0000-\u001f\u007f]/g, " "))}.zip`;
        const socket = sock || client?.sock;
        if (socket?.sendMessage) {
          const quoted = !message.fromMe && message.raw?.key?.remoteJid === message.from ? { quoted: message.raw } : {};
          return await socket.sendMessage(message.from, {
            document: zip, mimetype: documentType, fileName, caption: credit
          }, { ...quoted, mediaUploadTimeoutMs: 60_000 });
        }
        return await message.reply(new MessageMedia(documentType, zip.toString("base64"), fileName),
          undefined, { caption: credit });
      }

      if (action.toLowerCase() === "caps") {
        const id = mangaDexId(input, "title");
        const page = Number(pageArg);
        const offset = (page - 1) * pageSize;
        const lang = language.toLowerCase();
        if (!id || args.length > 4 || !/^\d+$/.test(pageArg) || page < 1 || offset + pageSize > 10_000
          || (lang !== "auto" && !/^[a-z]{2}(?:-[a-z]{2})?$/.test(lang))) return message.reply(usage);
        const languages = lang === "auto" ? ["es-la", "es"] : [lang];
        const { data, total } = await listMangaChapters(id, languages, offset, pageSize);
        const available = data.filter(chapter => !chapter.attributes.externalUrl && chapter.attributes.pages > 0);
        const chapters = available.map(({ id, attributes }) => [
          `• ${attributes.chapter == null ? "Especial" : `Capítulo ${attributes.chapter}`} · ${attributes.translatedLanguage} · ${attributes.pages} págs.`,
          `  ${command} descargar ${id}`
        ].join("\n"));
        const next = offset + pageSize < total && offset + 2 * pageSize <= 10_000
          ? `Siguiente: ${command} caps ${id} ${lang} ${page + 1}` : "";
        if (!chapters.length && !next) {
          return message.reply(`MangaDex no encontró capítulos descargables en esta página y ese idioma. Probá ${command} caps ${id} en`);
        }
        return message.reply([`📚 Capítulos en MangaDex · ${languages.join(" / ")} · pág. ${page}`, ...chapters, next]
          .filter(Boolean).join("\n\n"));
      }

      const query = (action.toLowerCase() === "buscar" ? args.slice(1) : args).join(" ").trim();
      if (!query || query.length > 150) return message.reply(usage);
      const results = await searchManga(query);
      if (!results.length) return message.reply("MangaDex no encontró títulos. Probá con otro nombre.");
      const rows = results.map(({ id, attributes }, index) => [
        `${index + 1}. ${mangaTitle(attributes)}`, `https://mangadex.org/title/${id}`, `${command} caps ${id}`
      ].join("\n"));
      return message.reply(["📚 Resultados de MangaDex", ...rows].join("\n\n"));
    } catch (error) {
      if (error instanceof MangaDexError) return message.reply(error.message);
      console.warn("[manga]", error.message);
      return message.reply("No pude completar el pedido en MangaDex. Probá de nuevo en un rato.");
    }
  }
};
