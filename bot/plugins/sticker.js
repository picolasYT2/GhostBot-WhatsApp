import webp from 'node-webpmux';
import { animatedWebpToGif, temporaryMedia } from '../utils/ffmpeg.js';
import { addStickerInfo, encodeSticker, has30Fps, sticker30FpsProfiles } from '../utils/stickerBranding.js';

const maxAnimatedBytes = 900 * 1024;
const metadata = { packId: 'yt.picolas.ghost.sticker' };

export default {
  name: "sticker",
  description: "Convierte una imagen o GIF en sticker; animados a 30 FPS.",
  async execute({ message, MessageMedia, args = [] }) {
    const longMode = args.includes('--largo');
    const input = message.hasMedia ? message : message.hasQuotedMsg
      ? await message.getQuotedMessage().catch(() => null) : null;
    if (!input?.hasMedia || input._data?.isViewOnce) return message.reply("Respondé a una imagen con !sticker");
    const media = await input.downloadMedia();
    if (!media?.mimetype.startsWith('image/')) return message.reply("Eso no es una imagen válida.");
    let original = Buffer.from(media.data, 'base64');
    let animated = media.mimetype === 'image/gif';
    const send = bytes => message.reply(new MessageMedia('image/webp', bytes.toString('base64'), 'sticker.webp'),
      undefined, { sendMediaAsSticker: true });
    if (media.mimetype.includes('webp')) {
      const image = new webp.Image();
      await image.load(original);
      animated = image.hasAnim;
      if (animated && (longMode || has30Fps(image)) && image.width === 512 && image.height === 512 &&
          original.length <= maxAnimatedBytes) {
        addStickerInfo(image, metadata);
        const bytes = await image.save(null);
        if (bytes.length <= maxAnimatedBytes) return send(bytes);
      }
      if (animated) original = await animatedWebpToGif(original);
    }
    const profiles = !animated ? [[1, 92, 512]] : longMode
      ? [[16, 40, 512], [10, 30, 384], [6, 25, 288]] : sticker30FpsProfiles;
    const bytes = await temporaryMedia(original, async (file, folder) => {
      for (const [fps, quality, detail] of profiles) {
        const encoded = await encodeSticker(file, folder, { animated, fps, quality, detail, compression: animated ? 2 : 4 });
        if (animated && encoded.length > maxAnimatedBytes) continue;
        const image = new webp.Image();
        await image.load(encoded);
        addStickerInfo(image, metadata);
        const branded = await image.save(null);
        if (!animated || branded.length <= maxAnimatedBytes) return branded;
      }
      return null;
    });
    if (bytes) return send(bytes);
    return message.reply(longMode ? 'El sticker quedó demasiado grande. Probá con una animación más corta.'
      : 'La animación no entra como sticker a 30 FPS con buena calidad. Acortala o probá .sticker --largo.');
  }
};
