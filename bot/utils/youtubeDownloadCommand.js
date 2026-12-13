import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getYoutubeTarget, sanitizeFileName, MAX_AUDIO_SIZE } from "./fare.js";
import { transcode } from "./ffmpeg.js";
import { withYtDlpFile } from "./ytDlp.js";
import { withYoutubeVideo } from "./youtubeVideoProviders.js";

// Signed engine updates reuse the downloader already bundled with Android.
const engine = path.resolve(fileURLToPath(new URL("../", import.meta.url)));
const fromUpdate = path.basename(path.dirname(engine)) === ".updates" && /^\d+-[a-f0-9]{64}$/.test(path.basename(engine));
const providerModule = new URL(fromUpdate ? "../../../utils/ytmp4Site.js" : "./ytmp4Site.js", import.meta.url);

async function withAudioFromVideo(url, title, useFile) {
  return withYoutubeVideo(url, async media => {
    const file = path.join(path.dirname(media.file), "audio.mp3");
    await transcode(["-protocol_whitelist", "file", "-i", media.file, "-map", "0:a:0",
      "-c:a", "libmp3lame", "-b:a", "128k", file]);
    const { size } = await stat(file);
    if (size === 0 || size > MAX_AUDIO_SIZE) {
      throw new Error("El archivo de audio está vacío o supera el límite de tamaño.");
    }
    return useFile({ file, title: title || media.title });
  }, { allowDocument: true, title });
}

async function downloadWithRetry(url, format, useFile, title) {
  const { withYoutubeDownload } = await import(providerModule.href);
  for (let attempt = 1; attempt <= 3; attempt++) {
    let sending = false;
    try {
      return await withYoutubeDownload(url, format, file => {
        sending = true;
        return useFile(file);
      });
    } catch (error) {
      if (sending) throw error;
      if (process.env.GHOST_HOSTED === "1") {
        try {
          return await withYtDlpFile(url, format, file => {
            sending = true;
            return useFile(file);
          }, { title });
        } catch (fallbackError) {
          if (sending) throw fallbackError;
          return withAudioFromVideo(url, title, useFile);
        }
      }
      if (attempt === 3 || /límite de tamaño/.test(error.message)) throw error;
    }
  }
}

function downloadDetails(video) {
  const line = (value, fallback) => String(value || fallback).replace(/[\r\n*_~`]/g, " ").slice(0, 260);
  const views = typeof video.views === "number" && Number.isFinite(video.views)
    ? video.views.toLocaleString("en-US") : "N/D";
  return [
    `➩ Descargando › ${line(video.title, "Video de YouTube")}`,
    "",
    `> ❖ Canal › *${line(video.author?.name || video.author, "N/D")}*`,
    `> ⴵ Duración › *${line(video.timestamp, "N/D")}*`,
    `> ❀ Vistas › *${views}*`,
    `> ✩ Publicado › *${line(video.ago || video.uploadDate, "N/D")}*`,
    `> ❒ Enlace › *${video.url}*`
  ].join("\n");
}

export function youtubeDownloadCommand(format, aliases, name = `yt${format}`) {
  const isVideo = format === "mp4";
  const isPlay = name === "play";
  const mimetype = isVideo ? "video/mp4" : "audio/mpeg";
  return {
    name, aliases, category: isPlay ? "search" : "download",
    description: isPlay ? "Busca en YouTube y descarga el primer video en MP4."
      : isVideo ? "Descarga un video de YouTube en MP4." : "Descarga el audio de YouTube en MP3.",

    async execute({ message, args, config, commandPrefix, MessageMedia, sock, client }) {
      const text = args.join(" ").trim();
      const command = `${commandPrefix || config?.prefix || "."}${name}`;
      if (!text) return message.reply(`Usá ${command} seguido de un enlace o un nombre de YouTube.`);
      try {
        const target = await getYoutubeTarget(text, { searchText: isPlay });
        const { url } = target;
        await message.reply(downloadDetails(target));
        const socket = sock || client?.sock;
        const deliver = async ({ file, title, asDocument }) => {
          const filename = `${sanitizeFileName(title.replace(/[\u0000-\u001f\u007f]/g, ""))}.${format}`;
          if (socket?.sendMessage) {
            const quoted = !message.fromMe && message.raw?.key?.remoteJid === message.from ? { quoted: message.raw } : {};
            const media = asDocument ? { document: { url: file }, caption: filename }
              : isVideo ? { video: { url: file }, caption: filename } : { audio: { url: file }, ptt: false };
            await socket.sendMessage(message.from, { ...media, mimetype, fileName: filename },
              { ...quoted, mediaUploadTimeoutMs: asDocument ? 1_200_000 : 60_000 });
            return;
          }
          const media = new MessageMedia(mimetype, (await readFile(file)).toString("base64"), filename);
          await message.reply(media, undefined, isVideo ? { caption: filename } : { sendAudioAsVoice: false });
        };
        if (isVideo) await withYoutubeVideo(url, deliver, { allowDocument: Boolean(socket?.sendMessage), title: target.title });
        else await downloadWithRetry(url, format, deliver, target.title);
      } catch (error) {
        const detail = error.message || "";
        const response = /^(?:YtMP4|YTDownloader|El archivo|No se encontro|No encontré|No pude descargar este video de YouTube)/.test(detail) ? detail
          : "No pude descargar o preparar el archivo. Probá con un video más corto o volvé a intentar.";
        await message.reply(response);
      }
    }
  };
}
