import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { AiProviderError } from "./configuredAi.js";

export async function askDuckLocal(model, question, timeout) {
  const directory = process.env.GHOST_DUCK_LOCAL;
  if (!directory) throw new AiProviderError("Encendé Ghost Bot en el Panel para usar Duck.ai en el celular.");
  const id = randomUUID();
  const temporary = path.join(directory, id + ".part");
  const request = path.join(directory, id + ".request");
  const response = path.join(directory, id + ".response");
  const limit = Math.min(55000, Math.max(2000, Math.floor(timeout)));
  const deadline = Date.now() + limit;
  try {
    await fs.writeFile(temporary, JSON.stringify({
      model: model.ids[0], label: model.name, pickerLabel: model.pickerLabel, question, timeout: limit
    }), { mode: 0o600, flag: "wx" });
    await fs.rename(temporary, request);
    do {
      try {
        const data = JSON.parse(await fs.readFile(response, "utf8"));
        if (data.error) throw new AiProviderError(data.error, {
          status: data.status, rateLimited: data.status === 429
        });
        if (data.model !== model.ids[0] || typeof data.text !== "string" || !data.text.trim()) {
          throw new AiProviderError("Duck.ai local no confirmó una respuesta del modelo solicitado.");
        }
        return { text: data.text, model: data.model, images: [] };
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
      await wait(150);
    } while (Date.now() < deadline);
    throw new AiProviderError("Duck.ai tardó demasiado en responder en el celular.", { status: 504 });
  } catch (error) {
    if (error instanceof AiProviderError) throw error;
    throw new AiProviderError("Duck.ai local se detuvo o no pudo leer la consulta.");
  } finally {
    await Promise.allSettled([temporary, request, response].map(file => fs.unlink(file)));
  }
}
