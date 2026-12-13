import { duckModels } from "../utils/duckApi.js";
import { AiProviderError } from "../utils/configuredAi.js";
import { aiNames, askAi, prepareAi } from "../utils/aiRouter.js";
import { downloadAiImage, presentAiReply } from "../utils/aiPresentation.js";
import { startAiLoading } from "../utils/aiLoading.js";

const active = new Set();
const recent = new Map();
function aiCommand(name, description, example, aliases = []) {
  return {
    name, description, example, aliases, category: "ai",
    execute: context => executeAi(name, context)
  };
}

async function executeAi(name, { args, message, sock, client, commandPrefix = "." }) {
  const question = args.join(" ").trim();
  if (!question) return message.reply(`Escribí ${commandPrefix}${name} seguido de tu pregunta.`);
  if (question.length > 2500) return message.reply("La pregunta puede tener hasta 2500 caracteres.");
  const candidates = prepareAi(name, question);

  const sender = message.author || message.from;
  const now = Date.now();
  if (active.has(sender) || (recent.get(sender) || 0) > now) {
    return message.reply("Esperá unos segundos antes de enviar otra consulta.");
  }
  if (active.size >= 3) return message.reply("Hay 3 consultas en curso. Probá de nuevo en un momento.");
  active.add(sender);
  if (recent.size >= 300) recent.delete(recent.keys().next().value);
  recent.set(sender, now + 8000);

  const socket = sock || client?.sock;
  const finishLoading = startAiLoading(socket, message.from);
  let result;
  try {
    result = await askAi(candidates);
  } finally {
    active.delete(sender);
  }

  const provider = aiNames[result.id];
  const switched = name !== "ai" && name !== result.id;
  const model = result.answer?.model;
  const actualModel = process.env.GHOST_HOSTED === "1" && typeof model === "string" &&
    /^[a-zA-Z0-9:._/-]{1,140}$/.test(model) && model !== "auto" ? model : null;
  const providerLabel = actualModel && result.id === "claude" ? `Claude · ${actualModel}` : provider;
  const fallbackNote = switched ? ` (${aiNames[name]} no respondió)` : "";
  if (result.error) {
    const error = result.error;
    const failure = error instanceof AiProviderError ? error.message : error.rateLimited
      ? `${provider} limitó las consultas. Probá más tarde.`
      : `${provider} no respondió. Revisá tu conexión y probá de nuevo.`;
    if (!await finishLoading(failure)) await message.reply(failure);
    return;
  }

  const formatted = presentAiReply(result.answer);
  const text = formatted.text || (formatted.images.length ? "Acá tenés las imágenes." : `${provider} devolvió una respuesta vacía.`);
  const characters = Array.from(text);
  const limit = 9000;
  for (let start = 0; start < Math.min(characters.length, limit); start += 3000) {
    const part = characters.slice(start, Math.min(start + 3000, limit)).join("");
    const truncated = characters.length > limit && start + 3000 >= limit ? "\n\nRespuesta recortada." : "";
    const output = `✦ ${providerLabel}${fallbackNote}\n\n${part}${truncated}`;
    if (start > 0 || !await finishLoading(output)) await message.reply(output);
  }

  let attached = 0;
  const downloads = await Promise.all(formatted.images.map(image => downloadAiImage(image).catch(() => null)));
  for (const [index, media] of downloads.entries()) {
    if (!media || !socket?.sendMessage) continue;
    const image = formatted.images[index];
    const withSource = /^https:\/\/[^\s<>]+$/.test(image.source || "") ? image.source : "";
    try {
      await socket.sendMessage(message.from, {
        image: media.bytes, mimetype: media.mime,
        caption: [image.caption, withSource].filter(Boolean).join("\n")
      });
      attached++;
    } catch {
      // Keep the text reply even if WhatsApp rejects one attachment.
    }
  }
  if ((formatted.referencedImages || formatted.images.length) && !attached) {
    await message.reply(`${provider} mencionó una imagen, pero no pude adjuntar el archivo.`);
  }
}

export default [
  aiCommand("ai", "Elige un proveedor de IA según la consulta y los modelos disponibles.", ".ai Explicame qué es un eclipse."),
  aiCommand("gemini", "Consulta a Gemini directamente.", ".gemini Explicame qué es un eclipse."),
  aiCommand("gpt", "Consulta a ChatGPT directamente.", ".gpt Ayudame a redactar una invitación."),
  aiCommand("deepseek", "Consulta a DeepSeek V4.1 Flash con acceso automático.", ".deepseek Ayudame a corregir este código."),
  ...Object.entries(duckModels).map(([id, { name }]) =>
    aiCommand(id, `Consulta a ${name} vía DuckAPI.`, `.${id} Explicame qué es un eclipse.`)),
  aiCommand("nemotron", "Consulta a NVIDIA Nemotron mediante Kilo Gateway.", ".nemotron Explicame este algoritmo.", ["nvidia"])
];
