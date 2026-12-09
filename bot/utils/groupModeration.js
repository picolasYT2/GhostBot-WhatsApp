import { isJidGroup } from "@whiskeysockets/baileys";
import { communityScope, readCommunity } from "./communityState.js";
import { answerFromProxy, externalAiSettings } from "./configuredAi.js";

const directedInsult = /\b(?:sos|eres|son|sos tremendo|que|callate|cierra el pico)\s+(?:(?:un|una|unos|unas|re|muy|tremendo|tremenda)\s+){0,2}(?:idiota|imbecil|estupido|estupida|pelotudo|pelotuda|inutil|tarado|tarada|mogolico|mogolica)s?\b/;
const abuse = /\b(?:hij[oa]s? de (?:la )?puta|andate a la mierda|vete a la mierda|la concha de tu madre|chupame (?:la pija|el culo)|fuck you)\b/;
const explicit = /\b(?:manda(?:me)?|pasame|enviame|mostrame)\s+(?:(?:una|un|unas|unos|tus|tu|foto de|fotos de)\s+){0,3}(?:nudes|porno|desnudos|desnudas|pack sexual)\b/;
const warningCache = new Map();
const lastWarning = new Map();
const suffix = " Si seguís así, los administradores podrían expulsarte del grupo.";

function normalize(text) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ");
}

export function classifyGroupLanguage(text) {
  const normalized = normalize(text.slice(0, 4000));
  if (abuse.test(normalized) || directedInsult.test(normalized)) return "insultos";
  if (explicit.test(normalized)) return "lenguaje explícito";
  return null;
}

async function generateWarning(category) {
  const fallback = category === "insultos"
    ? "Cuidá cómo hablás y tratá a los demás con respeto."
    : "Cuidá lo que compartís y mantené un lenguaje apropiado.";
  try {
    const provider = externalAiSettings("nemotron");
    const { text } = await answerFromProxy(provider, "Redactá una frase breve y respetuosa para pedirle a alguien que cuide su forma de hablar en un grupo de WhatsApp. Motivo: " +
      category + ". Español rioplatense. Hasta 110 caracteres. Sin enlaces, insultos, nombres ni amenazas. Devolvé solo la frase.", {
      timeout: 4500, maxTokens: 180
    });
    const line = text.trim().replace(/\s+/g, " ");
    if (line.length >= 20 && line.length <= 150 && /^[\p{L}\p{M}\s,.!¡¿?]+$/u.test(line) &&
        /\b(?:cuid[aá]|respeto|evit[aá]|manten[eé])\b/iu.test(line) &&
        !/https?|\b(?:ban|expuls\w*|admin\w*)\b/i.test(line) && !classifyGroupLanguage(line)) {
      return line;
    }
  } catch {
    // A provider outage should not stop moderation.
  }
  return fallback;
}

function warningFor(category) {
  const now = Date.now();
  const cached = warningCache.get(category);
  if (cached && cached.expires > now) return cached.promise;
  const promise = generateWarning(category);
  warningCache.set(category, { promise, expires: now + 10 * 60_000 });
  return promise;
}

export async function moderateGroupLanguage(sock, message) {
  if (!isJidGroup(message.from) || message.fromMe || !message.body) return;
  const scope = communityScope(sock, message.from);
  const now = Date.now();
  if (readCommunity(scope).aiModeration === false || (lastWarning.get(scope) || 0) > now) return;
  const category = classifyGroupLanguage(message.body);
  if (!category) return;

  if (lastWarning.size >= 500) lastWarning.delete(lastWarning.keys().next().value);
  lastWarning.set(scope, now + 30_000);
  const warning = await warningFor(category);
  if (readCommunity(scope).aiModeration === false) return;
  await message.reply("⚠️ *Moderación*\n" + warning + suffix);
}
