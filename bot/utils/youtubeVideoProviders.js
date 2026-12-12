import { execFile } from "node:child_process";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { ffprobe, transcode } from "./ffmpeg.js";
import { getVideoId, MAX_VIDEO_SIZE } from "./fare.js";
import { fetchPublic, publicUrl } from "./publicMedia.js";
import { readHttpText } from "./readHttpText.js";

const primary = "https://ytdownloader.tech";
const vidssave = "https://api.vidssave.com/api/contentsite_api/media/parse";
const gimmeclip = "https://gimmeclip.com";
const primaryHost = host => host === "ytdownloader.tech" || host === "www.ytdownloader.tech";
const vidssaveHost = host => host === "vidssave.com" || host.endsWith(".vidssave.com");
const backupMediaHost = host => vidssaveHost(host) || host.endsWith(".googlevideo.com");
const gimmeclipHost = host => host === "gimmeclip.com" || host.endsWith(".gimmeclip.com");
const probe = promisify(execFile);
const bytesPerMiB = 1024 * 1024;
const maxDocumentBytes = 2_000_000_000;

class YoutubeVideoSizeError extends Error {
  constructor(bytes, limit) {
    const size = bytes ? ` (aprox. ${Math.round(bytes / bytesPerMiB)} MiB)` : "";
    const maximum = limit === maxDocumentBytes ? "2 GB para documentos" : `${limit / bytesPerMiB} MiB para videos`;
    super(`El archivo${size} supera el límite de ${maximum}. Probá con un video más corto.`);
  }
}

async function requestJson(url, options) {
  const response = await fetch(url, { ...options, cache: "no-store", redirect: "error" });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`HTTP ${response.status}`);
  }
  return JSON.parse(await readHttpText(response, 512 * 1024));
}

async function resolvePrimary(source, signal, limit) {
  const headers = { "Content-Type": "application/json" };
  const post = body => ({ method: "POST", headers, body: JSON.stringify(body), signal });
  const info = await requestJson(primary + "/api/resolve", post({ url: source }));
  if (info.videoId !== getVideoId(source)) throw new Error("YTDownloader resolvió otro video.");
  const formats = Array.isArray(info.video) ? info.video.filter(item => item?.formatId) : [];
  const options = formats.filter(item => !Number.isFinite(item.sizeBytes) || item.sizeBytes <= limit);
  const ordered = options.sort((a, b) => Math.abs(Number(a.height) - 360) - Math.abs(Number(b.height) - 360));
  const format = ordered[0];
  if (!format) {
    if (formats.length) throw new YoutubeVideoSizeError(Math.min(...formats.map(item => item.sizeBytes)), limit);
    throw new Error("YTDownloader no ofreció ningún formato MP4 para este video.");
  }
  const prepare = primary + "/api/prepare";
  let result = await requestJson(prepare, post({ videoId: info.videoId, formatId: format.formatId, media: "video" }));
  const job = result.job;
  while (!result.saveUrl && job && !["ready", "failed", "error", "expired", "cancelled"].includes(result.status)) {
    await delay(1400, undefined, { signal });
    result = await requestJson(`${prepare}?job=${encodeURIComponent(job)}`, { signal });
  }
  const file = typeof result.saveUrl === "string" && publicUrl(result.saveUrl, primaryHost, primary);
  if (!file || file.pathname !== "/api/file") throw new Error("YTDownloader no preparó el archivo.");
  return { file, title: info.title, allowedHost: primaryHost };
}

async function resolveBackup(source, signal) {
  const auth = process.env.GHOST_VIDSSAVE_AUTH?.trim();
  const body = new URLSearchParams({ domain: "api-ak.vidssave.com", origin: "cache", link: source });
  if (auth) body.set("auth", auth);
  const info = await requestJson(vidssave, {
    method: "POST", body, signal,
    headers: { Origin: "https://vidssave.com", Referer: "https://vidssave.com/" }
  });
  if (info.status_code === "auth_failed") throw new Error("VidsSave requiere autorización.");
  const resources = info.data?.resources;
  const videos = Array.isArray(resources) ? resources.filter(item =>
    /^mp4$/i.test(item?.format || item?.ext || "") &&
    !/^(?:audio|video.only|mute)$/i.test(item.type || "") &&
    item.has_audio !== false && item.hasAudio !== false) : [];
  videos.sort((a, b) => Math.abs(parseInt(a.quality, 10) - 360) - Math.abs(parseInt(b.quality, 10) - 360));
  const file = videos.map(item => publicUrl(item.download_url, backupMediaHost)).find(Boolean);
  if (!file) throw new Error("VidsSave no ofreció un MP4.");
  return { file, title: info.data.title, allowedHost: backupMediaHost };
}

async function resolveGimmeclip(source, signal, limit) {
  const endpoint = gimmeclip + "/api/v0/exports";
  const { id } = await requestJson(endpoint, {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: source, quality: "360", format: "mp4" })
  });
  if (typeof id !== "string" || !/^[a-f0-9]{33}$/i.test(id)) {
    throw new Error("GimmeClip no devolvió una exportación válida.");
  }
  const job = `${endpoint}/${id}`;
  while (true) {
    const result = await requestJson(job, { signal });
    if (result.state === "done") {
      if (result.type !== "video/mp4") throw new Error("GimmeClip no exportó un MP4.");
      if (Number(result.size) > limit) throw new YoutubeVideoSizeError(Number(result.size), limit);
      const title = typeof result.name === "string" ? result.name.replace(/\.mp4$/i, "") : "YouTube";
      return { file: new URL(job + "/file"), title, allowedHost: gimmeclipHost };
    }
    if (result.state === "error" || result.state === "cancelled") throw new Error("GimmeClip no pudo completar la exportación.");
    await delay(3_000, undefined, { signal });
  }
}

async function downloadVideo(media, output, signal, limit) {
  const { response } = await fetchPublic(media.file, media.allowedHost, { signal });
  const mime = response.headers.get("content-type") || "";
  const announcedSize = Number(response.headers.get("content-length"));
  if (response.status !== 200 || !response.body || !/^(?:video\/mp4|application\/octet-stream)(?:;|$)/i.test(mime) ||
      announcedSize > limit) {
    await response.body?.cancel().catch(() => {});
    if (announcedSize > limit) throw new YoutubeVideoSizeError(announcedSize, limit);
    throw new Error("El proveedor no entregó un MP4.");
  }
  let size = 0;
  const counter = new Transform({
    transform(chunk, _, done) {
      size += chunk.length;
      if (size > limit) return done(new YoutubeVideoSizeError(undefined, limit));
      done(null, chunk);
    }
  });
  await pipeline(Readable.fromWeb(response.body), counter, createWriteStream(output), { signal });
  const { stdout } = await probe(ffprobe, ["-v", "error", "-protocol_whitelist", "file",
    "-show_entries", "stream=codec_type,codec_name,pix_fmt:format=format_name", "-of", "json", output],
  { timeout: 8_000, maxBuffer: 32_768 });
  const info = JSON.parse(stdout);
  const video = info.streams?.find(stream => stream.codec_type === "video");
  const audio = info.streams?.find(stream => stream.codec_type === "audio");
  if (!info.format?.format_name?.split(",").includes("mp4") || !video || !audio) {
    throw new Error("El archivo no tiene video y audio en MP4.");
  }
  if (size > MAX_VIDEO_SIZE) return { file: output, asDocument: true };
  const copyVideo = video.codec_name === "h264" && video.pix_fmt === "yuv420p";
  const copyAudio = audio.codec_name === "aac";
  if (copyVideo && copyAudio) return { file: output };
  const compatible = path.join(path.dirname(output), "compatible.mp4");
  await transcode(["-protocol_whitelist", "file", "-i", output, "-map", "0:v:0", "-map", "0:a:0",
    ...(copyVideo ? ["-c:v", "copy"] : ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-crf", "26"]),
    "-c:a", copyAudio ? "copy" : "aac", "-movflags", "+faststart", compatible], { timeout: 120_000 });
  const convertedSize = (await stat(compatible)).size;
  if (convertedSize > MAX_VIDEO_SIZE) {
    if (limit === maxDocumentBytes) return { file: output, asDocument: true };
    throw new YoutubeVideoSizeError(convertedSize, limit);
  }
  return { file: compatible };
}

export async function withYoutubeVideo(source, useFile, { allowDocument = false } = {}) {
  const id = getVideoId(source);
  if (!id) throw new Error("No encontré un enlace válido de YouTube.");
  const video = `https://www.youtube.com/watch?v=${id}`;
  const limit = allowDocument ? maxDocumentBytes : MAX_VIDEO_SIZE;
  const directory = await mkdtemp(path.join(os.tmpdir(), "ghost-yt-video-"));
  try {
    const file = path.join(directory, "video.mp4");
    let prepared;
    let sizeError;
    for (const [provider, timeout] of [
      [resolvePrimary, 55_000], [resolveBackup, 55_000], [resolveGimmeclip, 1_200_000]
    ]) {
      try {
        const media = await provider(video, AbortSignal.timeout(timeout), limit);
        const playable = await downloadVideo(media, file, AbortSignal.timeout(allowDocument ? 1_200_000 : 100_000), limit);
        prepared = { ...playable, title: typeof media.title === "string" ? media.title : "YouTube" };
        break;
      } catch (error) {
        if (error instanceof YoutubeVideoSizeError) sizeError ||= error;
        console.warn("[youtube video]", error.message);
      }
    }
    if (!prepared) {
      throw sizeError || new Error("No pude descargar este video de YouTube. Los proveedores no entregaron un MP4 utilizable.");
    }
    return await useFile(prepared);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
