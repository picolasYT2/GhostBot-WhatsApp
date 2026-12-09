import { rename, writeFile } from "node:fs/promises";
import path from "node:path";

const work = process.env.GHOST_ANDROID_STATE;
const counters = { messages: 0, commands: 0 };

export function trackMessage() {
  if (work) counters.messages++;
}

export function trackCommand() {
  if (work) counters.commands++;
}

export function startAndroidStats() {
  if (!work) return;
  const file = path.join(work, "stats.json");
  let writing = false;
  const write = async () => {
    if (writing) return;
    writing = true;
    try {
      await writeFile(file + ".tmp", JSON.stringify({
        ...counters,
        ramBytes: process.memoryUsage.rss()
      }), { mode: 0o600 });
      await rename(file + ".tmp", file);
    } catch (error) {
      console.warn("Estadísticas del panel:", error.message);
    } finally {
      writing = false;
    }
  };
  void write();
  setInterval(write, 1400).unref();
}
