import { sign } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { baseVersion, maxBundleBytes, runtime, updateAddress, updatePath, verifyUpdate } from "../bot/update/loader.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const bot = path.join(root, "bot");
const version = Number(process.argv[2]);
if (!Number.isSafeInteger(version) || version < baseVersion) throw new Error("Indicá una revisión mayor o igual a " + baseVersion);

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const privateKey = Buffer.concat(chunks);
const packageJson = await fs.readFile(path.join(bot, "package.json"));
const bundled = ["index.js", "config.js", "package.json"];
for (const directory of ["plugins", "utils", "assets"]) {
  for (const entry of await fs.readdir(path.join(bot, directory), { withFileTypes: true })) {
    const file = directory + "/" + entry.name;
    if (!entry.isFile() || !updatePath.test(file)) throw new Error("Ruta inesperada: " + file);
    // The Android APK supplies this provider module to the updated engine.
    if (file === "utils/ytmp4Site.js") continue;
    bundled.push(file);
  }
}
const files = [];
for (const name of bundled.sort()) {
  files.push({ name, data: (await fs.readFile(path.join(bot, name))).toString("base64") });
}
const payload = Buffer.from(JSON.stringify({ runtime, version, files }));
const contents = JSON.stringify({
  payload: payload.toString("base64"),
  signature: sign("sha256", payload, privateKey).toString("base64")
}) + "\n";
if (Buffer.byteLength(contents) > maxBundleBytes) throw new Error("Bundle demasiado grande");
verifyUpdate(contents, await fs.readFile(path.join(bot, "update", "public.pem")), packageJson, { afterVersion: 0 });
const directory = path.join(root, "updates");
await fs.mkdir(directory, { recursive: true });
await fs.writeFile(path.join(directory, new URL(updateAddress).pathname.split("/").at(-1)), contents);
console.log("Bundle firmado, revisión " + version);
