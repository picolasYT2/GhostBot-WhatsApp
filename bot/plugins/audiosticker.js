/*
 * Audio Sticker for Ghost Bot Android
 * Adapted by Picolas from the workflow and media format shared by Nimzz.
 */
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import { downloadMediaMessage, normalizeMessageContent, prepareWAMessageMedia } from '@whiskeysockets/baileys';
import webp from 'node-webpmux';
import { animatedWebpToGif, convert, ffprobe, temporaryMedia } from '../utils/ffmpeg.js';
import { encodeBrandedSticker, stickerCredit } from '../utils/stickerBranding.js';

const probe = promisify(execFile);
const MAX_SECONDS = 120;
const MAX_WEBP_BYTES = 900 * 1024;
const SESSION_MS = 60_000;
const MAX_INPUT = 24 * 1024 * 1024;
const sessions = new Map();
const jobs = new Set();

function source(message) {
  if (!message?.hasMedia || message._data.isViewOnce) return null;
  const mime = message._data.mimetype || '';
  const type = message.type;
  const kind = type === 'stickerMessage' || mime === 'image/webp' ? 'webp'
    : type === 'videoMessage' || mime.startsWith('video/') ? 'video'
    : type === 'imageMessage' || mime.startsWith('image/') ? 'image'
    : type === 'audioMessage' || mime.startsWith('audio/') ? 'audio' : '';
  if (!kind) return null;
  const content = normalizeMessageContent(message.raw.message) || {};
  return { kind, raw: message.raw, size: Number(content[type]?.fileLength || 0) };
}

async function download(media, sock) {
  if (media.size > MAX_INPUT) throw new Error('El archivo supera los 24 MB.');
  const stream = await downloadMediaMessage(media.raw, 'stream', {}, {
    logger: console, reuploadRequest: sock.updateMediaMessage
  });
  const blocks = [];
  let size = 0;
  for await (const block of stream) {
    size += block.length;
    if (size > MAX_INPUT) {
      stream.destroy?.();
      throw new Error('El archivo supera los 24 MB.');
    }
    blocks.push(block);
  }
  if (!size) throw new Error('El archivo está vacío.');
  return Buffer.concat(blocks);
}

async function inspect(input) {
  const { stdout } = await probe(ffprobe,
    ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,duration,width,height',
      '-of', 'json', input], { timeout: 10000, maxBuffer: 128 * 1024 });
  return JSON.parse(stdout);
}

function addExif(image, pack, author) {
  const text = Buffer.from(JSON.stringify({
    'sticker-pack-id': 'yt.picolas.ghost.audiosticker',
    'sticker-pack-name': pack.slice(0, 80),
    'sticker-pack-publisher': author.slice(0, 80),
    emojis: ['🔊']
  }));
  const header = Buffer.from('49492a00080000000100415707000000000016000000', 'hex');
  header.writeUInt32LE(text.length, 14);
  image.exif = Buffer.concat([header, text]);
}

function durationOf(info, type) {
  return Number(info.streams?.find(stream => stream.codec_type === type)?.duration ?? info.format?.duration)
    || Number(info.format?.duration) || 0;
}

function stickerProfiles(animated, duration) {
  if (!animated) return [[1, 82, 512], [1, 55, 512], [1, 30, 512]];
  const fps = Math.min(10, Math.floor(1800 / duration) / 10);
  return [
    [fps, duration <= 25 ? 45 : 34, duration <= 25 ? 512 : 384],
    [Math.max(0.75, Math.floor(fps * 7) / 10), 24, 320],
    [Math.max(0.5, Math.floor(fps * 4) / 10), 14, 240]
  ];
}

async function makeSticker(input, folder, bytes, kind, info, pack, author) {
  const image = new webp.Image();
  let animated = kind === 'video';
  let duration = durationOf(info, 'video');
  if (kind === 'webp') {
    await image.load(bytes);
    if (image.width > 512 || image.height > 512) throw new Error('El sticker debe medir como máximo 512 × 512.');
    animated = image.hasAnim;
    if (animated) {
      duration = image.frames.reduce((total, frame) => total + frame.delay, 0) / 1000;
      await fs.writeFile(input, await animatedWebpToGif(bytes));
    }
  } else if (info.streams?.some(stream => stream.width > 4096 || stream.height > 4096)) {
    throw new Error('Reducí la resolución del archivo a 4096 píxeles por lado o menos.');
  }
  const maxBytes = animated ? MAX_WEBP_BYTES : 420 * 1024;
  const seconds = Math.min(MAX_SECONDS, duration || MAX_SECONDS);
  for (const [fps, quality, detail] of stickerProfiles(animated, seconds)) {
    const encoded = await encodeBrandedSticker(input, folder, {
      animated, fps, quality, detail, compression: 2, maxSeconds: MAX_SECONDS
    });
    if (encoded.length > maxBytes) continue;
    await image.load(encoded);
    addExif(image, pack, author);
    const result = await image.save(null);
    if (result.length <= maxBytes) return { bytes: result, animated: image.hasAnim };
  }
  throw new Error('El sticker quedó demasiado grande. Usá un video más corto o una imagen más simple.');
}

async function makeAudio(input, folder, info) {
  if (!info.streams?.some(stream => stream.codec_type === 'audio')) return null;
  const duration = durationOf(info, 'audio');
  const ogg = await convert(input, folder, 'ogg', [
    '-vn', '-map', '0:a:0', '-t', String(MAX_SECONDS), '-ac', '1', '-ar', '48000',
    '-c:a', 'libopus', '-b:a', duration > 25 ? '32k' : '48k'
  ]);
  const seconds = Math.min(MAX_SECONDS, Math.max(1, Math.round(duration || MAX_SECONDS)));
  return { ogg, seconds };
}

async function downloadAudio(media, sock) {
  return temporaryMedia(await download(media, sock), async (input, folder) =>
    makeAudio(input, folder, await inspect(input)));
}

async function sendSticker(sock, message, sticker, audio) {
  const options = { upload: sock.waUploadToServer };
  const [visual, sound] = await Promise.all([
    prepareWAMessageMedia({ sticker: sticker.bytes, isAnimated: sticker.animated }, options),
    prepareWAMessageMedia({ audio: audio.ogg, mimetype: 'audio/ogg; codecs=opus',
      seconds: audio.seconds, ptt: true }, options)
  ]);
  const stickerMessage = { ...visual.stickerMessage, isAnimated: sticker.animated, audioMessage: sound.audioMessage };
  const payload = {
    audioStickerMessage: { message: { stickerMessage } },
    messageContextInfo: { messageSecret: randomBytes(32) }
  };
  // Baileys can identify the outgoing media as a sticker while protobuf serializes
  // only the audio sticker wrapper (the non-enumerable field is inherited).
  Object.setPrototypeOf(payload, { stickerMessage });
  await sock.relayMessage(message.from, payload, {});
  await message.reply(stickerCredit).catch(error => console.warn('[audiosticker] Crédito:', error.message));
}

function keyFor(message, sock) {
  return `${sock.user?.id || ''}:${message.from}:${message.fromMe ? 'self' : message.author}`;
}

function activeSession(key) {
  const session = sessions.get(key);
  if (session && session.expires > Date.now()) return session;
  sessions.delete(key);
  return null;
}

function startSession(key, sticker) {
  if (sessions.size >= 24) sessions.delete(sessions.keys().next().value);
  const session = { sticker, expires: Date.now() + SESSION_MS };
  sessions.set(key, session);
  setTimeout(() => {
    if (sessions.get(key) === session) sessions.delete(key);
  }, SESSION_MS).unref();
}

async function withJob(message, key, task) {
  if (jobs.has(key)) return message.reply('Ya estoy procesando tu sticker.');
  if (jobs.size >= 2) return message.reply('Estoy procesando otros stickers. Probá de nuevo en unos segundos.');
  jobs.add(key);
  try {
    await task();
  } catch (error) {
    console.error('[audiosticker]', error.message?.split('\n')[0]);
    await message.reply(error.killed ? 'La conversión tardó demasiado.'
      : error.code ? 'No pude procesar el archivo. Probá con otro formato.'
        : error.message || 'No pude crear el sticker.');
  } finally {
    jobs.delete(key);
  }
}

async function completeSession(message, sock, key, session, media) {
  const audio = await downloadAudio(media, sock);
  if (!audio) return message.reply('Ese archivo no tiene audio. Enviá otro dentro de los 60 segundos.');
  if (sessions.get(key) !== session) return;
  await sendSticker(sock, message, session.sticker, audio);
  if (sessions.get(key) === session) sessions.delete(key);
}

export default {
  name: 'audiosticker',
  aliases: ['as', 'sa', 's+a', 'stikeraudio', 'stickeraudio', 'figurinhasom', 'saudio'],
  category: 'media',
  description: 'Crea stickers con audio de hasta 2 minutos. Alias .as, .sa y #s+a.',

  async execute({ message, sock, args, config }) {
    const text = args.join(' ').trim();
    const key = keyFor(message, sock);
    if (/^(cancelar|cancel|batal|stop)$/i.test(text)) {
      return message.reply(sessions.delete(key) ? 'Sesión cancelada.' : 'No hay una sesión de sticker activa.');
    }
    const own = source(message);
    const quoted = message.hasQuotedMsg ? source(await message.getQuotedMessage().catch(() => null)) : null;
    const visual = [own, quoted].find(media => media && media.kind !== 'audio');
    const audio = [own, quoted].find(media => media?.kind === 'audio');
    const session = activeSession(key);
    if (session && !own && quoted?.kind === 'video') {
      return withJob(message, key, () => completeSession(message, sock, key, session, quoted));
    }
    if (!visual) {
      if (session && audio) return withJob(message, key, () => completeSession(message, sock, key, session, audio));
      return message.reply(session
        ? 'Enviá un audio o un video. Usá .as cancelar para cerrar la sesión.'
        : 'Respondé con #s+a, .as o .sa a una foto, un sticker o un video de hasta 2 minutos. Con foto o sticker tenés 60 segundos para enviar un audio. Con video se usa su sonido. Personalizá con .as Paquete|Autor.');
    }
    return withJob(message, key, async () => {
      const [pack, author] = text.split('|', 2).map(value => value.trim());
      const bytes = await download(visual, sock);
      const { sticker, sound } = await temporaryMedia(bytes, async (input, folder) => {
        const info = visual.kind === 'webp' ? {} : await inspect(input);
        if (visual.kind === 'video' && durationOf(info, 'video') > MAX_SECONDS) {
          throw new Error('El video debe durar hasta 2 minutos.');
        }
        const sticker = await makeSticker(input, folder, bytes, visual.kind, info,
          pack || config.botName, author || config.ownerName);
        const sound = audio ? await downloadAudio(audio, sock)
          : visual.kind === 'video' ? await makeAudio(input, folder, info) : null;
        return { sticker, sound };
      });
      if (sound) {
        await sendSticker(sock, message, sticker, sound);
        sessions.delete(key);
        return;
      }
      startSession(key, sticker);
      await message.reply('Sticker preparado. Mandá un audio, nota de voz o video en los próximos 60 segundos. El sonido se recorta a 2 minutos. Para salir, escribí .as cancelar.');
    });
  },

  async onMedia(message, sock) {
    if (!message?.hasMedia || message.body?.trim()) return false;
    const key = keyFor(message, sock);
    const session = activeSession(key);
    if (!session) return false;
    const media = source(message);
    if (!media || !['audio', 'video'].includes(media.kind)) return false;
    await withJob(message, key, () => completeSession(message, sock, key, session, media));
    return true;
  }
};
