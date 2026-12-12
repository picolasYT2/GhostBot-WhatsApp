import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { resolveGimmeclip } from "../utils/gimmeclip.js";
import { withSocialDownload } from "../utils/socialDownloadProgress.js";
import {
  downloadTikTokVideo, parseTikTokLink, resolveTikTokVideo, resolveTikTokWebVideo, searchTikTokVideos, TikTokSizeError
} from "../utils/tiktokVideo.js";

const videoLimit = 30 * 1024 * 1024;
const documentLimit = 2_000_000_000;

async function resolveTikTokExport(link, limit) {
  const { file, size, title } = await resolveGimmeclip(link.href, AbortSignal.timeout(25_000));
  if (size > limit) throw new TikTokSizeError(limit);
  return { urls: [file], title };
}

async function downloadMatch({ link, video }, file, limit) {
  const attempted = new Set();
  let sizeError;
  for (const resolve of [() => video, resolveTikTokVideo, resolveTikTokExport, resolveTikTokWebVideo]) {
    try {
      const media = await resolve(link, limit);
      if (!media) continue;
      await downloadTikTokVideo(media, limit, { file, attempted });
      return { media, link };
    } catch (error) {
      console.warn("[tiktok download]", link.pathname, error.message);
      if (error instanceof TikTokSizeError) sizeError ??= error;
    }
  }
  if (sizeError) throw sizeError;
  return null;
}

export default {
  name: "tiktok",
  aliases: ["tt", "ttdl"],
  category: "download",
  description: "Busca y descarga videos de TikTok por texto o enlace.",
  example: ".tiktok música para despedida de promoción 26",

  async execute({ message, args, config, commandPrefix, MessageMedia, sock, client }) {
    const prefix = commandPrefix || config?.prefix || ".";
    const input = args.join(" ").trim();
    const direct = parseTikTokLink(input);
    if (!input || input.length > 500 || (!direct && (/^https?:\/\//i.test(input) || input.length > 150))) {
      return message.reply(`🎵 Usá *${prefix}tiktok <enlace>* o *${prefix}tiktok <búsqueda>*.`);
    }

    const socket = sock || client?.sock;
    return withSocialDownload({ sock: socket, message },
      direct ? "Buscando el video de TikTok" : "Buscando en TikTok", async stage => {
        const dir = await mkdtemp(path.join(os.tmpdir(), "ghost-tiktok-"));
        try {
          const file = path.join(dir, "tiktok.mp4");
          const matches = direct ? [{ link: direct, video: null }] : searchTikTokVideos(input);
          const found = [];
          let result;
          let sizeError;
          for await (const match of matches) {
            found.push(match.link.origin + match.link.pathname);
            stage("Descargando TikTok");
            try {
              result = await downloadMatch(match, file, socket?.sendMessage ? documentLimit : videoLimit);
            } catch (error) {
              if (!(error instanceof TikTokSizeError)) throw error;
              sizeError ??= error;
            }
            if (result) break;
            stage("Buscando otro video de TikTok");
          }
          if (!result) {
            if (sizeError) throw sizeError;
            if (direct) throw new Error("TikTok no entregó un MP4 descargable para ese video.");
            throw new Error(`TikTok no entregó un MP4 de estos resultados:\n${found.slice(0, 3).join("\n")}`);
          }

          const { media, link } = result;
          const title = String(media.title || "Video de TikTok").replace(/\s+/g, " ").slice(0, 220).trim();
          const caption = `🎵 *TikTok*\n${title}\n${link.href}`;
          stage("Enviando el video");
          if (socket?.sendMessage) {
            const { size } = await stat(file);
            const asDocument = size > videoLimit;
            const content = asDocument ? { document: { url: file } } : { video: { url: file } };
            const quoted = !message.fromMe && message.raw?.key?.remoteJid === message.from ? { quoted: message.raw } : {};
            await socket.sendMessage(message.from, { ...content, caption, mimetype: "video/mp4", fileName: "tiktok.mp4" },
              { ...quoted, mediaUploadTimeoutMs: asDocument ? 1_200_000 : 60_000 });
            return;
          }
          const mediaFile = new MessageMedia("video/mp4", (await readFile(file)).toString("base64"), "tiktok.mp4");
          await message.reply(mediaFile, undefined, { caption });
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      });
  }
};
