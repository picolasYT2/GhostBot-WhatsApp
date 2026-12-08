import fs from "node:fs";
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
  const write = () => {
    try {
      fs.writeFileSync(file + ".tmp", JSON.stringify({
        ...counters,
        ramBytes: process.memoryUsage.rss()
      }), { mode: 0o600 });
      fs.renameSync(file + ".tmp", file);
    } catch (error) {
      console.warn("Estadísticas del panel:", error.message);
    }
  };
  write();
  setInterval(write, 1400).unref();
}
