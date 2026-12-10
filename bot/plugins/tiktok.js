import { withSocialDownload } from "../utils/socialDownloadProgress.js";
import { downloadTikTokVideo, parseTikTokLink, resolveTikTokVideo, searchTikTokVideos } from "../utils/tiktokVideo.js";

const videoLimit = 30 * 1024 * 1024;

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

    return withSocialDownload({ sock: sock || client?.sock, message },
      direct ? "Buscando el video de TikTok" : "Buscando en TikTok", async stage => {
        const matches = direct ? [{ link: direct, video: null }] : await searchTikTokVideos(input);
        let result;
        let lastError;
        for (const { link, video: match } of matches) {
          try {
            stage("Descargando TikTok");
            let video = match;
            let bytes = video && await downloadTikTokVideo(video, videoLimit).catch(() => null);
            if (!bytes) {
              video = await resolveTikTokVideo(link);
              bytes = await downloadTikTokVideo(video, videoLimit);
            }
            result = { video, bytes, link };
            break;
          } catch (error) {
            lastError = error;
          }
        }
        if (!result) throw direct ? lastError : new Error("Encontré videos, pero no pude descargar ninguno. Probá con un enlace directo.");
        stage("Enviando el video");
        const { video, bytes, link } = result;
        const title = String(video.title || "Video de TikTok").replace(/\s+/g, " ").slice(0, 220).trim();
        const file = new MessageMedia("video/mp4", bytes.toString("base64"), "tiktok.mp4");
        await message.reply(file, undefined, { caption: `🎵 *TikTok*\n${title}\n${link.href}` });
      });
  }
};
