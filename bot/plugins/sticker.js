import { convert, temporaryMedia } from '../utils/ffmpeg.js';

export default {
  name: "sticker",
  description: "Convierte una imagen en sticker",
  async execute({ message, MessageMedia }) {
    const input = message.hasMedia ? message : message.hasQuotedMsg
      ? await message.getQuotedMessage().catch(() => null) : null;
    if (!input?.hasMedia || input._data?.isViewOnce) return message.reply("Respondé a una imagen con !sticker");
    const media = await input.downloadMedia();
    if (!media?.mimetype.startsWith('image/')) return message.reply("Eso no es una imagen válida.");
    const original = Buffer.from(media.data, 'base64');
    const bytes = media.mimetype.includes('webp') ? original : await temporaryMedia(original,
      (file, folder) => convert(file, folder, 'webp', [
        '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0',
        '-frames:v', '1', '-c:v', 'libwebp', '-q:v', '80'
      ]));
    return message.reply(new MessageMedia('image/webp', bytes.toString('base64'), 'sticker.webp'),
      undefined, { sendMediaAsSticker: true });
  }
};
