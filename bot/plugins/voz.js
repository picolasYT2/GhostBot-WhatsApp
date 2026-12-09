import { convert, temporaryMedia } from "../utils/ffmpeg.js";

export default {
  name: "voz", aliases: ["tts"], category: "media",
  description: "Convierte texto en una nota de voz argentina con Edge TTS.",
  async execute({ message, args, MessageMedia }) {
    let text = args.join(" ").trim();
    if (!text && message.hasQuotedMsg) {
      text = (await message.getQuotedMessage().catch(() => null))?.body?.trim() || "";
    }
    if (!text) return message.reply("Escribí .voz seguido del texto o respondé a un mensaje con .voz.");
    if (Array.from(text).length > 800) return message.reply("El texto puede tener hasta 800 caracteres.");
    try {
      const { EdgeTTS } = await import("@andresaya/edge-tts");
      const { audio } = await new EdgeTTS().generate(text, "es-AR-ElenaNeural", {
        signal: AbortSignal.timeout(25_000), timeout: 15_000
      });
      const opus = await temporaryMedia(audio, (input, folder) =>
        convert(input, folder, "ogg", ["-vn", "-ac", "1", "-ar", "48000", "-c:a", "libopus", "-b:a", "32k"]));
      return await message.reply(new MessageMedia("audio/ogg; codecs=opus", opus.toString("base64"), "voz.ogg"),
        undefined, { sendAudioAsVoice: true });
    } catch {
      return message.reply("Edge TTS no pudo generar la nota de voz. Probá de nuevo en un momento.");
    }
  }
};
