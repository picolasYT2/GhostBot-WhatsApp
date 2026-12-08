import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { loadBotUpdate } from "./update/loader.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const update = await loadBotUpdate(root);
if (update) {
  try {
    await import(pathToFileURL(path.join(update.directory, "index.js")).href);
    console.log(`Ghost Bot actualizó su motor a la revisión ${update.version}.`);
  } catch {
    console.warn("El motor actualizado no pudo cargar. Iniciando la versión del APK.");
    await import("./index.js");
  }
} else {
  await import("./index.js");
}
