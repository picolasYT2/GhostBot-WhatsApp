import fs from "fs";
import os from "os";
import path from "path";
import { spawn, spawnSync, execFile } from "child_process";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { promisify } from "node:util";
import { getVideoId, MAX_VIDEO_SIZE, MAX_AUDIO_SIZE } from "./fare.js";

const runFile = promisify(execFile);

function findBinary(candidates) {
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (candidate.includes(path.sep) && fs.existsSync(candidate)) return candidate;
    if (!candidate.includes(path.sep)) {
      const probe = spawnSync(process.platform === "win32" ? "where" : "which", [candidate], {
        windowsHide: true,
        encoding: "utf8"
      });

      if (probe.status === 0) {
        const first = probe.stdout.split(/\r?\n/).find(Boolean);
        if (first) return first.trim();
      }
    }
  }

  return null;
}

export function getYtDlpBinary() {
  return findBinary([
    process.env.YT_DLP_PATH,
    path.resolve("./bin/yt-dlp.exe"),
    path.resolve("./bin/yt-dlp"),
    path.join(
      process.env.LOCALAPPDATA || "",
      "Microsoft",
      "WinGet",
      "Links",
      "yt-dlp.exe"
    ),
    path.join(
      process.env.LOCALAPPDATA || "",
      "Microsoft",
      "WinGet",
      "Packages",
      "yt-dlp.yt-dlp_Microsoft.Winget.Source_8wekyb3d8bbwe",
      "yt-dlp.exe"
    ),
    "yt-dlp"
  ]);
}

export function hasYtDlp() {
  return Boolean(getYtDlpBinary());
}

function runCommand(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, {
      windowsHide: true
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout, stderr });
        return;
      }

      reject(new Error(stderr.trim() || `yt-dlp finalizo con codigo ${code}`));
    });
  });
}

export async function getYtDlpInfo(url) {
  const binary = getYtDlpBinary();
  if (!binary) throw new Error("yt-dlp no esta instalado.");

  const { stdout } = await runCommand(binary, [
    "--dump-single-json",
    "--no-playlist",
    url
  ]);

  return JSON.parse(stdout);
}

export async function downloadWithYtDlp(url, mode = "video") {
  const binary = getYtDlpBinary();
  if (!binary) throw new Error("yt-dlp no esta instalado.");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ghost-ytdlp-"));
  const outputTemplate = path.join(tmpDir, "%(title).80s.%(ext)s");
  const args =
    mode === "audio"
      ? [
          "-f",
          "bestaudio",
          "-x",
          "--audio-format",
          "mp3",
          "--audio-quality",
          "0",
          "--no-playlist",
          "-o",
          outputTemplate,
          url
        ]
      : [
          "-f",
          "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
          "--merge-output-format",
          "mp4",
          "--no-playlist",
          "-o",
          outputTemplate,
          url
        ];

  try {
    await runCommand(binary, args);

    const files = fs.readdirSync(tmpDir);
    const file = files[0];

    if (!file) {
      throw new Error("yt-dlp no genero ningun archivo.");
    }

    const fullPath = path.join(tmpDir, file);
    const buffer = fs.readFileSync(fullPath);
    const title = path.parse(fullPath).name;
    const ext = path.extname(fullPath).slice(1).toLowerCase();

    return {
      buffer,
      title,
      ext
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Keep hosted downloads on disk and stream them to WhatsApp from the caller.
export async function withYtDlpFile(source, format, useFile, { limit, title = "YouTube" } = {}) {
  const id = getVideoId(source);
  const binary = id && getYtDlpBinary();
  if (!binary) throw new Error("No se pudo iniciar yt-dlp.");
  const audio = format === "mp3";
  const max = limit ?? (audio ? MAX_AUDIO_SIZE : MAX_VIDEO_SIZE);
  const folder = await mkdtemp(path.join(os.tmpdir(), "ghost-yt-dlp-"));
  const output = path.join(folder, "media.%(ext)s");
  try {
    await runFile(binary, [
      "--ignore-config", "--no-playlist", "--no-progress", "--no-mtime",
      "--socket-timeout", "15", "--retries", "1", "--fragment-retries", "1",
      "--max-filesize", String(max), "--js-runtimes", "node",
      ...(audio ? ["-f", "bestaudio/b", "-x", "--audio-format", "mp3"]
        : ["-f", "bv[vcodec^=avc1][ext=mp4]+ba[ext=m4a]/b[vcodec^=avc1][ext=mp4]",
          "--merge-output-format", "mp4"]),
      "-o", output, "--", `https://www.youtube.com/watch?v=${id}`
    ], { timeout: 180_000, maxBuffer: 128 * 1024 });
    const file = path.join(folder, `media.${format}`);
    const { size } = await stat(file);
    if (size === 0 || size > max) throw new Error("El archivo está vacío o supera el límite de tamaño.");
    return await useFile({ file, title, asDocument: !audio && size > MAX_VIDEO_SIZE });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
