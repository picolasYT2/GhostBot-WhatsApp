import { normalizePairingPhone } from "./pairingPhone.js";
import { trackCommand } from "./androidStats.js";
import fs from "node:fs";
import path from "node:path";
import { Boom } from "@hapi/boom";
import { DisconnectReason, useMultiFileAuthState } from "@whiskeysockets/baileys";
import { bindBaileysEvents, createBaileysSessionRuntime } from "./baileysCompat.js";
import { patchSubbotState } from "./appState.js";
import { logInfo, logWarn } from "./logger.js";
import { getCommandPrefix } from "./commandPrefix.js";
import { botIds } from "./groupFeatures.js";
import { PairingRateLimitError } from "./confirmedPairing.js";

const subbotStore = global.subbotStore || (global.subbotStore = new Map());
const pairingReuseWindow = 45_000;

function cleanPhone(text = "") {
  return text.replace(/\D/g, "");
}

async function destroyClient(client) {
  try {
    await client?.logout?.();
  } catch {}

  try {
    await client?.destroy?.();
  } catch {}
}

async function closeClient(client) {
  try {
    await client?.destroy?.();
  } catch {}
}

function createEntry(phone) {
  const existing = subbotStore.get(phone);
  if (existing) return existing;

  const entry = {
    phone,
    client: null,
    sock: null,
    status: "idle",
    pairingCode: "",
    error: "",
    ownerChat: "",
    authPath: "",
    shuttingDown: false,
    lastNotificationError: "",
    restartPromise: null,
    createdAt: Date.now(),
    updatedAt: Date.now()
  };

  subbotStore.set(phone, entry);
  return entry;
}

function publishSubbotState() {
  patchSubbotState(
    listSubbots().map(({ pairingCode, ...subbot }) => ({
      ...subbot,
      hasPairingCode: Boolean(pairingCode)
    }))
  );
}

function touchEntry(entry, patch = {}) {
  Object.assign(entry, patch, { updatedAt: Date.now() });
  publishSubbotState();
  return entry;
}

async function notify(mainClient, ownerChat, text) {
  if (!mainClient || !text) return false;

  const fallbackPhone = cleanPhone(process.env.OWNER_NUMBER || "");
  const fallbackJid = fallbackPhone ? `${fallbackPhone}@s.whatsapp.net` : "";
  const targets = [ownerChat || fallbackJid].filter(Boolean);

  for (const target of targets) {
    try {
      await mainClient.sendMessage(target, text);
      return true;
    } catch (error) {
      logWarn(`No se pudo notificar a ${target}: ${error?.message || error}`);
    }
  }

  return false;
}

function buildCommandContext({
  subClient,
  mainClient,
  config,
  MessageMedia,
  fs,
  path,
  cacheDir,
  runtime
}) {
  subClient.commands = mainClient?.commands || new Map();

  return async function handleCommand(message) {
    try {
      if (await subClient.commands.get("audiosticker")?.onMedia?.(message, subClient.sock)) return;
      if (!message?.body) return;
      const commandPrefix = getCommandPrefix(message.body, config.prefix);
      if (!commandPrefix) return;

      const args = message.body
        .slice(commandPrefix.length)
        .trim()
        .split(/\s+/);

      const commandName = args.shift()?.toLowerCase();
      if (!commandName) return;

      const command = subClient.commands.get(commandName);
      if (!command) return;

      trackCommand();
      await command.execute({
        client: subClient,
        message,
        args,
        config,
        commandPrefix,
        sock: subClient.sock,
        MessageMedia,
        fs,
        path,
        cacheDir,
        runtime,
        authPath: subClient.authPath,
        reply: (content, options) => message.reply(content, undefined, options)
      });
    } catch (error) {
      console.error("Error en subbot:", error);
      try {
        await message.reply("Error ejecutando comando en subbot.");
      } catch {}
    }
  };
}

function normalizeDisconnectReason(reason) {
  const statusCode = new Boom(reason?.error)?.output?.statusCode;
  return String(statusCode || reason || "desconectado");
}

function attachSubbotLifecycle({ sock, runtime, entry, mainClient, ownerChat, notifyOwner, prefix }) {
  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, isNewLogin } = update;
    if (entry.sock !== sock || subbotStore.get(entry.phone) !== entry) return;

    if (runtime.isQrRejected()) {
      if (connection === "close") {
        touchEntry(entry, { status: "disconnected", pairingCode: "", error: "El QR no corresponde al número solicitado." });
        if (notifyOwner) await notify(mainClient, ownerChat, "El QR no corresponde al número solicitado. Pedí un QR nuevo para el número que lo va a escanear.");
      }
      return;
    }

    if (isNewLogin && !entry.shuttingDown) {
      touchEntry(entry, { status: "registered", pairingCode: "", error: "" });
    }

    if (connection === "open") {
      if (entry.shuttingDown) {
        return;
      }

      touchEntry(entry, { status: "ready", error: "", pairingCode: "", reconnectDelay: 1500 });
      if (notifyOwner) {
        const ok = await notify(mainClient, ownerChat, "Subbot conectado y listo para usar comandos.");
        if (!ok) {
          touchEntry(entry, {
            lastNotificationError: "No se pudo enviar aviso de subbot conectado."
          });
        }
      }
    }

    if (connection === "close") {
      if (entry.shuttingDown) {
        if (entry.status !== "stopping") touchEntry(entry, { status: "stopped", error: "" });
        return;
      }

      const reasonText = normalizeDisconnectReason(lastDisconnect);

      if (Number(reasonText) === DisconnectReason.loggedOut) {
        if (entry.status === "invalidating") return;
        const wasLinked = Boolean(sock.authState.creds.account || sock.authState.creds.registered) ||
          ["ready", "registered"].includes(entry.status);
        const error = wasLinked
          ? "WhatsApp cerró la sesión del subbot (401)."
          : "WhatsApp rechazó el vínculo antes de completarlo (401).";
        touchEntry(entry, {
          status: "invalidating", pairingCode: "", qr: "", pairingExpiresAt: 0, error
        });
        const revocation = runtime.invalidateSubbotCredentials();
        entry.revocation = revocation;
        try {
          await revocation;
        } catch (cause) {
          logWarn(`No se pudo guardar el cierre de sesión del subbot: ${cause.message}`);
        } finally {
          if (entry.revocation === revocation) entry.revocation = null;
        }
        if (entry.sock !== sock || entry.shuttingDown || subbotStore.get(entry.phone) !== entry) return;
        touchEntry(entry, { client: null, sock: null, flushCredentials: null, status: "disconnected", pairingCode: "", error });
        if (notifyOwner) {
          await notify(mainClient, ownerChat, `${error}\nPedí un código nuevo con ${prefix}code +${entry.phone}.`);
        }
        return;
      }

      if (entry.reconnectTimer || entry.restartPromise) return;
      if (!sock.authState.creds.account && entry.status !== "registered") {
        const codeWasIssued = ["pairing_code_ready", "pairing_qr_ready"].includes(entry.status);
        touchEntry(entry, { status: "disconnected", pairingCode: "", error: reasonText });
        if (notifyOwner && codeWasIssued) {
          await notify(mainClient, ownerChat,
            `WhatsApp cerró el intento de vínculo (${reasonText}). Podés pedir un QR con .code qr +${entry.phone}.`);
        }
        return;
      }

      touchEntry(entry, {
        status: "disconnected",
        error: reasonText
      });

      if (notifyOwner) {
        const ok = await notify(mainClient, ownerChat, `Subbot desconectado: ${reasonText}`);
        if (!ok) {
          touchEntry(entry, {
            lastNotificationError: `No se pudo enviar aviso de desconexion: ${reasonText}`
          });
        }
      }
    }
  });
}

async function requestPairingCode({
  runtime,
  entry,
  normalizedPhone
}) {
  const pairingCode = await runtime.requestSubbotPairingCode(normalizedPhone);
  if (entry.sock !== runtime.sock || entry.status === "disconnected" || entry.shuttingDown) {
    throw new Error("WhatsApp cerró la conexión antes de confirmar el vínculo.");
  }
  if (entry.status !== "ready" && entry.status !== "registered") {
    touchEntry(entry, { status: "pairing_code_ready", pairingCode, error: "" });
  }
  logInfo("Baileys generó un código de vínculo para el subbot.");
  return pairingCode;
}

async function bootSubbotRuntime({
  normalizedPhone,
  mainClient,
  config,
  MessageMedia,
  fs,
  path,
  cacheDir,
  entry,
  ownerChat,
  notifyOwner,
  pairingMode,
  onReconnectRuntime
}) {
  const clientId = `ghost-subbot-${normalizedPhone}`;
  const runtime = await createBaileysSessionRuntime({
    clientId,
    botName: `${config.botName || "Ghost-Bot"} Subbot`,
    authPath: config.authPath,
    isSubbot: true,
    pairingMode,
    expectedQrPhone: pairingMode === "qr" ? normalizedPhone : undefined
  });

  const { sock, client, authPath: sessionDir, MessageMedia: CompatMessageMedia } = runtime;

  client.mainClientRef = mainClient || null;
  client.subbotMeta = {
    phone: normalizedPhone,
    clientId,
    ownerChat,
    authPath: config.authPath || "./data/auth",
    sessionDir
  };

  touchEntry(entry, {
    client,
    sock,
    authPath: sessionDir,
    flushCredentials: runtime.flushCredentials,
    status: runtime.isRegistered ? "registered" : "starting",
    pairingCode: "",
    error: ""
  });

  const handleCommand = buildCommandContext({
    subClient: client,
    mainClient,
    config,
    MessageMedia: CompatMessageMedia || MessageMedia,
    fs,
    path,
    cacheDir,
    runtime: runtime.runtime
  });

  await bindBaileysEvents({
    sock,
    client,
    handleCommand,
    showQr: false,
    patchMainState: false,
    botLabel: `Subbot ${normalizedPhone}`,
    onReconnect: async () => {
      if (entry.shuttingDown || entry.sock !== sock || entry.reconnectTimer || runtime.isQrRejected()) return;
      if (!sock.authState.creds.account && entry.status !== "registered") return;
      touchEntry(entry, { status: "reconnecting" });
      const delay = entry.reconnectDelay || 1500;
      entry.reconnectDelay = Math.min(delay * 2, 45_000);
      entry.reconnectTimer = setTimeout(async () => {
        entry.reconnectTimer = null;
        try {
          await runtime.flushCredentials();
          if (!entry.shuttingDown && entry.sock === sock) await onReconnectRuntime?.();
        } catch (error) {
          touchEntry(entry, { status: "error", error: String(error.message || error) });
        }
      }, delay);
    }
  });

  attachSubbotLifecycle({
    sock,
    runtime,
    entry,
    mainClient,
    ownerChat,
    notifyOwner,
    prefix: config.prefix || "."
  });

  return runtime;
}

async function restartSubbotRuntime(context) {
  const { entry } = context;

  if (entry.shuttingDown) {
    return null;
  }

  if (entry.restartPromise) {
    return await entry.restartPromise;
  }

  entry.restartPromise = (async () => {
    const previousClient = entry.client;
    await closeClient(previousClient);

    const runtime = await bootSubbotRuntime({
      ...context,
      onReconnectRuntime: async () => {
        await restartSubbotRuntime(context);
      }
    });

    if (!runtime.isRegistered) {
      await closeClient(runtime.client);
      touchEntry(entry, { status: "disconnected", pairingCode: "", error: "No se guardó el vínculo." });
    }

    return runtime;
  })();

  try {
    return await entry.restartPromise;
  } finally {
    entry.restartPromise = null;
  }
}

export function listSubbots() {
  return [...subbotStore.values()].map((entry) => ({
    phone: entry.phone,
    status: entry.status,
    pairingCode: entry.pairingCode,
    error: entry.error,
    ownerChat: entry.ownerChat,
    lastNotificationError: entry.lastNotificationError || "",
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt
  }));
}

export function listPublicSubbots() {
  return [];
}

export function linkedGhostBotIds(client) {
  const sockets = [client?.sock, client?.mainClientRef?.sock,
    ...[...subbotStore.values()].map(entry => entry.sock).filter(sock => sock?.authState?.creds?.registered)];
  return [...new Set(sockets.filter(Boolean).flatMap(botIds))];
}

export function getSubbot(phone) {
  const normalized = cleanPhone(phone);
  return normalized ? subbotStore.get(normalized) || null : null;
}

export async function stopSubbot(phone, { authRoot } = {}) {
  const normalized = cleanPhone(phone);
  if (!normalized) {
    throw new Error("Numero invalido.");
  }

  const entry = subbotStore.get(normalized);
  if (!entry?.authPath && !authRoot) {
    throw new Error("No encontre un subbot activo con ese numero.");
  }

  const session = entry?.authPath || (authRoot && path.join(authRoot, `ghost-subbot-${normalized}`));
  if (entry) {
    touchEntry(entry, { status: "stopping", shuttingDown: true });
    clearTimeout(entry.reconnectTimer);
    await entry.revocation?.catch(() => {});
    await destroyClient(entry.client);
    await entry.flushCredentials?.().catch(() => {});
  }

  try {
    if (session) fs.rmSync(session, { recursive: true, force: true });
  } catch (error) {
    if (entry) touchEntry(entry, { status: "error", error: "No se pudo borrar la sesión." });
    throw error;
  }
  subbotStore.delete(normalized);
  publishSubbotState();
}

export async function startSubbot({
  phone,
  mainClient,
  config,
  MessageMedia,
  fs,
  path,
  cacheDir,
  ownerChat = "",
  notifyOwner = true,
  pairingMode = "code"
}) {
  const normalizedPhone = normalizePairingPhone(phone);

  if (!normalizedPhone) {
    throw new Error("Ingresá un número válido con el código de país.");
  }

  const existing = subbotStore.get(normalizedPhone);
  if (existing?.status === "ready" || existing?.status === "registered") {
    return {
      phone: normalizedPhone,
      pairingCode: "YA_VINCULADO",
      clientId: existing.client?.subbotMeta?.clientId || `ghost-subbot-${normalizedPhone}`,
      alreadyLinked: true
    };
  }

  if (existing?.status === "invalidating") {
    throw new Error("Estoy terminando de cerrar el vínculo anterior. Volvé a pedir el código en unos segundos.");
  }
  if (existing && ["starting", "reconnecting", "stopping"].includes(existing.status)) {
    throw new Error("Ya hay una solicitud de vínculo en curso para ese número. Esperá su respuesta.");
  }

  if (existing?.sock && existing.pairingExpiresAt > Date.now() &&
      (existing.status === "pairing_code_ready" || existing.status === "pairing_qr_ready")) {
    if (existing.ownerChat !== ownerChat) {
      throw new Error("Ese número ya tiene un vínculo en curso.");
    }
    if (pairingMode === "qr" && existing.status === "pairing_qr_ready" && existing.qr) {
      return { phone: normalizedPhone, qr: existing.qr, alreadyLinked: false };
    }
    if (pairingMode === "code" && existing.status === "pairing_code_ready" && existing.pairingCode) {
      return { phone: normalizedPhone, pairingCode: existing.pairingCode, alreadyLinked: false };
    }
  }

  if (pairingMode === "code" && existing?.codeRetryAt > Date.now()) {
    throw new PairingRateLimitError(existing.codeRetryAt, { cooldown: true });
  }

  const entry = createEntry(normalizedPhone);
  const previous = entry.client;
  clearTimeout(entry.reconnectTimer);
  entry.reconnectTimer = null;
  touchEntry(entry, {
    client: null,
    sock: null,
    status: "starting",
    pairingCode: "",
    qr: "",
    pairingExpiresAt: 0,
    error: "",
    ownerChat,
    shuttingDown: false
  });
  if (previous) await closeClient(previous);

  const runtime = await bootSubbotRuntime({
    normalizedPhone,
    mainClient,
    config,
    MessageMedia,
    fs,
    path,
    cacheDir,
    entry,
    ownerChat,
    notifyOwner,
    pairingMode,
    onReconnectRuntime: async () => {
      await restartSubbotRuntime({
        normalizedPhone,
        mainClient,
        config,
        MessageMedia,
        fs,
        path,
        cacheDir,
        entry,
        ownerChat,
        notifyOwner
      });
    }
  }).catch((error) => {
    touchEntry(entry, { status: "error", error: String(error.message || error) });
    throw error;
  });

  if (runtime.isRegistered) {
    return {
      phone: normalizedPhone,
      pairingCode: "YA_VINCULADO",
      clientId: runtime.client.subbotMeta.clientId,
      alreadyLinked: true
    };
  }

  try {
    if (pairingMode === "qr") {
      const qr = await runtime.getSubbotQr();
      if (entry.sock !== runtime.sock || entry.status === "disconnected" || entry.shuttingDown) {
        throw new Error("WhatsApp cerró la conexión antes de mostrar el QR.");
      }
      touchEntry(entry, { status: "pairing_qr_ready", error: "", qr, pairingExpiresAt: Date.now() + pairingReuseWindow });
      return { phone: normalizedPhone, qr, alreadyLinked: false };
    }

    const pairingCode = await requestPairingCode({
      runtime,
      entry,
      normalizedPhone
    });
    entry.pairingExpiresAt = Date.now() + pairingReuseWindow;

    return {
      phone: normalizedPhone,
      pairingCode,
      clientId: runtime.client.subbotMeta.clientId,
      alreadyLinked: false
    };
  } catch (error) {
    const message = String(error?.message || "No se pudo generar el codigo.");
    if (error instanceof PairingRateLimitError) entry.codeRetryAt = Math.max(entry.codeRetryAt || 0, error.retryAt);
    if (subbotStore.get(normalizedPhone) === entry && entry.sock === runtime.sock && !entry.shuttingDown &&
        entry.status !== "registered" && entry.status !== "ready") {
      touchEntry(entry, { client: null, sock: null, status: "error", error: message });
      await closeClient(runtime.client);
    }

    throw error;
  }
}

export async function flushSubbotCredentials() {
  await Promise.all([...subbotStore.values()].map(entry => entry.flushCredentials?.()));
}

export async function restoreSavedSubbots({ client, config, MessageMedia, cacheDir }) {
  if (!process.env.GHOST_ANDROID_STATE && process.env.GHOST_HOSTED !== "1") return;
  const root = path.resolve(config.authPath || "./data/auth");
  const directories = fs.readdirSync(root, { withFileTypes: true });
  for (const directory of directories) {
    const match = /^ghost-subbot-(\d{8,15})$/.exec(directory.name);
    if (!directory.isDirectory() || !match) continue;
    const phone = match[1];
    const existing = getSubbot(phone);
    if (existing && !["error", "disconnected"].includes(existing.status)) {
      if (existing.client) {
        existing.client.mainClientRef = client;
        existing.client.commands = client.commands;
      }
      continue;
    }
    try {
      // Use the same reader as the socket, including recovery from creds.json.bak.
      const { state: { creds: credentials } } = await useMultiFileAuthState(path.join(root, directory.name));
      if (!credentials.registered || credentials.ghostSubbotRevoked) continue;
      await startSubbot({ phone, mainClient: client, config, MessageMedia, fs, path, cacheDir, notifyOwner: false });
    } catch (error) {
      const entry = createEntry(phone);
      touchEntry(entry, { status: "error", error: String(error.message || error) });
    }
  }
}
