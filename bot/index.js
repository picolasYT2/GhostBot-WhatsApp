import { startAndroidStats, trackCommand } from "./utils/androidStats.js";
import "dotenv/config";
import fs from "fs";
import path from "path";
import config from "./config.js";
import { loadPlugins } from "./utils/loadPlugins.js";
import {
  bindBaileysEvents,
  createBaileysRuntime,
  maybeRequestPairingCode
} from "./utils/baileysCompat.js";
import { getStartupHints } from "./utils/runtime.js";
import {
  installPrettyConsole,
  logBanner,
  logError,
  logInfo,
  logStep,
  logSuccess,
  logWarn
} from "./utils/logger.js";
import { startWebServer, setPairingQr } from "./utils/webServer.js";
import { getCommandPrefix } from "./utils/commandPrefix.js";
import { startAndroidDashboard } from "./utils/androidDashboard.js";
import { flushSubbotCredentials, restoreSavedSubbots } from "./utils/subbotManager.js";
import { publishAndroid } from "./utils/androidStatus.js";
import { patchBotState } from "./utils/appState.js";

const CACHE_DIR = path.resolve("./cache");
const WEB_PORT = Number.isFinite(config.webPort) ? config.webPort : 3000;
const WEB_HOST = config.webHost || "0.0.0.0";

const hosted = process.env.GHOST_HOSTED === "1";
let activeRuntime;
let webServer;
let stopping = false;

installPrettyConsole();

if (hosted && (!process.env.GHOST_PANEL_PASSWORD || config.loginMethod.toLowerCase() !== "qr")) {
  throw new Error("Configurá GHOST_PANEL_PASSWORD y mantené LOGIN_METHOD=qr para el panel de Ghost Bot.");
}

if (!process.env.GHOST_ANDROID_STATE) try {
  webServer = startWebServer({
    port: WEB_PORT,
    host: WEB_HOST,
    password: hosted ? process.env.GHOST_PANEL_PASSWORD : undefined
  });
  logSuccess(`Web de estado iniciada en http://localhost:${WEB_PORT}`);
} catch (error) {
  if (hosted) throw error;
  logError("Error iniciando la web de estado.", error);
}

if (!fs.existsSync(CACHE_DIR)) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  logSuccess("Carpeta cache creada.");
}

function clearCacheFolder() {
  try {
    if (!fs.existsSync(CACHE_DIR)) return;

    const files = fs.readdirSync(CACHE_DIR);
    let deleted = 0;

    for (const file of files) {
      const fullPath = path.join(CACHE_DIR, file);

      try {
        const stat = fs.statSync(fullPath);

        if (stat.isFile()) {
          fs.unlinkSync(fullPath);
          deleted++;
        }
      } catch (err) {
        logWarn(`No se pudo borrar ${file}: ${err.message}`);
      }
    }

    logInfo(`Cache limpiada. Archivos borrados: ${deleted}`);
  } catch (error) {
    logError("Error limpiando cache.", error);
  }
}

setInterval(() => {
  clearCacheFolder();
}, 60 * 1000);

async function buildExecutionContext(base) {
  base.client.commands = await loadPlugins();
  patchBotState({
    status: "starting",
    provider: config.provider,
    commands: base.client.commands.size,
    authPath: base.authPath,
    ownerName: config.ownerName,
    botName: config.botName,
    platform: `${base.runtime.platform}/${base.runtime.arch}`,
    node: base.runtime.node
  });
  return base;
}

async function handleCommand(message, client, shared) {
  try {
    if (await client.commands.get("audiosticker")?.onMedia?.(message, shared.sock)) return;
    if (!message?.body) return;

    const commandPrefix = getCommandPrefix(message.body, config.prefix);
    if (!commandPrefix) return;

    const commandText = message.body.slice(commandPrefix.length).trim();
    if (!commandText) return;
    const args = commandText.split(/\s+/);

    const commandName = args.shift()?.toLowerCase();
    if (!commandName) return;

    const command = client.commands.get(commandName);

    if (!command) {
      logWarn(`Comando no encontrado: ${commandName}`);
      return;
    }

    trackCommand();
    logStep(`Ejecutando comando: ${commandName}`);

    await command.execute({
      client,
      message,
      args,
      config,
      commandPrefix,
      sock: shared.sock,
      MessageMedia: shared.MessageMedia,
      fs,
      path,
      cacheDir: CACHE_DIR,
      runtime: shared.runtime,
      authPath: shared.authPath,
      reloadCommands: async () => {
        const commands = await loadPlugins();
        client.commands.clear();
        for (const [name, command] of commands) client.commands.set(name, command);
        return new Set(commands.values()).size;
      },
      reply: (content, options) => message.reply(content, undefined, options)
    });
  } catch (error) {
    logError("Error ejecutando comando.", error);
    try {
      await message.reply("Ocurrio un error al ejecutar ese comando.");
    } catch {}
  }
}

function logStartup(shared, commandsSize) {
  patchBotState({
    status: "starting",
    provider: config.provider,
    commands: commandsSize,
    authPath: shared.authPath,
    ownerName: config.ownerName,
    botName: config.botName,
    platform: `${shared.runtime.platform}/${shared.runtime.arch}`,
    node: shared.runtime.node
  });

  logBanner([
    `${config.botName} iniciado`,
    `${shared.runtime.platform}/${shared.runtime.arch} | Node ${shared.runtime.node}`,
    `Comandos: ${commandsSize} | Auth: ${shared.authPath}`,
    `Provider: ${config.provider}`
  ]);

  for (const hint of getStartupHints(shared.runtime, config)) {
    logWarn(hint);
  }
}

let reconnectTimer;
let reconnectDelay = 2000;

function scheduleReconnect() {
  if (stopping || reconnectTimer) return;
  const delay = reconnectDelay;
  reconnectDelay = Math.min(delay * 2, 45000);
  reconnectTimer = setTimeout(async () => {
    reconnectTimer = undefined;
    try {
      await startBaileysBot();
    } catch (error) {
      logError("Error reconectando Baileys.", error);
      publishAndroid("reconnecting");
      scheduleReconnect();
    }
  }, delay);
}

async function startBaileysBot() {
  const shared = await buildExecutionContext(await createBaileysRuntime());
  const { sock, client } = shared;
  activeRuntime = shared;
  const updater = globalThis[Symbol.for("ghost.androidUpdate")];

  logStartup(shared, client.commands.size);
  publishAndroid("connecting", { commands: new Set(client.commands.values()).size });

  await bindBaileysEvents({
    sock,
    client,
    handleCommand: async (message, currentClient) => {
      await handleCommand(message, currentClient, shared);
    },
    onPairingQr: hosted ? setPairingQr : undefined,
    onConnect: () => {
      updater?.setConnection(() => Promise.all([shared.flushCredentials(), flushSubbotCredentials()]));
      reconnectDelay = 2000;
      restoreSavedSubbots({ client, config, MessageMedia: shared.MessageMedia, cacheDir: CACHE_DIR })
        .catch((error) => logError("No se pudieron restaurar las sesiones guardadas.", error));
    },
    onDisconnect: () => updater?.setConnection(null),
    onReconnect: scheduleReconnect
  });

  await maybeRequestPairingCode(sock, shared.isRegistered);
}

async function startBot() {
  try {
    await startBaileysBot();
  } catch (error) {
    logError("Error iniciando el bot.", error);
    publishAndroid("error", { error: "No se pudo iniciar Baileys. Revisá la consola." });
    if (hosted) scheduleReconnect();
  }
}

if (hosted) {
  async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearTimeout(reconnectTimer);
    webServer?.close();
    activeRuntime?.sock.end(undefined);
    try {
      await Promise.all([activeRuntime?.flushCredentials(), flushSubbotCredentials()]);
    } catch (error) {
      logError("Error guardando las sesiones.", error);
      process.exit(1);
    }
    process.exit(0);
  }
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
}

startAndroidStats();
startAndroidDashboard();
startBot();
