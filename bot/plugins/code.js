import QRCode from "qrcode";
import { isJidGroup } from "@whiskeysockets/baileys";
import { senderIds } from "../utils/chatFeatures.js";
import { startSubbot, stopSubbot } from "../utils/subbotManager.js";
import { formatPairingWait, PairingRateLimitError } from "../utils/confirmedPairing.js";
import { isPrivatePairingChat, normalizePairingPhone, senderPairingPhone } from "../utils/pairingPhone.js";

const pendingCodes = new Map();
const maxAutoRetryWait = 5 * 60_000;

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

function scheduleCodeRetry(error, request, context) {
  if (pendingCodes.has(request.phone)) return false;
  const pending = {
    ownerChat: request.ownerChat,
    retryAt: error.retryAt,
    context,
    running: false,
    timer: null,
    async run() {
      if (pendingCodes.get(request.phone) !== pending || pending.running) return;
      clearTimeout(pending.timer);
      if (Date.now() < pending.retryAt) {
        pending.timer = setTimeout(pending.run, pending.retryAt - Date.now()).unref();
        return;
      }

      pending.running = true;
      try {
        if (pending.context.sock?.ws?.isOpen === false) return;
        const result = await startSubbot({ ...request, mainClient: pending.context.client });
        if (pendingCodes.get(request.phone) === pending) {
          await sendPairing(result, { ...pending.context, qr: false });
        }
      } catch (cause) {
        if (pendingCodes.get(request.phone) === pending) {
          const text = cause instanceof PairingRateLimitError
            ? `${cause.message} Terminó el reintento automático.`
            : `No pude completar el vínculo. ${cause.message}`;
          await pending.context.message.reply(text).catch(() => {});
        }
      } finally {
        if (pendingCodes.get(request.phone) === pending) pendingCodes.delete(request.phone);
      }
    }
  };
  pendingCodes.set(request.phone, pending);
  pending.timer = setTimeout(pending.run, Math.max(0, pending.retryAt - Date.now())).unref();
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
        if (pending && (message.fromMe || pending.ownerChat === message.from)) {
          clearTimeout(pending.timer);
          pendingCodes.delete(phone);
          return message.reply("Cancelé la solicitud de código.");
        }
        await stopSubbot(phone);
        return message.reply("Subbot apagado correctamente.");
      }

      const pending = !qr && pendingCodes.get(phone);
      if (pending) {
        if (pending.ownerChat !== message.from) return message.reply("Ya hay una solicitud en curso para ese número.");
        pending.context = { client, message, sock };
        if (pending.running) return message.reply("Estoy solicitando tu código a WhatsApp.");
        if (Date.now() >= pending.retryAt) return pending.run();
        return message.reply(`WhatsApp pausó tu solicitud. Voy a reintentar en ${formatPairingWait(pending.retryAt)}.`);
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
        await notice;
        if (error.cooldown || error.retryAt - Date.now() > maxAutoRetryWait) return message.reply(error.message);
        const queued = scheduleCodeRetry(error, request, { client, message, sock });
        return message.reply(queued
          ? `WhatsApp pausó la generación de códigos. Voy a reintentar una vez en ${formatPairingWait(error.retryAt)} y te lo mando por acá si sale.`
          : "Ya hay una solicitud en curso para ese número.");
      }
    } catch (error) {
      console.error("Error en code.js:", error);
      return message.reply(`No pude completar el vínculo. ${error.message}`);
    }
  }
};
