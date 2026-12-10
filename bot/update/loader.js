import { createHash, verify } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { readHttpText } from "../utils/readHttpText.js";

export const updateAddress = "https://raw.githubusercontent.com/picolasYT2/GhostBot-WhatsApp/main/updates/latest-android-100.json";
export const baseVersion = 56;
export const runtime = "ghost-android-100";
export const maxBundleBytes = 4 * 1024 * 1024;
export const updatePath = /^(?:index\.js|config\.js|package\.json|(?:plugins|utils)\/[a-zA-Z0-9_.-]+\.js|assets\/[a-zA-Z0-9_-][a-zA-Z0-9_.-]*)$/;

function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifyUpdate(serialized, publicKey, packageJson, { afterVersion = baseVersion } = {}) {
  if (Buffer.byteLength(serialized) > maxBundleBytes) throw new Error("Bundle demasiado grande");
  const { payload, signature } = JSON.parse(serialized);
  if (typeof payload !== "string" || typeof signature !== "string") throw new Error("Formato inválido");
  const bytes = Buffer.from(payload, "base64");
  if (!verify("sha256", bytes, publicKey, Buffer.from(signature, "base64"))) throw new Error("Firma inválida");

  const update = JSON.parse(bytes);
  if (update.runtime !== runtime || !Number.isSafeInteger(update.version) || update.version <= afterVersion ||
      !Array.isArray(update.files) || update.files.length < 3 || update.files.length > 600) {
    throw new Error("Revisión incompatible");
  }
  const files = new Map();
  for (const { name, data } of update.files) {
    if (typeof name !== "string" || !updatePath.test(name) || files.has(name) || typeof data !== "string") {
      throw new Error("Archivo de actualización inválido");
    }
    files.set(name, Buffer.from(data, "base64"));
  }
  if (!files.has("index.js") || !files.has("config.js") || !files.get("package.json")?.equals(packageJson)) {
    throw new Error("La revisión cambia los requisitos del APK");
  }
  return { ...update, files, hash: digest(bytes) };
}

async function materialize(root, update) {
  const directory = path.join(root, `${update.version}-${update.hash}`);
  if (!(await fs.stat(directory).catch(() => null))?.isDirectory()) {
    const staging = await fs.mkdtemp(path.join(root, "staging-"));
    try {
      for (const [name, bytes] of update.files) {
        const target = path.join(staging, name);
        await fs.mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
        await fs.writeFile(target, bytes, { mode: 0o600 });
      }
      await fs.rename(staging, directory);
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }
  return { directory, version: update.version };
}

export async function loadBotUpdate(botRoot, request = fetch, { keepDirectory, onError } = {}) {
  const folder = path.join(botRoot, ".updates");
  try {
    await fs.mkdir(folder, { recursive: true, mode: 0o700 });
    const cache = path.join(folder, "latest.json");
    const [key, packageJson] = await Promise.all([
      fs.readFile(path.join(botRoot, "update", "public.pem")),
      fs.readFile(path.join(botRoot, "package.json"))
    ]);
    const cached = await fs.readFile(cache, "utf8").then(contents => verifyUpdate(contents, key, packageJson)).catch(() => null);
    let selected = cached;
    let installed;
    try {
      const response = await request(updateAddress, {
        redirect: "error", signal: AbortSignal.timeout(15_000),
        headers: { Accept: "application/json" }
      });
      if (response.ok) {
        const contents = await readHttpText(response, maxBundleBytes);
        const latest = verifyUpdate(contents, key, packageJson, { afterVersion: 0 });
        if (latest.version > (cached?.version || baseVersion)) {
          installed = await materialize(folder, latest);
          const staging = await fs.mkdtemp(path.join(folder, "download-"));
          try {
            const filename = path.join(staging, "latest.json");
            await fs.writeFile(filename, contents, { mode: 0o600 });
            await fs.rename(filename, cache);
          } finally {
            await fs.rm(staging, { recursive: true, force: true });
          }
          selected = latest;
        }
      } else {
        await response.body?.cancel().catch(() => {});
        onError?.();
      }
    } catch {
      if (onError) onError();
      else console.log("Actualizaciones de Ghost Bot: se usará el motor disponible en el teléfono.");
    }

    if (!selected) return null;
    const result = installed && selected !== cached ? installed : await materialize(folder, selected);
    for (const name of await fs.readdir(folder)) {
      if (/^\d+-[a-f0-9]{64}$/.test(name) && name !== path.basename(result.directory) &&
          path.join(folder, name) !== keepDirectory) {
        await fs.rm(path.join(folder, name), { recursive: true, force: true }).catch(() => {});
      }
    }
    return result;
  } catch {
    if (onError) onError();
    else console.warn("No se pudieron cargar las actualizaciones de Ghost Bot.");
    return null;
  }
}
