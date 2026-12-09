import { normalizeMessageContent } from "@whiskeysockets/baileys";
import { maxAudioBytes, maxAudioDuration, transcribeAudio } from "../utils/transcribeAudio.js";

let busy = false;

function audioOf(message) {
  const media = normalizeMessageContent(message?.raw?.message) || message?.raw?.message;
  return media?.audioMessage || (media?.documentMessage?.mimetype?.startsWith("audio/") ? media.documentMessage : null);
}

export default {
  name: "transcribir", aliases: ["transcribe"], category: "media",
  description: "Convierte un audio o nota de voz en texto con Whisper.",
  async execute({ message }) {
    const source = audioOf(message) ? message
      : message.hasQuotedMsg ? await message.getQuotedMessage().catch(() => null) : null;
    const media = audioOf(source);
    if (!media || source._data?.isViewOnce) return message.reply("Respondé a una nota de voz o audio con .transcribir.");
    if (Number(media.seconds) > maxAudioDuration) return message.reply("El audio puede durar hasta 3 minutos.");
    if (Number(media.fileLength) > maxAudioBytes) return message.reply("El audio puede pesar hasta 8 MB.");
    if (busy) return message.reply("Ya estoy transcribiendo un audio. Probá en un momento.");

    busy = true;
    try {
      await message.reply("Transcribiendo el audio con Whisper…");
      const downloaded = await source.downloadMedia();
      if (!downloaded?.data) return await message.reply("No pude descargar el audio.");
      const bytes = Buffer.from(downloaded.data, "base64");
      if (bytes.length > maxAudioBytes) return await message.reply("El audio puede pesar hasta 8 MB.");
      const text = await transcribeAudio(bytes);
      if (!text) return await message.reply("No pude distinguir palabras en el audio.");
      const characters = Array.from(text);
      for (let start = 0; start < characters.length; start += 3500) {
        await message.reply((start ? "" : "📝 *Transcripción*\n\n") +
          characters.slice(start, start + 3500).join(""));
      }
    } catch {
      return await message.reply("No pude transcribir el audio. Revisá que se escuche bien y probá de nuevo.");
    } finally {
      busy = false;
    }
  }
};
