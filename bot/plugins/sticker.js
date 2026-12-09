import webp from 'node-webpmux';
import { animatedWebpToGif, temporaryMedia } from '../utils/ffmpeg.js';
import { encodeBrandedSticker, stickerCredit } from '../utils/stickerBranding.js';

export default {
  name: "sticker",
  description: "Convierte una imagen en sticker",
  async execute({ message, MessageMedia }) {
    const input = message.hasMedia ? message : message.hasQuotedMsg
      ? await message.getQuotedMessage().catch(() => null) : null;
    if (!input?.hasMedia || input._data?.isViewOnce) return message.reply("Respondé a una imagen con !sticker");
    const media = await input.downloadMedia();
    if (!media?.mimetype.startsWith('image/')) return message.reply("Eso no es una imagen válida.");
    let original = Buffer.from(media.data, 'base64');
    let animated = false;
    if (media.mimetype.includes('webp')) {
      const image = new webp.Image();
      await image.load(original);
      animated = image.hasAnim;
      if (animated) original = await animatedWebpToGif(original);
    }
    const bytes = await temporaryMedia(original, (file, folder) =>
      encodeBrandedSticker(file, folder, { animated, fps: 10, quality: animated ? 48 : 80 }));
    await message.reply(new MessageMedia('image/webp', bytes.toString('base64'), 'sticker.webp'),
      undefined, { sendMediaAsSticker: true });
    await message.reply(stickerCredit).catch(error => console.warn('[sticker] Crédito:', error.message));
  }
};
