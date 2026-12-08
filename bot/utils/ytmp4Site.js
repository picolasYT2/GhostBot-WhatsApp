import { createDecipheriv } from "node:crypto";
import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { ffprobe, transcode } from "./ffmpeg.js";
import { readHttpText } from "./readHttpText.js";
import { MAX_AUDIO_SIZE, MAX_VIDEO_SIZE } from "./fare.js";

const provider = "https://media.savetube.vip/api/random-cdn";
// Public response format used by the ytmp4.co.za web client.
const responseKey = Buffer.from("C5D58EF67A7584E4A29F6C35BBC4EB12", "hex");
const probe = promisify(execFile);
const requestHeaders = {
  Accept: "application/json",
  "User-Agent": "GhostBot/0.7.5",
  Origin: "https://ytmp4.co.za",
  Referer: "https://ytmp4.co.za/es"
};

function trustedHost(host, direct) {
  return /^(?:cdn[\d-]+|media)\.savetube\.(?:vip|me)$/i.test(host) ||
    (direct && (host === "googlevideo.com" || host.endsWith(".googlevideo.com")));
}

function mediaUrl(input, direct) {
  const url = new URL(input);
  if (url.protocol !== "https:" || url.port || url.username || url.password || !trustedHost(url.hostname, direct)) {
    throw new Error("El proveedor devolvió una dirección de descarga desconocida.");
  }
  return url;
}

async function jsonRequest(url, body) {
  const response = await fetch(url, {
    redirect: "error", signal: AbortSignal.timeout(25_000),
    method: body ? "POST" : "GET",
    headers: body ? { ...requestHeaders, "Content-Type": "application/json" } : requestHeaders,
    body: body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw new Error(`YtMP4 respondió con HTTP ${response.status}. Probá más tarde.`);
  }
  const data = JSON.parse(await readHttpText(response, 512 * 1024));
  if (data.status === false) throw new Error("YtMP4 no pudo convertir ese video.");
  return data;
}

function decodeInfo(data) {
  if (data && typeof data === "object") return data;
  if (typeof data !== "string") throw new Error("YtMP4 no devolvió información del video.");
  try {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length < 32 || bytes.length % 16) throw new Error("Invalid block size");
    const cipher = createDecipheriv("aes-128-cbc", responseKey, bytes.subarray(0, 16));
    return JSON.parse(Buffer.concat([cipher.update(bytes.subarray(16)), cipher.final()]).toString("utf8"));
  } catch {
    throw new Error("YtMP4 cambió el formato de su respuesta.");
  }
}

async function downloadMedia(input, destination, limit, direct = false) {
  const signal = AbortSignal.timeout(100_000);
  let url = mediaUrl(input, direct);
  for (let i = 0; i <= 3; i++) {
    const response = await fetch(url, { signal, redirect: "manual", headers: { "User-Agent": requestHeaders["User-Agent"] } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      await response.body?.cancel();
      const target = response.headers.get("location");
      if (!target) break;
      url = mediaUrl(new URL(target, url), direct);
      continue;
    }
    if (!response.ok || response.status === 206 || !response.body ||
        /(?:text\/|application\/(?:json|xml))/i.test(response.headers.get("content-type") || "")) {
      await response.body?.cancel();
      throw new Error(`YtMP4 no entregó un archivo multimedia (HTTP ${response.status}).`);
    }
    if (Number(response.headers.get("content-length")) > limit) {
      await response.body.cancel();
      throw new Error("El archivo supera el límite de tamaño para enviarlo por WhatsApp.");
    }
    let size = 0;
    await pipeline(Readable.fromWeb(response.body), new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length;
        if (size > limit) return done(new Error("El archivo supera el límite de tamaño para enviarlo por WhatsApp."));
        done(null, chunk);
      }
    }), createWriteStream(destination), { signal });
    if (!size) throw new Error("YtMP4 devolvió un archivo vacío.");
    return;
  }
  throw new Error("YtMP4 devolvió demasiadas redirecciones.");
}

async function getStreams(input) {
  try {
    const { stdout } = await probe(ffprobe, ["-v", "error", "-protocol_whitelist", "file", "-of", "json",
      "-show_entries", "stream=codec_name,codec_type,pix_fmt:format=format_name", input],
    { timeout: 12_000, maxBuffer: 32 * 1024 });
    return JSON.parse(stdout);
  } catch {
    throw new Error("El archivo recibido no es audio o video compatible.");
  }
}

async function playableMedia(file, format, folder) {
  const { streams = [], format: container = {} } = await getStreams(file);
  const audio = streams.find(stream => stream.codec_type === "audio");
  if (!audio) throw new Error("El archivo recibido no tiene pista de audio.");
  const common = ["-protocol_whitelist", "file", "-i", file];
  if (format === "mp3") {
    if (audio.codec_name === "mp3" && container.format_name === "mp3") return file;
    const output = path.join(folder, "compatible.mp3");
    await transcode([...common, "-map", "0:a:0", "-vn", "-c:a", "libmp3lame", "-b:a", "128k", output], { timeout: 120_000 });
    return output;
  }

  const video = streams.find(stream => stream.codec_type === "video");
  if (!video) throw new Error("El archivo recibido no tiene pista de video.");
  const copyVideo = video.codec_name === "h264" && video.pix_fmt === "yuv420p";
  const copyAudio = audio.codec_name === "aac";
  if (copyVideo && copyAudio && /(?:^|,)mp4(?:,|$)/.test(container.format_name || "")) return file;
  const output = path.join(folder, "compatible.mp4");
  const args = copyVideo ? ["-c:v", "copy"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast",
    "-crf", "25", "-maxrate", "520k", "-bufsize", "1040k", "-threads", "2"];
  await transcode([...common, "-map", "0:v:0", "-map", "0:a:0", ...args,
    "-c:a", copyAudio ? "copy" : "aac", "-movflags", "+faststart", output], { timeout: 150_000 });
  return output;
}

export async function withYoutubeDownload(source, format, useFile) {
  const limit = format === "mp3" ? MAX_AUDIO_SIZE : MAX_VIDEO_SIZE;
  const folder = await mkdtemp(path.join(os.tmpdir(), "ghost-youtube-"));
  const file = path.join(folder, `download.${format}`);
  try {
    const { cdn } = await jsonRequest(provider);
    const server = mediaUrl(`https://${cdn}`, false).origin;
    const info = decodeInfo((await jsonRequest(`${server}/v2/info`, { url: source })).data);
    if (!info?.key || typeof info.key !== "string") throw new Error("YtMP4 no encontró ese video.");
    const quality = format === "mp3" ? "128" : "360";
    try {
      const request = { downloadType: format === "mp3" ? "audio" : "video", quality, key: info.key };
      const result = await jsonRequest(`${server}/download`, request);
      await downloadMedia(result.data?.downloadUrl, file, limit);
    } catch (error) {
      const direct = format === "mp4" && Array.isArray(info.video_formats)
        ? info.video_formats.find(entry => Number(entry.height) === 360 && entry.url)?.url : null;
      if (!direct || /límite de tamaño/.test(error.message)) throw error;
      await downloadMedia(direct, file, limit, true);
    }
    const playable = await playableMedia(file, format, folder);
    if ((await stat(playable)).size > limit) throw new Error("El archivo supera el límite de tamaño para enviarlo por WhatsApp.");
    return await useFile({ file: playable, title: typeof info.title === "string" ? info.title : "YouTube" });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
