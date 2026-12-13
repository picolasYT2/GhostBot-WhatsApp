import QRCode from "qrcode";
import { isJidGroup } from "@whiskeysockets/baileys";
import { senderIds } from "../utils/chatFeatures.js";
import { getSubbot, startSubbot, stopSubbot } from "../utils/subbotManager.js";
import { cancelCode, pendingCode, queueCode } from "../utils/pairingQueue.js";
import { isPrivatePairingChat, normalizePairingPhone, senderPairingPhone } from "../utils/pairingPhone.js";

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
        if (!message.fromMe && phone !== sender && pendingCode(phone)?.ownerChat !== message.from) {
          return message.reply("Podés apagar el subbot de tu propia cuenta.");
        }
        const pending = pendingCode(phone);
        if (pending && (message.fromMe || pending.ownerChat === message.from)) {
          cancelCode(phone);
          return message.reply("Cancelé la solicitud de código.");
        }
        await stopSubbot(phone);
        return message.reply("Subbot apagado correctamente.");
      }

      const pending = pendingCode(phone);
      if (pending) {
        if (pending.ownerChat !== message.from) return message.reply("Ya hay una solicitud en curso para ese número.");
        if (qr && !pending.running) cancelCode(phone);
        else {
          pending.context = { client, message, sock };
          pending.account = sock?.user?.id;
          return message.reply("Ya estoy gestionando tu código. Te lo mando en este chat.");
        }
      }
      const request = {
        phone, config, MessageMedia, fs, path, cacheDir,
        ownerChat: message.from, notifyOwner: true, pairingMode: qr ? "qr" : "code"
      };
      if (qr) {
        await message.reply("Preparando el QR…").catch(() => {});
        const result = await startSubbot({ ...request, mainClient: client });
        return await sendPairing(result, { message, sock, qr });
      }
      const existing = getSubbot(phone);
      if (existing?.status === "ready" || existing?.status === "registered" ||
          (existing?.status === "pairing_code_ready" && existing.pairingExpiresAt > Date.now())) {
        const result = await startSubbot({ ...request, mainClient: client });
        return await sendPairing(result, { message, sock, qr: false });
      }
      queueCode({
        phone, context: { client, message, sock },
        start: current => startSubbot({ ...request, mainClient: current.client }),
        deliver: sendPairing
      });
      await message.reply("Estoy preparando tu código. Te lo mando por acá cuando WhatsApp lo confirme.").catch(() => {});
    } catch (error) {
      console.error("Error en code.js:", error);
      return message.reply(`No pude completar el vínculo. ${error.message}`);
    }
  }
};
