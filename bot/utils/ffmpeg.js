import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
export const ffmpeg = process.env.GHOST_FFMPEG || 'ffmpeg';
export const ffprobe = process.env.GHOST_FFPROBE || 'ffprobe';
export async function temporaryMedia(bytes, task) {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'ghost-media-'));
  try {
    const input = path.join(folder, 'input.media');
    await fs.writeFile(input, bytes);
    return await task(input, folder);
  } finally {
    await fs.rm(folder, { recursive: true, force: true });
  }
}

export function transcode(args, { timeout = 65000 } = {}) {
  return run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
    '-filter_threads', '2', '-threads', '2', ...args],
  { timeout, maxBuffer: 1024 * 1024 });
}

export async function convert(input, folder, extension, args) {
  const output = path.join(folder, 'output.' + extension);
  await transcode(['-i', input, ...args, output]);
  return fs.readFile(output);
}

export async function animatedWebpToGif(bytes) {
  const { default: webp } = await import('node-webpmux');
  const image = new webp.Image();
  await image.load(bytes);
  if (!image.hasAnim || image.frames.length > 300 || image.width > 512 || image.height > 512) {
    throw new Error('Se requiere un sticker animado de hasta 300 fotogramas y 512 × 512.');
  }
  const mux = process.env.GHOST_WEBPMUX;
  const decode = process.env.GHOST_DWEBP;
  if (!mux || !decode) {
    const sharp = (await import('sharp')).default;
    return sharp(bytes, { animated: true }).gif().toBuffer();
  }
  const { Jimp } = await import('jimp');
  return temporaryMedia(bytes, async (input, folder) => {
    const canvas = new Jimp({ width: image.width, height: image.height, color: 0 });
    const frames = [];
    const options = { timeout: 8000, maxBuffer: 128 * 1024 };
    const source = path.join(folder, 'frame.webp');
    const layerFile = path.join(folder, 'layer.png');
    for (const [index, frame] of image.frames.entries()) {
      await run(mux, ['-get', 'frame', String(index + 1), input, '-o', source], options);
      await run(decode, [source, '-quiet', '-o', layerFile], options);
      const layer = await Jimp.read(layerFile);
      const x = frame.x * 2;
      const y = frame.y * 2;
      if (!frame.blend) clear(canvas, x, y, layer.width, layer.height);
      canvas.composite(layer, x, y);
      const name = `frame-${index}.png`;
      await canvas.write(path.join(folder, name));
      frames.push({ name, delay: Math.max(20, frame.delay) });
      if (frame.dispose) clear(canvas, x, y, layer.width, layer.height);
    }
    const concat = frames.map(({ name, delay }) => `file '${name}'\nduration ${delay / 1000}`).join('\n');
    const manifest = path.join(folder, 'images.txt');
    await fs.writeFile(manifest, concat + `\nfile '${frames.at(-1).name}'\n`);
    const output = path.join(folder, 'sticker.gif');
    await transcode(['-f', 'concat', '-safe', '1', '-i', manifest, '-loop', '0', '-fps_mode', 'vfr', output]);
    return fs.readFile(output);
  });
}

function clear(canvas, x, y, width, height) {
  for (let row = y; row < Math.min(y + height, canvas.height); row++) {
    const offset = (row * canvas.width + x) * 4;
    canvas.bitmap.data.fill(0, offset, offset + Math.min(width, canvas.width - x) * 4);
  }
}
