import { Blob } from "node:buffer";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { convert, ffprobe, temporaryMedia } from "./ffmpeg.js";
import { readHttpText } from "./readHttpText.js";

const api = "https://hf-audio-whisper-large-v3.hf.space/gradio_api";
const run = promisify(execFile);
export const maxAudioDuration = 180;
export const maxAudioBytes = 8 * 1024 * 1024;

async function jsonRequest(endpoint, body, signal) {
  const multipart = body instanceof FormData;
  const response = await fetch(api + endpoint, {
    method: "POST", body: multipart ? body : JSON.stringify(body), signal, redirect: "error",
    headers: multipart ? undefined : { "Content-Type": "application/json" }
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("El servicio Whisper no está disponible.");
  }
  return JSON.parse(await readHttpText(response, 32_000));
}

export async function transcribeAudio(bytes) {
  const mp3 = await temporaryMedia(bytes, async (input, folder) => {
    const info = await run(ffprobe, ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", input],
      { timeout: 8_000, maxBuffer: 8192 });
    const duration = Number(info.stdout.trim());
    if (!Number.isFinite(duration) || duration <= 0) throw new Error("No pude leer la duración del audio.");
    if (duration > maxAudioDuration) throw new Error("El audio puede durar hasta 3 minutos.");
    return convert(input, folder, "mp3", ["-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k"]);
  });

  const signal = AbortSignal.timeout(110_000);
  const form = new FormData();
  form.append("files", new Blob([mp3], { type: "audio/mpeg" }), "nota.mp3");
  const [remotePath] = await jsonRequest("/upload", form, signal);
  if (typeof remotePath !== "string" || !remotePath.startsWith("/tmp/gradio/")) throw new Error("Whisper no recibió el audio.");
  const { event_id: id } = await jsonRequest("/call/transcribe_1", {
    data: [{ path: remotePath, meta: { _type: "gradio.FileData" } }, "transcribe"]
  }, signal);
  if (!/^[0-9a-f]{32}$/i.test(id || "")) throw new Error("Whisper no inició la transcripción.");

  const response = await fetch(api + "/call/transcribe_1/" + id, { signal, redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("El servicio Whisper no completó la transcripción.");
  }
  const stream = await readHttpText(response, 160_000);
  const completed = /(?:^|\n)event: complete\r?\ndata: (.+)/.exec(stream);
  if (!completed) throw new Error("Whisper no completó la transcripción.");
  const [text] = JSON.parse(completed[1]);
  return typeof text === "string" ? text.trim() : "";
}
