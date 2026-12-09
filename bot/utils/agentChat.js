import { createAgentZip } from "./agentZip.js";
import { clearAgentSession, getAgentSession, saveAgentSession, sessionKey } from "./agentSession.js";
import { formats, mergeAgentFiles, requestAgent } from "./agentProject.js";
import { AiProviderError } from "./configuredAi.js";
import { startAiLoading } from "./aiLoading.js";

const active = new Set();

function quote(message) {
  return message.raw?.key?.remoteJid === message.from ? { quoted: message.raw, mediaUploadTimeoutMs: 30_000 }
    : { mediaUploadTimeoutMs: 30_000 };
}

function remember(session, sent) {
  if (sent?.key?.id) session.replyIds = [...session.replyIds.slice(-15), sent.key.id];
}

async function sendFiles(sock, message, session, files) {
  let count = 0;
  for (const file of files) {
    try {
      const mimetype = formats[file.name.split(".").pop().toLowerCase()];
      remember(session, await sock.sendMessage(message.from, {
        document: Buffer.from(file.content), mimetype, fileName: file.name
      }, quote(message)));
      count++;
    } catch {
      // Saved project files can be sent again without asking the model.
    }
  }
  if (count !== files.length) await message.reply("Algún archivo no se pudo enviar. Probá .agent archivos para recuperarlo.");
}

async function replyFromAgent({ sock, message, key, session, prompt }) {
  const finish = startAiLoading(sock, message.from, { label: "Preparando respuesta", interval: 5500 });
  let status = "✓ Listo.";
  try {
    const update = await requestAgent(session, prompt);
    session.files = mergeAgentFiles(session.files, update);
    session.history = [...session.history.slice(-5), { prompt: prompt.slice(0, 3200), reply: update.message.slice(0, 1500) || "Archivos preparados." }];
    await saveAgentSession(key, session);
    await sendFiles(sock, message, session, update.files);
    const reply = update.message || "Archivos preparados.";
    const guidance = "\n\nRespondé a este mensaje o usá .agent para continuar tu proyecto.";
    const chars = Array.from("✦ *Ghost Agent*\n\n" + reply + guidance);
    for (let offset = 0; offset < chars.length; offset += 3500) {
      remember(session, await sock.sendMessage(message.from, {
        text: chars.slice(offset, offset + 3500).join("")
      }, quote(message)));
    }
    await saveAgentSession(key, session);
  } catch (error) {
    status = error instanceof AiProviderError ? error.message
      : "El agente no pudo terminar el pedido esta vez. Podés volver a intentarlo.";
  } finally {
    if (!await finish(status) && status !== "✓ Listo.") await message.reply(status);
  }
}

export async function handleAgentMessage({ sock, message, prompt, quotedOnly = false }) {
  const key = await sessionKey(sock, message);
  if (!key) {
    if (!quotedOnly) await message.reply("No pude identificar tu sesión de WhatsApp.");
    return false;
  }
  if (quotedOnly) {
    const existing = await getAgentSession(key);
    if (!existing.replyIds.includes(message.quotedId)) return false;
  }
  if (active.has(key) || active.size >= 3) {
    await message.reply("Hay un pedido del agente en curso. Probá en un momento.");
    return true;
  }
  if (prompt.length > 6000) {
    await message.reply("El pedido puede tener hasta 6000 caracteres.");
    return true;
  }
  active.add(key);
  try {
    const action = quotedOnly ? "" : prompt.toLowerCase();
    if (action === "nuevo") {
      await clearAgentSession(key);
      await message.reply("Inicié una conversación nueva del agente para vos en este chat.");
      return true;
    }
    const session = await getAgentSession(key);
    if (action === "zip") {
      if (!session.files.length) await message.reply("Todavía no hay archivos en tu proyecto.");
      else {
        remember(session, await sock.sendMessage(message.from, {
          document: createAgentZip(session.files), mimetype: "application/zip", fileName: "ghost-agent-proyecto.zip"
        }, quote(message)));
        await saveAgentSession(key, session);
      }
      return true;
    }
    if (action === "archivos") {
      if (session.files.length) {
        await sendFiles(sock, message, session, session.files);
        await saveAgentSession(key, session);
      } else {
        await message.reply("Todavía no hay archivos en tu proyecto.");
      }
      return true;
    }
    void replyFromAgent({ sock, message, key, session, prompt }).catch(() => {})
      .finally(() => active.delete(key));
    return true;
  } catch (error) {
    active.delete(key);
    throw error;
  } finally {
    if (!quotedOnly && ["nuevo", "archivos", "zip"].includes(prompt.toLowerCase())) active.delete(key);
  }
}
