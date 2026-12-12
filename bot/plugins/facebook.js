import { downloadFacebookVideo, parseFacebookLink } from "../utils/facebookVideo.js";
import { withSocialDownload } from "../utils/socialDownloadProgress.js";
import { isJidGroup } from "@whiskeysockets/baileys";

const handledGroupRequests = new Set();

export default {
  name: "facebook",
  aliases: ["fb", "fbdl"],
  category: "download",
  description: "Descarga videos y reels públicos de Facebook.",

  async execute({ message, args, config, commandPrefix, MessageMedia, sock, client }) {
    const prefix = commandPrefix || config?.prefix || ".";
    const link = parseFacebookLink(args[0]);
    if (!link) return message.reply(`📘 Usá *${prefix}fb <enlace de un video o reel público>*.`);

    const messageId = message.raw?.key?.id || message.id?.id;
    if (isJidGroup(message.from) && messageId) {
      const key = `${message.from}:${messageId}`;
      if (handledGroupRequests.has(key)) return;
      handledGroupRequests.add(key);
      if (handledGroupRequests.size > 1024) handledGroupRequests.delete(handledGroupRequests.values().next().value);
    }

    return withSocialDownload({ sock: sock || client?.sock, message }, "Buscando el video de Facebook", async stage => {
      const bytes = await downloadFacebookVideo(link, () => stage("Descargando Facebook"));
      stage("Enviando el video");
      const file = new MessageMedia("video/mp4", bytes.toString("base64"), "facebook.mp4");
      await message.reply(file, undefined, { caption: "📘 *Facebook*" });
    });
  }
};
