import { parseTikTokLink, resolveTikTokVideo } from '../utils/tiktokVideo.js';

export default {
  name: "tiktok",
  aliases: ["tt", "ttdl"],
  category: "download",
  description: "Descarga videos de TikTok.",

  async execute({ message, args, config, MessageMedia }) {
    try {
      const prefix = config.prefix || "!"
      const url = parseTikTokLink(args[0])

      if (!url) {
        return await message.reply(`🎵 Usá:\n${prefix}tiktok link_de_tiktok`)
      }

      await message.reply("⏳ Descargando TikTok...")

      const video = await resolveTikTokVideo(url)

      const media = await MessageMedia.fromUrl(video.urls[0].href, {
        unsafeMime: true
      })

      await message.reply(media, undefined, {
        caption: `🎵 *TikTok*\n\n${video.title}`
      })
    } catch (e) {
      console.error("❌ Error en tiktok.js:", e)
      await message.reply(`❌ Error descargando TikTok.\n\n${e.message}`)
    }
  }
}
