import { startAiLoading } from "../utils/aiLoading.js";
import { generateHordeImage, HordeImageError } from "../utils/hordeImage.js";
import { convert, temporaryMedia } from "../utils/ffmpeg.js";

let busy = false;

async function createImage({ message, socket, prompt }) {
  const finishLoading = startAiLoading(socket, message.from, { label: "Generando imagen", interval: 7000 });
  let status;
  try {
    const { bytes, mime } = await generateHordeImage(prompt);
    const photo = mime === "image/jpeg" ? bytes : await temporaryMedia(bytes,
      (input, folder) => convert(input, folder, "jpg", ["-frames:v", "1", "-q:v", "3"]));
    try {
      await socket.sendMessage(message.from, { image: photo, mimetype: "image/jpeg", caption: "✦ Imagen generada con AI Horde" },
        { mediaUploadTimeoutMs: 30_000 });
      status = "✓ Imagen lista.";
    } catch {
      status = "Se generó la imagen, pero WhatsApp no pudo enviarla. Probá de nuevo.";
    }
  } catch (error) {
    status = error instanceof HordeImageError ? error.message
      : "No pude obtener la imagen de AI Horde. Revisá tu conexión y probá de nuevo.";
  }
  if (!await finishLoading(status)) await message.reply(status);
}

export default {
  name: "crearimagen", aliases: ["dibujar", "imagine"], category: "ai",
  description: "Genera una imagen desde una descripción con AI Horde.",

  async execute({ args, message, sock, client, commandPrefix = "." }) {
    const prompt = args.join(" ").trim();
    if (!prompt) {
      return message.reply(`Probá ${commandPrefix}crearimagen un fantasma con capucha viendo la aurora boreal.\n\nLa descripción se envía a AI Horde para generar la foto.`);
    }
    if (prompt.length > 600) return message.reply("La descripción puede tener hasta 600 caracteres.");
    if (busy) return message.reply("Ya hay una imagen en proceso. Probá cuando termine.");
    const socket = sock || client?.sock;
    if (!socket?.sendMessage) return message.reply("El bot no está conectado a WhatsApp.");

    busy = true;
    // Keep WhatsApp's command dispatcher available while the request is queued.
    void createImage({ message, socket, prompt }).catch(() => {}).finally(() => { busy = false; });
  }
};
