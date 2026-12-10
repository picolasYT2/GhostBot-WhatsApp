import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";
import { baseVersion, loadBotUpdate } from "./update/loader.js";

const root = path.dirname(fileURLToPath(import.meta.url));
if (process.argv[2] === "--check-update") {
  let unavailable = false;
  const latest = await loadBotUpdate(root, fetch, { onError: () => { unavailable = true; } });
  console.log(JSON.stringify({ version: latest?.version ?? baseVersion, unavailable }));
  process.exit(0);
}
const update = await loadBotUpdate(root);
let activeVersion = baseVersion;
let activeDirectory = root;
let flushCredentials;
let checking;
let restarting = false;

const updater = {
  setConnection(save) {
    flushCredentials = save;
  },
  check() {
    checking ||= (async () => {
      let unavailable = false;
      const latest = await loadBotUpdate(root, fetch, {
        keepDirectory: activeDirectory,
        onError: () => { unavailable = true; }
      });
      if (latest && latest.version > (update?.version || baseVersion)) {
        return { version: activeVersion, next: latest.version };
      }
      return { version: activeVersion, unavailable, failedBoot: Boolean(update && activeVersion !== update.version) };
    })().finally(() => { checking = undefined; });
    return checking;
  },
  restart(reportFailure) {
    if (restarting) return;
    restarting = true;
    setTimeout(async () => {
      try {
        await flushCredentials?.();
        process.exit(75);
      } catch (error) {
        restarting = false;
        await reportFailure?.();
        console.warn("La actualización quedó guardada para el próximo inicio: " + error.message);
      }
    }, 1200);
  }
};
globalThis[Symbol.for("ghost.androidUpdate")] = updater;

if (update) {
  try {
    await import(pathToFileURL(path.join(update.directory, "index.js")).href);
    activeVersion = update.version;
    activeDirectory = update.directory;
    console.log(`Ghost Bot actualizó su motor a la revisión ${update.version}.`);
  } catch {
    console.warn("El motor actualizado no pudo cargar. Iniciando la versión del APK.");
    await import("./index.js");
  }
} else {
  await import("./index.js");
}
console.log(`Revisión activa de Ghost Bot: ${activeVersion}.`);

const stateDirectory = process.env.GHOST_ANDROID_STATE;
if (stateDirectory) {
  const requestPath = path.join(stateDirectory, "update-request");
  const resultPath = path.join(stateDirectory, "update-result.json");
  let currentRequest;
  const report = async (id, result) => {
    const temporary = resultPath + ".tmp";
    await fs.writeFile(temporary, JSON.stringify({ id, ...result }));
    await fs.rename(temporary, resultPath);
  };
  setInterval(async () => {
    if (currentRequest || restarting) return;
    const id = await fs.readFile(requestPath, "utf8").catch(() => null);
    if (!id || currentRequest || restarting) return;
    currentRequest = id;
    try {
      await fs.unlink(requestPath);
      const result = await updater.check();
      await report(id, { ...result, deferred: Boolean(result.next && !flushCredentials) });
      if (result.next) {
        if (flushCredentials) {
          updater.restart(() => report(id, { ...result, deferred: true }).catch(() => {}));
        }
      }
    } catch (error) {
      console.warn("No se pudo comprobar la actualización del panel: " + error.message);
      await report(id, { version: activeVersion, unavailable: true }).catch(() => {});
    } finally {
      currentRequest = undefined;
    }
  }, 600).unref();
}

setInterval(async () => {
  if (!flushCredentials || restarting) return;
  const result = await updater.check();
  if (result.next && flushCredentials) {
    console.log(`Actualización automática preparada: revisión ${result.next}.`);
    updater.restart();
  }
}, 30 * 60_000).unref();
