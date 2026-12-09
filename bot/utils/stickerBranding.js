import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcode } from './ffmpeg.js';

const watermark = fileURLToPath(new URL('../assets/ghost-sticker-watermark.png', import.meta.url));
export const stickerCredit = 'Creado por Ghost Bot. ¡Vos también podés usarlo!\nSigue el canal de 𝐺ℎ𝑜𝑠𝑡 𝐵𝑂𝑇 en WhatsApp: https://whatsapp.com/channel/0029VbBvO6u2f3EGGL1Hx22u';

export async function encodeBrandedSticker(input, folder, {
  animated, fps, quality, maxSeconds, detail = 512, compression = 4
}) {
  const output = path.join(folder, 'branded.webp');
  const reducedDetail = detail < 512 ? `scale=${detail}:${detail}:force_original_aspect_ratio=decrease,` : '';
  const square = `${reducedDetail}scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=black@0,setsar=1`;
  const filters = animated ? `fps=${fps},${square}` : square;
  await transcode([
    '-i', input, '-i', watermark, '-filter_complex_threads', '2',
    ...(maxSeconds ? ['-t', String(maxSeconds)] : []),
    '-filter_complex', `[0:v]${filters}[canvas];[canvas][1:v]overlay=x=W-w-12:y=H-h-12:format=rgb`,
    '-an', '-c:v', animated ? 'libwebp_anim' : 'libwebp',
    '-compression_level', String(compression), '-q:v', String(quality),
    ...(animated ? ['-loop', '0'] : ['-frames:v', '1']), output
  ]);
  return fs.readFile(output);
}
