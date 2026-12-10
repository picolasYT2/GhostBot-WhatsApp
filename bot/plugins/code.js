import QRCode from "qrcode";
import { isJidGroup } from "@whiskeysockets/baileys";
import { senderIds } from "../utils/chatFeatures.js";
import { startSubbot, stopSubbot } from "../utils/subbotManager.js";
import { PairingRateLimitError } from "../utils/confirmedPairing.js";
import { isPrivatePairingChat, normalizePairingPhone, senderPairingPhone } from "../utils/pairingPhone.js";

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
        await stopSubbot(phone);
        return message.reply("Subbot apagado correctamente.");
      }

      const notice = message.reply(qr ? "Preparando el QR…" :
        "Solicitando el código a WhatsApp. Podés abrir Dispositivos vinculados → Vincular un dispositivo → Vincular con el número de teléfono.")
        .catch(() => {});
      const [result] = await Promise.all([startSubbot({
        phone, mainClient: client, config, MessageMedia, fs, path, cacheDir,
        ownerChat: message.from, notifyOwner: true, pairingMode: qr ? "qr" : "code"
      }), notice]);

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
          sent.push(await message.reply(result.pairingCode));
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
    } catch (error) {
      if (error instanceof PairingRateLimitError) {
        return message.reply(qr ? error.message : `${error.message}\nSi tenés otra pantalla, podés pedir un QR con ${prefix}qr.`);
      }
      console.error("Error en code.js:", error);
      return message.reply(`No pude completar el vínculo. ${error.message}` +
        (qr || stop ? "" : `\nTambién podés usar ${prefix}qr seguido del número.`));
    }
  }
};
