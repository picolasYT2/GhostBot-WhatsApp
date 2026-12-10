import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { baseVersion, loadBotUpdate } from "./update/loader.js";

const root = path.dirname(fileURLToPath(import.meta.url));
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
  restart() {
    if (restarting) return;
    restarting = true;
    setTimeout(async () => {
      try {
        await flushCredentials?.();
        process.exit(75);
      } catch (error) {
        restarting = false;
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

setInterval(async () => {
  if (!flushCredentials || restarting) return;
  const result = await updater.check();
  if (result.next && flushCredentials) {
    console.log(`Actualización automática preparada: revisión ${result.next}.`);
    updater.restart();
  }
}, 30 * 60_000).unref();
