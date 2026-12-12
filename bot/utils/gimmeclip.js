import { setTimeout as delay } from "node:timers/promises";
import { readHttpText } from "./readHttpText.js";

const exportsUrl = "https://gimmeclip.com/api/v0/exports";
export const gimmeclipHost = host => host === "gimmeclip.com" || host.endsWith(".gimmeclip.com");

async function request(url, options) {
  const response = await fetch(url, { ...options, cache: "no-store", redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`GimmeClip respondió con HTTP ${response.status}.`);
  }
  return JSON.parse(await readHttpText(response, 512 * 1024));
}

export async function resolveGimmeclip(source, signal) {
  const { id } = await request(exportsUrl, {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: source, quality: "360", format: "mp4" })
  });
  if (typeof id !== "string" || !/^[a-f0-9]{33}$/i.test(id)) {
    throw new Error("GimmeClip no devolvió una exportación válida.");
  }
  const job = `${exportsUrl}/${id}`;
  while (true) {
    const result = await request(job, { signal });
    if (result.state === "done") {
      if (result.type !== "video/mp4") throw new Error("GimmeClip no exportó un MP4.");
      const title = typeof result.name === "string" ? result.name.replace(/\.mp4$/i, "") : undefined;
      return { file: new URL(job + "/file"), title, size: Number(result.size) };
    }
    if (result.state === "error" || result.state === "cancelled") throw new Error("GimmeClip no pudo completar la exportación.");
    await delay(3_000, undefined, { signal });
  }
}
