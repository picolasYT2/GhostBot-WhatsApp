import QRCode from "qrcode";
import { startSubbot, stopSubbot } from "../utils/subbotManager.js";
import { isPrivatePairingChat, normalizePairingPhone, senderPairingPhone } from "../utils/pairingPhone.js";

export default {
  name: "code",
  aliases: ["subbot", "serbot"],
  category: "subbots",
  description: "Vincula un subbot por código o con .code qr.",

  async execute({ client, sock = client?.sock, message, args, config, commandPrefix, MessageMedia, fs, path, cacheDir }) {
    const command = `${commandPrefix || config?.prefix || "."}code`;
    const example = "5491123456789";
    const stop = args[0]?.toLowerCase() === "stop";
    const qr = args[0]?.toLowerCase() === "qr";
    const input = (stop || qr ? args.slice(1) : args).join(" ").trim();
    const usage = `${command}${stop ? " stop" : qr ? " qr" : ""} ${example}`;
    if (!isPrivatePairingChat(message.from)) {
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

      await message.reply(qr ? "Preparando el QR…" :
        "Solicitando el código a WhatsApp. Podés abrir Dispositivos vinculados → Vincular un dispositivo → Vincular con el número de teléfono.");
      const result = await startSubbot({
        phone, mainClient: client, config, MessageMedia, fs, path, cacheDir,
        ownerChat: message.from, notifyOwner: true, pairingMode: qr ? "qr" : "code"
      });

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
          const code = result.pairingCode.replace(/^(.{4})(.{4})$/, "$1-$2");
          sent.push(await message.reply(start + "\n*›* Elegí *Vincular con el número de teléfono* e ingresá *" +
            code + "* aunque no aparezca una notificación."));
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
      console.error("Error en code.js:", error);
      return message.reply(`No pude completar el vínculo. ${error.message}` +
        (qr || stop ? "" : `\nTambién podés usar ${command} qr seguido del número.`));
    }
  }
};
