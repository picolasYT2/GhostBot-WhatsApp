import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcode } from './ffmpeg.js';

const watermark = fileURLToPath(new URL('../assets/ghost-sticker-watermark.png', import.meta.url));
const channel = 'https://whatsapp.com/channel/0029VbBvO6u2f3EGGL1Hx22u';

export const sticker30FpsProfiles = [
  [30, 64, 512],
  [30, 49, 432, 500],
  [30, 38, 336, 1100],
  [30, 32, 288, 1600]
];

export function has30Fps(image) {
  const duration = image.frames.reduce((time, frame) => time + frame.delay, 0);
  return duration > 0 && image.frames.length * 1000 / duration >= 29.8;
}

export function addStickerInfo(image, { packId, pack = 'Ghost Bot', author = 'Ghost Bot', emojis = [] }) {
  const metadata = Buffer.from(JSON.stringify({
    'sticker-pack-id': packId,
    'sticker-pack-name': pack.slice(0, 80),
    'sticker-pack-publisher': `${author.slice(0, 80)} · ${channel}`,
    'sticker-pack-publisher-website': channel,
    'sticker-pack-description': `Creado por Ghost Bot. ¡Vos también podés usarlo! Seguí el canal de Ghost Bot en WhatsApp: ${channel}`,
    emojis
  }));
  const header = Buffer.from('49492a00080000000100415707000000000016000000', 'hex');
  header.writeUInt32LE(metadata.length, 14);
  image.exif = Buffer.concat([header, metadata]);
}

export async function encodeSticker(input, folder, {
  animated, fps, quality, maxSeconds, detail = 512, compression = 4, cropToSquare = false,
  opaqueVideo = false, motionThreshold
}) {
  const output = path.join(folder, 'sticker.webp');
  const reducedDetail = detail < 512 ? `scale=${detail}:${detail}:force_original_aspect_ratio=decrease:flags=area,` : '';
  const crop = cropToSquare ? "crop='min(iw,ih)':'min(iw,ih)':exact=1," : '';
  const square = `${crop}${reducedDetail}scale=512:512:force_original_aspect_ratio=decrease:flags=bilinear,` +
    `format=${opaqueVideo ? 'yuv420p' : 'rgba'},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;
  const filters = animated
    ? ['-vf', `fps=${fps},${square}`]
    : ['-i', watermark, '-filter_complex_threads', '2',
      '-filter_complex', `[0:v]${square}[canvas];[canvas][1:v]overlay=x=W-w-12:y=H-h-12:format=rgb`];
  await transcode([
    '-i', input, ...filters,
    ...(maxSeconds ? ['-t', String(maxSeconds)] : []),
    '-an', '-c:v', animated ? 'libwebp_anim' : 'libwebp',
    '-compression_level', String(compression), '-quality', String(quality),
    ...(opaqueVideo && motionThreshold ? ['-cr_threshold', String(motionThreshold), '-cr_size', '16'] : []),
    ...(animated ? ['-loop', '0'] : ['-frames:v', '1']), output
  ]);
  return fs.readFile(output);
}
