import { readFile } from "node:fs/promises";
import { getYoutubeUrl, sanitizeFileName } from "./fare.js";
import { withYoutubeDownload } from "./ytmp4Site.js";

const inProgress = new Set();

export function youtubeDownloadCommand(format, aliases) {
  const name = `yt${format}`;
  const isVideo = format === "mp4";
  const mimetype = isVideo ? "video/mp4" : "audio/mpeg";
  return {
    name, aliases, category: "download",
    description: isVideo ? "Descarga un video de YouTube en MP4." : "Descarga el audio de YouTube en MP3.",

    async execute({ message, args, config, commandPrefix, MessageMedia, sock, client }) {
      const text = args.join(" ").trim();
      const command = `${commandPrefix || config?.prefix || "."}${name}`;
      if (!text) return message.reply(`Usá ${command} seguido de un enlace o un nombre de YouTube.`);
      if (inProgress.has(message.from) || inProgress.size >= 2) {
        return message.reply("Hay descargas en curso. Esperá un momento y volvé a probar.");
      }
      inProgress.add(message.from);
      try {
        const url = await getYoutubeUrl(text);
        await message.reply(`Preparando ${format.toUpperCase()}…`);
        await withYoutubeDownload(url, format, async ({ file, title }) => {
          const filename = `${sanitizeFileName(title.replace(/[\u0000-\u001f\u007f]/g, ""))}.${format}`;
          const socket = sock || client?.sock;
          if (socket?.sendMessage) {
            const quoted = !message.fromMe && message.raw?.key?.remoteJid === message.from ? { quoted: message.raw } : {};
            const media = isVideo ? { video: { url: file }, caption: filename } : { audio: { url: file }, ptt: false };
            await socket.sendMessage(message.from, { ...media, mimetype, fileName: filename },
              { ...quoted, mediaUploadTimeoutMs: 60_000 });
            return;
          }
          const media = new MessageMedia(mimetype, (await readFile(file)).toString("base64"), filename);
          await message.reply(media, undefined, isVideo ? { caption: filename } : { sendAudioAsVoice: false });
        });
      } catch (error) {
        const detail = error.message || "";
        const response = /^(?:YtMP4|El archivo|No se encontro)/.test(detail) ? detail
          : "No pude descargar o preparar el archivo. Probá con un video más corto o volvé a intentar.";
        await message.reply(response);
      } finally {
        inProgress.delete(message.from);
      }
    }
  };
}
