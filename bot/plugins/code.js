import QRCode from "qrcode";
import { isJidGroup } from "@whiskeysockets/baileys";
import { senderIds } from "../utils/chatFeatures.js";
import { startSubbot, stopSubbot } from "../utils/subbotManager.js";
import { PairingRateLimitError } from "../utils/confirmedPairing.js";
import { isPrivatePairingChat, normalizePairingPhone, senderPairingPhone } from "../utils/pairingPhone.js";

const pendingCodes = new Map();

async function sendPairing(result, { message, sock, qr }) {
  if (result.alreadyLinked || result.pairingCode === "YA_VINCULADO") {
    return message.reply("Ese número ya está vinculado como subbot.");
  }
  const start = `\`✤\` Vinculá tu *cuenta* (+${result.phone}).\n\n> ✥ Dispositivos vinculados → Vincular un dispositivo.`;
  const sent = [];
  try {
    if (qr) {
      const image = await QRCode.toBuffer(result.qr, { scale: 8, margin: 4 });
      sent.push(await sock.sendMessage(message.from, {
        image, caption: start + "\n*›* Escaneá el QR con ese WhatsApp desde otra pantalla."
      }));
    } else {
      sent.push(await message.reply(start + "\n*›* Elegí *Vincular con el número de teléfono*. El código está en el siguiente mensaje."));
      const code = String(result.pairingCode);
      sent.push(await message.reply(code.replace(/^([A-Z0-9]{4})([A-Z0-9]{4})$/i, "$1-$2")));
    }
  } finally {
    if (sock?.sendMessage && sent.some(item => item?.key?.id)) {
      setTimeout(() => {
        for (const item of sent) {
          if (item?.key?.id) void sock.sendMessage(message.from, { delete: item.key }).catch(() => {});
        }
      }, 60_000).unref();
    }
  }
}

function scheduleCodeRetry(error, request, { message, sock }) {
  if (pendingCodes.has(request.phone)) return false;
  const pending = { ownerChat: message.from, timer: null };
  const run = async () => {
    if (pendingCodes.get(request.phone) !== pending) return;
    const remaining = error.retryAt - Date.now();
    if (remaining > 0) {
      pending.timer = setTimeout(run, Math.min(remaining, 2 ** 31 - 1)).unref();
      return;
    }
    pending.timer = null;
    try {
      if (sock?.ws?.isOpen === false) return;
      await sendPairing(await startSubbot(request), { message, sock, qr: false });
    } catch (cause) {
      const text = cause instanceof PairingRateLimitError
        ? "Todavía no pude generar el código. Probá de nuevo más tarde."
        : `No pude completar el vínculo. ${cause.message}`;
      await message.reply(text).catch(() => {});
    } finally {
      if (pendingCodes.get(request.phone) === pending) pendingCodes.delete(request.phone);
    }
  };
  pendingCodes.set(request.phone, pending);
  pending.timer = setTimeout(run, Math.min(Math.max(0, error.retryAt - Date.now()), 2 ** 31 - 1)).unref();
  return true;
}

export default {
  name: "code",
  aliases: ["subbot", "serbot"],
  category: "subbots",
  description: "Vincula un subbot por código o con .qr.",

  async execute({ client, sock = client?.sock, message, args, config, commandPrefix, MessageMedia, fs, path, cacheDir }, { qrOnly = false } = {}) {
    const prefix = commandPrefix || config?.prefix || ".";
    const command = prefix + (qrOnly ? "qr" : "code");
    const example = "5491123456789";
    const subcommand = qrOnly ? "" : args[0]?.toLowerCase();
    const stop = subcommand === "stop";
    const legacyQr = subcommand === "qr";
    const qr = qrOnly || legacyQr;
    const input = (stop || legacyQr ? args.slice(1) : args).join(" ").trim();
    const usage = `${command}${stop ? " stop" : legacyQr ? " qr" : ""} ${example}`;
    const privateCommand = legacyQr ? prefix + "qr" : command;
    const pairingMethod = qr ? "QR de vinculación" : "código de vinculación";
    if (!isPrivatePairingChat(message.from)) {
      if (isJidGroup(message.from) && sock?.sendMessage) {
        const ids = senderIds(sock, message).filter(isPrivatePairingChat);
        const author = ids.find(id => id.endsWith("@s.whatsapp.net")) || ids[0];
        if (author) {
          try {
            await sock.sendMessage(author, { text: `Hola. Podés pedir tu ${pairingMethod} desde este chat privado. Mandame ${privateCommand}.` });
            return;
          } catch (error) {
            console.warn("No se pudo enviar el aviso privado de vinculación:", error.message);
          }
        }
        return message.reply(`Escribime por privado y mandá ${privateCommand} para pedir tu ${pairingMethod}.`);
      }
      return message.reply(`Usá este comando en un chat privado. Ejemplo: ${usage}`);
    }

    try {
      const explicit = normalizePairingPhone(input);
      if (input && !explicit) {
        return message.reply(`Ingresá el número de esa cuenta con el código de país. Ejemplo: ${usage}`);
      }

      const sender = (!explicit || (stop && !message.fromMe)) ? await senderPairingPhone(sock, message) : "";
      const phone = explicit || sender;
      if (!phone) {
        return message.reply(`WhatsApp no me mostró tu número. Escribilo con el código de país: ${usage}`);
      }

      if (stop) {
        if (!message.fromMe && phone !== sender) {
          return message.reply("Podés apagar el subbot de tu propia cuenta.");
        }
        const pending = pendingCodes.get(phone);
        if (pending?.timer && (message.fromMe || pending.ownerChat === message.from)) {
          clearTimeout(pending.timer);
          pendingCodes.delete(phone);
          return message.reply("Cancelé la solicitud de código.");
        }
        await stopSubbot(phone);
        return message.reply("Subbot apagado correctamente.");
      }

      const pending = !qr && pendingCodes.get(phone);
      if (pending) {
        return message.reply(pending.ownerChat === message.from
          ? "Tu código ya está en espera. Te lo mando por acá cuando esté listo."
          : "Ya hay una solicitud en curso para ese número.");
      }
      const notice = message.reply(qr ? "Preparando el QR…" :
        "Solicitando el código a WhatsApp. Podés abrir Dispositivos vinculados → Vincular un dispositivo → Vincular con el número de teléfono.")
        .catch(() => {});
      const request = {
        phone, mainClient: client, config, MessageMedia, fs, path, cacheDir,
        ownerChat: message.from, notifyOwner: true, pairingMode: qr ? "qr" : "code"
      };

      try {
        const [result] = await Promise.all([startSubbot(request), notice]);
        return await sendPairing(result, { message, sock, qr });
      } catch (error) {
        if (qr || !(error instanceof PairingRateLimitError)) throw error;
        const queued = scheduleCodeRetry(error, request, { message, sock });
        await notice;
        return message.reply(queued
          ? "Estoy preparando tu código. Te lo mando por acá apenas esté listo."
          : "Ya hay una solicitud en curso para ese número.");
      }
    } catch (error) {
      console.error("Error en code.js:", error);
      return message.reply(`No pude completar el vínculo. ${error.message}`);
    }
  }
};
