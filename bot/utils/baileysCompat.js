import { reconnectCodeRequests } from "./pairingQueue.js";
import { answerBotQuestion } from "./botHelp.js";
import { getCommandPrefix } from "./commandPrefix.js";
import { startGroupPromos, stopGroupPromos } from "./groupPromos.js";
import { moderateGroupLanguage } from "./groupModeration.js";
import { moderateUnofficialBot } from "./groupAdminAi.js";
import { requestConfirmedPairingCode } from "./confirmedPairing.js";
import { handleAgentMessage } from "./agentChat.js";
import { checkGroupLinks, greetGroupMembers } from "./groupFeatures.js";
import { enforceGroupMute } from "./groupMute.js";
import { enqueueDownload } from "./downloadQueue.js";
import { notifyAway, timerSession } from "./chatFeatures.js";
import { getMenuPollMessage, handleMenuPollUpdates } from "./menuPoll.js";
import { trackMessage } from "./androidStats.js";
import fs from "fs";
import path from "path";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  getContentType,
  isJidGroup,
  isLidUser,
  isPnUser,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  proto,
  useMultiFileAuthState
} from "@whiskeysockets/baileys";
import qrcode from "qrcode-terminal";
import pino from "pino";
import { Boom } from "@hapi/boom";
import config from "../config.js";
import { logError, logInfo, logStep, logSuccess, logWarn } from "./logger.js";
import { detectRuntime, resolveAuthPath } from "./runtime.js";
import { publishAndroid, publishQr } from "./androidStatus.js";
import { patchBotState } from "./appState.js";

const logger = pino({ level: "silent" });
const messageStore = global.baileysMessageStore || (global.baileysMessageStore = new Map());

let versionRequest;
let versionExpiresAt = 0;

function preferredBaileysVersion() {
  if (!versionRequest || Date.now() >= versionExpiresAt) {
    versionExpiresAt = Infinity;
    versionRequest = fetchLatestBaileysVersion()
      .catch(() => ({ isLatest: false }))
      .then(result => {
        versionExpiresAt = Date.now() + (result.isLatest ? 30 * 60_000 : 60_000);
        return result;
      });
  }
  return versionRequest;
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function cleanPhone(text = "") {
  return text.replace(/\D/g, "");
}

function toSerializedJid(jid = "") {
  if (!jid) return "";
  if (jid.includes("@")) return jid;
  return `${jid}@s.whatsapp.net`;
}

function getMessageDestination(sock, rawMessage) {
  const { remoteJid, remoteJidAlt, fromMe } = rawMessage.key;
  if (!fromMe || !isLidUser(remoteJid)) return remoteJid;

  const { user, authState } = sock;
  const me = authState?.creds?.me;
  const localIds = [user?.id, user?.lid, me?.id, me?.lid].map(jidNormalizedUser);
  const ownPhone = localIds.find(isPnUser);
  if (!ownPhone) return remoteJid;

  // fromMe identifies the sender, including commands typed to other contacts.
  // Only a destination proven to be the account's self-chat can use its PN.
  const alternate = jidNormalizedUser(remoteJidAlt);
  if (alternate && !localIds.includes(alternate)) return remoteJid;
  const ownLids = localIds.filter(isLidUser);
  const self = ownLids.length
    ? ownLids.includes(jidNormalizedUser(remoteJid))
    : alternate === ownPhone;
  return self ? ownPhone : remoteJid;
}

function getTextFromMessageContent(content) {
  if (!content) return "";

  // Al pulsar un boton o una fila, WhatsApp puede enviar el ID de la opcion
  // en vez del texto visible. El ID contiene el comando que debe ejecutar el bot.
  const nativeFlow = content.interactiveResponseMessage?.nativeFlowResponseMessage;
  let nativeFlowParams = {};
  if (nativeFlow?.paramsJson) {
    try {
      nativeFlowParams = JSON.parse(nativeFlow.paramsJson) || {};
    } catch {
      // Algunas versiones de cliente usan un formato distinto.
    }
  }

  return (
    content.conversation ||
    content.extendedTextMessage?.text ||
    content.imageMessage?.caption ||
    content.videoMessage?.caption ||
    content.documentMessage?.caption ||
    content.buttonsResponseMessage?.selectedButtonId ||
    content.buttonsResponseMessage?.selectedDisplayText ||
    content.listResponseMessage?.singleSelectReply?.selectedRowId ||
    content.listResponseMessage?.selectedRowId ||
    content.listResponseMessage?.title ||
    content.templateButtonReplyMessage?.selectedId ||
    content.templateButtonReplyMessage?.selectedDisplayText ||
    nativeFlowParams.id ||
    nativeFlowParams.selectedId ||
    nativeFlowParams.selectedRowId ||
    nativeFlowParams.selected_row_id ||
    nativeFlowParams.row_id ||
    nativeFlowParams.button_id ||
    content.interactiveResponseMessage?.body?.text ||
    ""
  );
}

function getQuotedKey(rawMessage, contextInfo) {
  if (!contextInfo?.stanzaId) return null;

  return {
    id: contextInfo.stanzaId,
    remoteJid: rawMessage.key.remoteJid,
    participant: contextInfo.participant || contextInfo.remoteJid || rawMessage.key.remoteJid
  };
}

function isViewOnceContent(messageContent, normalized) {
  return Boolean(
    messageContent?.viewOnceMessage || messageContent?.viewOnceMessageV2 ||
    messageContent?.viewOnceMessageV2Extension ||
    normalized.viewOnceMessage ||
      normalized.viewOnceMessageV2 ||
      normalized.viewOnceMessageV2Extension
  );
}

const mediaTypes = [
  "imageMessage",
  "videoMessage",
  "audioMessage",
  "documentMessage",
  "stickerMessage"
];

function getMediaNode(normalized, contentType) {
  if (contentType && mediaTypes.includes(contentType)) {
    return {
      type: contentType,
      node: normalized[contentType]
    };
  }

  for (const type of mediaTypes) {
    if (normalized?.[type]) {
      return {
        type,
        node: normalized[type]
      };
    }
  }

  return null;
}

function mimeToMessageKind(mimetype = "", options = {}) {
  if (options.sendMediaAsSticker || mimetype.includes("webp")) return "sticker";
  if (mimetype.startsWith("image/")) return "image";
  if (mimetype.startsWith("video/")) return "video";
  if (mimetype.startsWith("audio/")) return "audio";
  return "document";
}

export class CompatMessageMedia {
  constructor(mimetype, data, filename = "") {
    this.mimetype = mimetype;
    this.data = data;
    this.filename = filename;
  }

  static async fromUrl(url) {
    const res = await fetch(url, {
      headers: {
        "user-agent": "Mozilla/5.0"
      }
    });

    if (!res.ok) {
      throw new Error(`No se pudo descargar media desde URL. HTTP ${res.status}`);
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    const mimetype = res.headers.get("content-type") || "application/octet-stream";
    const nameFromUrl = new URL(url).pathname.split("/").filter(Boolean).pop() || "media";

    return new CompatMessageMedia(mimetype, buffer.toString("base64"), nameFromUrl);
  }
}

async function sendCompatMessage(sock, jid, content, options = {}, quoted) {
  const mentions = options.mentions || [];

  if (typeof content === "string") {
    return await sock.sendMessage(
      jid,
      {
        text: content,
        mentions
      },
      quoted ? { quoted } : {}
    );
  }

  if (content instanceof CompatMessageMedia) {
    const buffer = Buffer.from(content.data, "base64");
    const kind = mimeToMessageKind(content.mimetype, options);
    const caption = options.caption;

    if (kind === "sticker") {
      return await sock.sendMessage(
        jid,
        {
          sticker: buffer,
          mimetype: "image/webp"
        },
        quoted ? { quoted } : {}
      );
    }

    if (kind === "image") {
      return await sock.sendMessage(
        jid,
        {
          image: buffer,
          caption,
          mimetype: content.mimetype,
          mentions
        },
        quoted ? { quoted } : {}
      );
    }

    if (kind === "video") {
      return await sock.sendMessage(
        jid,
        {
          video: buffer,
          caption,
          mimetype: content.mimetype,
          gifPlayback: Boolean(options.sendVideoAsGif),
          mentions
        },
        quoted ? { quoted } : {}
      );
    }

    if (kind === "audio") {
      return await sock.sendMessage(
        jid,
        {
          audio: buffer,
          mimetype: content.mimetype,
          fileName: content.filename,
          ptt: Boolean(options.sendAudioAsVoice)
        },
        quoted ? { quoted } : {}
      );
    }

    return await sock.sendMessage(
      jid,
      {
        document: buffer,
        mimetype: content.mimetype,
        fileName: content.filename || "archivo",
        caption,
        mentions
      },
      quoted ? { quoted } : {}
    );
  }

  throw new Error("Contenido no soportado por el adaptador de Baileys.");
}

async function buildChatAdapter(sock, rawMessage) {
  const jid = rawMessage.key.remoteJid;
  const isGroup = isJidGroup(jid);
  const metadata = isGroup ? await sock.groupMetadata(jid) : null;

  return {
    id: {
      _serialized: jid
    },
    isGroup,
    participants: (metadata?.participants || []).map((participant) => ({
      id: {
        _serialized: participant.id
      },
      isAdmin: ["admin", "superadmin"].includes(participant.admin || "")
    })),
    async removeParticipants(participants) {
      return await sock.groupParticipantsUpdate(jid, participants, "remove");
    }
  };
}

function resolveQuotedMessage(quotedKey, context, cachedOnly) {
  if (!quotedKey) return null;
  const cached = messageStore.get(`${quotedKey.remoteJid}:${quotedKey.id}`);
  if (cached) return cached;
  return !cachedOnly && context?.quotedMessage ? { key: quotedKey, message: context.quotedMessage } : null;
}

function buildDataShape(rawMessage, normalized, mediaInfo, type) {
  const mediaNode = mediaInfo?.node;

  return {
    id: {
      id: rawMessage.key.id,
      _serialized: rawMessage.key.id
    },
    notifyName: rawMessage.pushName,
    pushname: rawMessage.pushName,
    filename: mediaNode?.fileName || "",
    caption:
      normalized?.imageMessage?.caption ||
      normalized?.videoMessage?.caption ||
      normalized?.documentMessage?.caption ||
      "",
    mimetype: mediaNode?.mimetype || "",
    type,
    isViewOnce: isViewOnceContent(rawMessage.message, normalized)
  };
}

function buildMessageAdapter(sock, rawMessage, destination = getMessageDestination(sock, rawMessage), receivedAt) {
  const normalized = normalizeMessageContent(rawMessage.message) || rawMessage.message || {};
  const contentType = getContentType(normalized);
  const context = (contentType ? normalized[contentType] : normalized)?.contextInfo;
  const quotedKey = getQuotedKey(rawMessage, context);
  const mediaInfo = getMediaNode(normalized, contentType);
  const type = mediaInfo?.type || contentType || "conversation";

  const adapter = {
    raw: rawMessage,
    key: rawMessage.key,
    id: {
      id: rawMessage.key.id,
      _serialized: rawMessage.key.id
    },
    body: getTextFromMessageContent(normalized),
    from: destination,
    receivedAt,
    fromMe: Boolean(rawMessage.key.fromMe),
    author: rawMessage.key.participant || rawMessage.key.remoteJid,
    mentionedIds: context?.mentionedJid || [],
    hasQuotedMsg: Boolean(quotedKey),
    quotedId: quotedKey?.id,
    hasMedia: Boolean(mediaInfo?.node),
    type,
    _data: buildDataShape(rawMessage, normalized, mediaInfo, type),
    async reply(content, _unused, options = {}) {
      const quoted =
        !rawMessage.key.fromMe && destination === rawMessage.key.remoteJid
          ? rawMessage
          : undefined;
      return await sendCompatMessage(sock, destination, content, options, quoted);
    },
    async getQuotedMessage({ cachedOnly = false } = {}) {
      const quotedRaw = resolveQuotedMessage(quotedKey, context, cachedOnly);
      if (!quotedRaw) {
        throw new Error("No se encontro el mensaje citado en memoria.");
      }

      return buildMessageAdapter(sock, quotedRaw);
    },
    async downloadMedia() {
      if (!mediaInfo?.node) return null;

      const buffer = await downloadMediaMessage(
        rawMessage,
        "buffer",
        {},
        {
          logger,
          reuploadRequest: sock.updateMediaMessage
        }
      );

      const filename =
        mediaInfo.node.fileName ||
        `${rawMessage.key.id}.${(mediaInfo.node.mimetype || "").split("/")[1] || "bin"}`;

      return {
        data: buffer.toString("base64"),
        mimetype: mediaInfo.node.mimetype || "application/octet-stream",
        filename,
        filesize: buffer.length
      };
    },
    async getChat() {
      return await buildChatAdapter(sock, rawMessage);
    }
  };

  return adapter;
}

function buildClientAdapter(sock) {
  const adapter = {
    sock,
    commands: new Map(),
    recentGroupMessages(jid) {
      if (!isJidGroup(jid)) return [];
      return [...messageStore.values()].reverse().filter(raw => raw.key.remoteJid === jid)
        .slice(0, 100).map(raw => buildMessageAdapter(sock, raw));
    },
    info: {
      wid: {}
    },
    async sendMessage(jid, content, options = {}) {
      if (typeof content === "string") {
        return await sock.sendMessage(jid, {
          text: content,
          mentions: options.mentions || []
        });
      }

      return await sendCompatMessage(sock, jid, content, options);
    },
    async logout() {
      return await sock.logout();
    },
    async destroy() {
      try {
        sock.ws.close();
      } catch {}
    }
  };

  Object.defineProperty(adapter.info.wid, "_serialized", {
    get() {
      return sock.user?.id || "";
    }
  });

  return adapter;
}

function getSessionFolder(baseAuthPath, clientId) {
  return path.join(baseAuthPath, clientId);
}

function shouldReconnect(lastDisconnect) {
  const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
  return statusCode !== DisconnectReason.loggedOut;
}

export async function createBaileysRuntime() {
  const clientId = "ghost-bot";
  return await createBaileysSessionRuntime({
    clientId,
    botName: config.botName || "Ghost-Bot",
    authPath: config.authPath,
    isSubbot: false
  });
}

export async function createBaileysSessionRuntime({
  clientId,
  botName = "Ghost-Bot",
  authPath = config.authPath,
  isSubbot = false,
  expectedQrPhone,
  pairingMode
}) {
  const runtime = detectRuntime();
  const authRoot = resolveAuthPath(authPath);
  const sessionDir = getSessionFolder(authRoot, clientId);

  ensureDir(authRoot);
  ensureDir(sessionDir);

  let { state, saveCreds } = await useMultiFileAuthState(sessionDir);
  if (isSubbot && state.creds.ghostSubbotRevoked) {
    // Keep rejected credentials separate from the new companion's keys.
    const archive = fs.mkdtempSync(path.join(authRoot, ".revoked-subbot-"));
    fs.renameSync(sessionDir, path.join(archive, "session"));
    ensureDir(sessionDir);
    ({ state, saveCreds } = await useMultiFileAuthState(sessionDir));
  } else if (isSubbot && !state.creds.registered && !state.creds.account &&
      (pairingMode === "code" || state.creds.pairingCode) &&
      fs.existsSync(path.join(sessionDir, "creds.json"))) {
    // Request the push as a new companion when retrying an unfinished link.
    fs.rmSync(sessionDir, { recursive: true, force: true });
    ensureDir(sessionDir);
    ({ state, saveCreds } = await useMultiFileAuthState(sessionDir));
  }
  const { version, isLatest } = await preferredBaileysVersion();

  if (isSubbot && !state.creds.ghostSubbotBrowser) {
    state.creds.ghostSubbotBrowser = "windows";
  }
  const browser = !isSubbot ? Browsers.ubuntu(botName)
    : state.creds.ghostSubbotBrowser === "macOS" ? Browsers.macOS("Chrome") : Browsers.windows("Chrome");
  const sock = makeWASocket({
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger)
    },
    ...(isLatest ? { version } : {}),
    ...(isSubbot ? { fireInitQueries: false, connectTimeoutMs: 20_000 } : {}),
    logger,
    browser,
    markOnlineOnConnect: false,
    getMessage: async (key) => getMenuPollMessage(sock, key),
    printQRInTerminal: false,
    syncFullHistory: false
  });

  // YukiBot requests its code only after Baileys emits the first QR.
  let firstQr;
  const pairingReady = isSubbot && !state.creds.registered
    ? sock.waitForConnectionUpdate(update => {
        firstQr ||= update.qr;
        return Boolean(firstQr);
      }, 35_000)
    : null;
  pairingReady?.catch(() => {});

  const client = buildClientAdapter(sock);
  client.runtime = runtime;
  client.authPath = sessionDir;
  client.isSubbot = isSubbot;

  let qrRejected = false;
  let pendingCredentials = Promise.resolve();
  function persistCredentials() {
    pendingCredentials = pendingCredentials.catch(() => {}).then(() => saveCreds());
    void pendingCredentials.catch(error => logWarn(`Credenciales: ${error.message}`));
    return pendingCredentials;
  }
  sock.ev.on("creds.update", update => {
    if (qrRejected || state.creds.ghostSubbotRevoked) return;
    if (expectedQrPhone && update.account) {
      const linked = jidNormalizedUser(update.me?.id);
      if (linked !== `${expectedQrPhone}@s.whatsapp.net`) {
        qrRejected = true;
        queueMicrotask(() => sock.end(new Boom("El QR se escaneó desde otro número o WhatsApp no mostró el número.", {
          statusCode: DisconnectReason.loggedOut
        })));
        return;
      }
    }
    if (isSubbot && update.account) {
      update.registered = true;
      state.creds.registered = true;
    }
    persistCredentials();
  });

  return {
    sock,
    client,
    runtime,
    authPath: sessionDir,
    MessageMedia: CompatMessageMedia,
    isRegistered: state.creds.registered,
    flushCredentials: () => pendingCredentials,
    async invalidateSubbotCredentials() {
      state.creds.ghostSubbotRevoked = true;
      state.creds.registered = false;
      await persistCredentials();
    },
    async requestSubbotPairingCode(phone) {
      await pairingReady;
      return requestConfirmedPairingCode(sock, phone, browser);
    },
    async getSubbotQr() {
      await pairingReady;
      if (!firstQr) throw new Error("WhatsApp no generó un QR.");
      return firstQr;
    },
    isQrRejected: () => qrRejected
  };
}

export async function bindBaileysEvents({
  sock,
  client,
  handleCommand,
  onReconnect,
  onConnect,
  onDisconnect,
  onPairingQr,
  showQr = true,
  patchMainState = true,
  botLabel = config.botName || "Ghost-Bot"
}) {
  let requestingCode = false;
  let closed = false;
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr && patchMainState && process.env.GHOST_ANDROID_STATE && config.loginMethod === "resume") {
      sock.end(new Boom("La sesión necesita vincularse de nuevo.", { statusCode: DisconnectReason.loggedOut }));
      return;
    }

    if (showQr && qr && config.loginMethod?.toLowerCase() === "qr") {
      if (process.env.GHOST_ANDROID_STATE && patchMainState) {
        try { await publishQr(qr); }
        catch { publishAndroid('error', { error: 'No se pudo dibujar el QR.' }); }
      } else if (onPairingQr) {
        onPairingQr(qr);
      } else {
        logStep("Escanea este QR con WhatsApp.");
        qrcode.generate(qr, { small: true });
      }
    }

    if (qr && patchMainState && process.env.GHOST_ANDROID_STATE && config.loginMethod === "code" &&
        !sock.authState.creds.registered && !requestingCode) {
      requestingCode = true;
      try {
        const code = await sock.requestPairingCode(cleanPhone(config.phoneNumber));
        if (!closed && !sock.authState.creds.registered) publishAndroid('code', { code });
      } catch {
        requestingCode = false;
        if (!closed) publishAndroid('error', { error: 'WhatsApp no generó el código. Revisá el número o probá con QR.' });
      }
    }

    if (connection === "open") {
      onPairingQr?.(null);
      reconnectCodeRequests(client);
      timerSession(sock, true);
      try { startGroupPromos(sock); }
      catch (error) { logWarn(`No se pudieron cargar las promociones: ${error.message}`); }
      if (patchMainState) {
        patchBotState({ status: "ready" });
        publishAndroid("ready");
      }
      onConnect?.();
      logSuccess(`${botLabel} esta listo.`);
      logInfo(`Prefijo: ${config.prefix} | Owner: ${config.ownerName} | Provider: baileys`);
    }

    if (connection === "close") {
      onPairingQr?.(null);
      onDisconnect?.();
      timerSession(sock, false);
      stopGroupPromos(sock);
      closed = true;
      if (patchMainState) {
        patchBotState({ status: "disconnected" });
      }
      const statusCode = new Boom(lastDisconnect?.error)?.output?.statusCode;
      if (patchMainState) publishAndroid(statusCode === DisconnectReason.loggedOut ? "loggedOut" : "reconnecting", { reason: statusCode });
      logWarn(`${botLabel} desconectado: ${statusCode || "sin codigo"}`);

      if (shouldReconnect(lastDisconnect)) {
        logStep(`Reconectando ${botLabel}...`);
        onReconnect?.();
      }
    }
  });

  sock.ev.on("group-participants.update", update => {
    void greetGroupMembers(sock, update).catch(error => logWarn(`Aviso de participantes: ${error.message}`));
  });

  sock.ev.on("messages.update", updates => {
    void handleMenuPollUpdates(sock, updates).catch(error => logWarn(`Menú interactivo: ${error.message}`));
  });

  const pendingChats = new Map();
  const receivedMessages = new Set();

  async function processMessage(message) {
    if (await enforceGroupMute(sock, message).catch(error => {
      logWarn(`Silencio de grupo: ${error.message}`);
      return false;
    })) return;
    void checkGroupLinks(sock, message).catch(error => logWarn(`Antilink: ${error.message}`));
    void notifyAway(sock, message, config.prefix).catch(error => logWarn(`AFK: ${error.message}`));
    const prompt = message.body.trim();
    const prefix = getCommandPrefix(prompt, config.prefix);
    const isCommand = Boolean(prefix);
    if (!isCommand) {
      void moderateUnofficialBot(sock, message, config.prefix, client).catch(error => logWarn(`Admin AI: ${error.message}`));
      void moderateGroupLanguage(sock, message).catch(error => logWarn(`Moderación: ${error.message}`));
    }
    if (message.quotedId && prompt && !isCommand) {
      try {
        if (await handleAgentMessage({ sock, message, prompt, quotedOnly: true })) return;
      } catch (error) {
        logWarn(`Agente: ${error.message}`);
      }
    }
    if (prompt && !isCommand && await answerBotQuestion(message, client.commands, config.prefix || ".")) return;
    const command = prefix && client.commands.get(prompt.slice(prefix.length).trim().split(/\s+/, 1)[0].toLowerCase());
    if (command?.category === "download" || command?.name === "play") {
      enqueueDownload(() => { if (!closed) return handleCommand(message, client); });
      return;
    }
    await handleCommand(message, client);
  }

  sock.ev.on("messages.upsert", ({ messages, type }) => {
    for (const rawMessage of messages) {
      if (!rawMessage.message || !rawMessage.key?.remoteJid) continue;
      if (rawMessage.key.remoteJid === "status@broadcast") continue;

      const { remoteJid, id, participant, fromMe } = rawMessage.key;
      messageStore.set(`${remoteJid}:${id}`, rawMessage);
      if (messageStore.size > 600) messageStore.delete(messageStore.keys().next().value);
      if (type !== "notify") continue;
      if (id) {
        const identity = JSON.stringify([remoteJid, id, participant || "", Boolean(fromMe)]);
        if (receivedMessages.has(identity)) continue;
        receivedMessages.add(identity);
        if (receivedMessages.size > 1000) receivedMessages.delete(receivedMessages.values().next().value);
      }
      const receivedAt = performance.now();
      trackMessage();
      const chat = getMessageDestination(sock, rawMessage);
      const task = (pendingChats.get(chat) || Promise.resolve())
        .then(() => { if (!closed) return processMessage(buildMessageAdapter(sock, rawMessage, chat, receivedAt)); })
        .catch(error => logWarn(`Mensaje: ${error.message}`))
        .finally(() => {
          if (pendingChats.get(chat) === task) pendingChats.delete(chat);
        });
      pendingChats.set(chat, task);
    }
  });

}

export async function maybeRequestPairingCode(sock, isRegistered) {
  if (!process.env.GHOST_ANDROID_STATE && config.loginMethod?.toLowerCase() === "code" && !isRegistered) {
    const phone = cleanPhone(config.phoneNumber || process.env.PHONE_NUMBER || "");

    if (!phone) {
      logWarn("Se selecciono el modo code pero no se proporciono PHONE_NUMBER. Se usara QR.");
    } else {
      const pairingCode = await sock.requestPairingCode(phone);
      logInfo(`Codigo de emparejamiento: ${pairingCode}`);
    }
  }
}
