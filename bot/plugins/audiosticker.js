/*
 * Audio Sticker for Ghost Bot Android
 * Adapted by Picolas from the workflow and media format shared by Nimzz.
 */
import { randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs/promises';
import path from 'node:path';
import { downloadMediaMessage, normalizeMessageContent, prepareWAMessageMedia } from '@whiskeysockets/baileys';
import webp from 'node-webpmux';
import { animatedWebpToGif, ffprobe, temporaryMedia, transcode } from '../utils/ffmpeg.js';
import { addStickerInfo, encodeSticker, has30Fps, sticker30FpsProfiles } from '../utils/stickerBranding.js';
import { downloadTikTokVideo, parseTikTokLink, resolveTikTokVideo } from '../utils/tiktokVideo.js';
import { startAiLoading } from '../utils/aiLoading.js';

const probe = promisify(execFile);
const MAX_SECONDS = 120;
const MAX_WEBP_BYTES = 900 * 1024;
const SESSION_MS = 60_000;
const MAX_INPUT = 24 * 1024 * 1024;
const sessions = new Map();
const jobs = [];
const activeJobs = new Set();
const progressFrames = ['▰▱▱▱▱▱', '▱▰▱▱▱▱', '▱▱▰▱▱▱', '▱▱▱▰▱▱', '▱▱▱▱▰▱', '▱▱▱▱▱▰'];
const sampleRate = 4000;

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
    ['-v', 'error', '-show_entries', 'format=duration:stream=index,codec_type,duration,width,height:stream_disposition=default',
      '-of', 'json', input], { timeout: 10000, maxBuffer: 128 * 1024 });
  return JSON.parse(stdout);
}

function durationOf(info, type) {
  return Number(info.streams?.find(stream => stream.codec_type === type)?.duration ?? info.format?.duration)
    || Number(info.format?.duration) || 0;
}

function stickerProfiles(animated, duration, longMode) {
  if (!animated) return [[1, 94, 512], [1, 82, 512], [1, 60, 512], [1, 30, 512]];
  const fps = duration <= 65 ? 7 : 5;
  const adaptive = duration <= 10
    ? [[18, 44, 448], [16, 28, 320, 800], [12, 16, 224, 1300], [8, 12, 160, 1700]]
    : duration <= 35
      ? [[12, 22, 192, 1000], [8, 15, 160, 1500], [6, 12, 128, 1800], [4, 10, 96, 2400]]
      : [[fps, 18, 160, 1500], [fps - 2, 10, 88, 2200], [2.5, 8, 72, 2800], [1.25, 10, 96, 2400]];
  const preferred = longMode || duration > 35 ? [] : sticker30FpsProfiles.slice(duration <= 10 ? 0 : 1);
  // FPS zero keeps the first frame if even the smallest animation exceeds the budget.
  return [...preferred, ...adaptive, [0, 70, 384], [0, 40, 256]];
}

async function makeSticker(input, folder, bytes, kind, info, pack, author, longMode) {
  const image = new webp.Image();
  let animated = kind === 'video';
  let duration = durationOf(info, 'video');
  if (kind === 'webp') {
    await image.load(bytes);
    if (image.width > 512 || image.height > 512) throw new Error('El sticker debe medir como máximo 512 × 512.');
    animated = image.hasAnim;
    if (animated) {
      duration = image.frames.reduce((total, frame) => total + frame.delay, 0) / 1000;
      if ((longMode || has30Fps(image)) && image.width === 512 && image.height === 512 &&
          duration <= MAX_SECONDS && bytes.length <= MAX_WEBP_BYTES) {
        addStickerInfo(image, { packId: 'yt.picolas.ghost.audiosticker', pack, author, emojis: ['🔊'] });
        const result = await image.save(null);
        if (result.length <= MAX_WEBP_BYTES) return { bytes: result, animated };
      }
      await fs.writeFile(input, await animatedWebpToGif(bytes));
    }
  } else if (info.streams?.some(stream => stream.width > 4096 || stream.height > 4096)) {
    throw new Error('Reducí la resolución del archivo a 4096 píxeles por lado o menos.');
  }
  const maxBytes = animated ? MAX_WEBP_BYTES : 420 * 1024;
  const seconds = Math.min(MAX_SECONDS, duration || MAX_SECONDS);
  for (const [fps, quality, detail, motionThreshold] of stickerProfiles(animated, seconds, longMode)) {
    const moving = animated && fps > 0;
    let encoded;
    try {
      encoded = await encodeSticker(input, folder, {
        animated: moving, fps, quality, detail, compression: 2,
        maxSeconds: moving ? MAX_SECONDS : undefined, cropToSquare: true,
        opaqueVideo: moving && kind === 'video', motionThreshold
      });
    } catch (error) {
      if (moving && error.killed) continue;
      throw error;
    }
    if (encoded.length > maxBytes) continue;
    await image.load(encoded);
    addStickerInfo(image, { packId: 'yt.picolas.ghost.audiosticker', pack, author, emojis: ['🔊'] });
    const result = await image.save(null);
    if (result.length <= maxBytes) return { bytes: result, animated: Boolean(image.hasAnim) };
  }
  throw new Error('El sticker quedó demasiado grande. Usá un video más corto o una imagen más simple.');
}

async function makeAudio(input, folder, info) {
  const tracks = (info.streams || []).filter(stream => stream.codec_type === 'audio');
  tracks.sort((first, second) => (second.disposition?.default || 0) - (first.disposition?.default || 0));
  if (!tracks.length) return null;
  const opusFile = path.join(folder, 'audio-sticker.ogg');
  const pcmFile = path.join(folder, 'audio-sticker.pcm');
  const duration = durationOf(info, 'audio');
  for (const track of tracks) {
    const output = ['-map', `0:${track.index}`, '-t', String(MAX_SECONDS), '-ac', '1'];
    try {
      await transcode([
        '-i', input, ...output, '-ar', '48000', '-c:a', 'libopus',
        '-b:a', duration > 25 ? '32k' : '48k', opusFile,
        ...output, '-ar', String(sampleRate), '-c:a', 'pcm_s16le', '-f', 's16le', pcmFile
      ]);
      const [ogg, pcm] = await Promise.all([fs.readFile(opusFile), fs.readFile(pcmFile)]);
      const samples = pcm.length / 2;
      if (!samples || ogg.length < 150) continue;
      const waveform = Buffer.alloc(64);
      let peak = 0;
      for (let i = 0; i < samples; i++) {
        const bucket = Math.floor(i * waveform.length / samples);
        const amplitude = Math.abs(pcm.readInt16LE(i * 2));
        peak = Math.max(peak, amplitude);
        const level = Math.round(amplitude * 100 / 32768);
        if (level > waveform[bucket]) waveform[bucket] = level;
      }
      if (!peak) continue;
      const seconds = Math.min(MAX_SECONDS, Math.max(1, Math.round(samples / sampleRate)));
      return { ogg, seconds, waveform };
    } catch (error) {
      if (error.killed) throw error;
      console.warn('[audiosticker] Pista de audio:', error.message?.split('\n')[0]);
    }
  }
  return null;
}

async function downloadAudio(media, sock) {
  return temporaryMedia(await download(media, sock), async (input, folder) =>
    makeAudio(input, folder, await inspect(input)));
}

async function sendSticker(sock, jid, sticker, audio) {
  const options = { upload: sock.waUploadToServer, mediaUploadTimeoutMs: 35_000 };
  const [visual, sound] = await Promise.all([
    prepareWAMessageMedia({ sticker: sticker.bytes, isAnimated: sticker.animated }, options),
    prepareWAMessageMedia({ audio: audio.ogg, mimetype: 'audio/ogg; codecs=opus',
      seconds: audio.seconds, waveform: audio.waveform, ptt: true }, options)
  ]);
  const stickerMessage = { ...visual.stickerMessage, isAnimated: sticker.animated, audioMessage: sound.audioMessage };
  const payload = {
    audioStickerMessage: { message: { stickerMessage } },
    messageContextInfo: { messageSecret: randomBytes(32) }
  };
  // Baileys can identify the outgoing media as a sticker while protobuf serializes
  // only the audio sticker wrapper (the non-enumerable field is inherited).
  Object.setPrototypeOf(payload, { stickerMessage });
  await sock.relayMessage(jid, payload, {});
}

function keyFor(message, sock) {
  return `${sock.user?.id || ''}:${message.from}:${message.fromMe ? 'self' : message.author}`;
}

function activeSession(key) {
  const session = sessions.get(key);
  if (session && (session.processing || session.expires > Date.now())) return session;
  sessions.delete(key);
  return null;
}

function reserveSession(key) {
  if (sessions.size >= 24) sessions.delete(sessions.keys().next().value);
  const session = { sticker: null, expires: Infinity };
  sessions.set(key, session);
  return session;
}

function startSession(key, session, sticker) {
  session.sticker = sticker;
  session.expires = Date.now() + SESSION_MS;
  setTimeout(() => {
    if (sessions.get(key) === session && !session.processing) sessions.delete(key);
  }, SESSION_MS).unref();
}

function runJobs() {
  while (activeJobs.size < 2) {
    const index = jobs.findIndex(job => !activeJobs.has(job.key));
    if (index === -1) return;
    const [job] = jobs.splice(index, 1);
    activeJobs.add(job.key);
    void job.run().finally(() => {
      activeJobs.delete(job.key);
      runJobs();
    });
  }
}

function withJob(message, sock, key, task) {
  let status = 'Sticker en cola';
  const finish = startAiLoading(sock, message.from, {
    render: frame => `${progressFrames[frame % progressFrames.length]}  ${status}`
  });
  jobs.push({ key, async run() {
    let result;
    let notify = false;
    try {
      result = await task(stage => { status = stage; });
      notify = Boolean(result);
    } catch (error) {
      console.error('[audiosticker]', error.message?.split('\n')[0]);
      notify = true;
      result = error.name === 'TimeoutError' ? 'La descarga tardó demasiado. Probá de nuevo.'
        : error.killed ? 'La conversión tardó demasiado.'
        : error.code ? 'No pude procesar el archivo. Probá con otro formato.'
        : error.message || 'No pude crear el sticker.';
    }
    if (!await finish(result || '▰▰▰▰▰▰  Sticker listo') && notify) {
      await message.reply(result).catch(() => {});
    }
  } });
  runJobs();
}

function queueSessionAudio(message, sock, key, session, media) {
  if (session.processing) return;
  session.processing = true;
  withJob(message, sock, key, async stage => {
    try {
      if (sessions.get(key) !== session || !session.sticker) return 'La sesión del sticker ya no está disponible.';
      stage('Preparando el audio');
      const audio = await downloadAudio(media, sock);
      if (sessions.get(key) !== session) return 'Sesión de sticker cancelada.';
      if (!audio) return 'No pude extraer audio de ese archivo. Probá con otro.';
      stage('Enviando el sticker');
      await sendSticker(sock, message.from, session.sticker, audio);
      if (sessions.get(key) === session) sessions.delete(key);
    } finally {
      session.processing = false;
      if (sessions.get(key) === session) activeSession(key);
    }
  });
}

export default {
  name: 'audiosticker',
  aliases: ['as', 'sa', 's+a', 'stikeraudio', 'stickeraudio', 'figurinhasom', 'saudio'],
  category: 'media',
  description: 'Crea stickers con audio de hasta 2 minutos a partir de un archivo o un enlace de TikTok. Alias .as, .sa y #s+a.',

  async execute({ message, sock, args, config }) {
    const longMode = args.includes('--largo');
    const mediaArgs = args.filter(arg => arg !== '--largo');
    const tiktok = parseTikTokLink(mediaArgs[0]);
    const text = (tiktok ? mediaArgs.slice(1) : mediaArgs).join(' ').trim();
    const key = keyFor(message, sock);
    if (!tiktok && /^(cancelar|cancel|batal|stop)$/i.test(text)) {
      return message.reply(sessions.delete(key) ? 'Sesión cancelada.' : 'No hay una sesión de sticker activa.');
    }
    const own = tiktok ? { kind: 'video' } : source(message);
    const quoted = !tiktok && message.hasQuotedMsg ? source(await message.getQuotedMessage().catch(() => null)) : null;
    const visual = [own, quoted].find(media => media && media.kind !== 'audio');
    const audio = [own, quoted].find(media => media?.kind === 'audio');
    const session = activeSession(key);
    if (session && !own && quoted?.kind === 'video') {
      return queueSessionAudio(message, sock, key, session, quoted);
    }
    if (!visual) {
      if (session && audio) return queueSessionAudio(message, sock, key, session, audio);
      return message.reply(session
        ? 'Enviá un audio o un video. Usá .as cancelar para cerrar la sesión.'
        : 'Respondé con .as a una foto, un sticker o un video de hasta dos minutos, o pasale un enlace de TikTok. El bot prioriza 30 FPS en clips cortos y ajusta la calidad automáticamente. Con foto o sticker tenés 60 segundos para enviar audio.');
    }
    const pending = visual.kind !== 'video' && !audio ? reserveSession(key) : null;
    withJob(message, sock, key, async stage => {
      try {
        if (pending && sessions.get(key) !== pending) return 'Sesión de sticker cancelada.';
        return await createSticker(stage);
      } finally {
        if (pending && !pending.sticker && sessions.get(key) === pending) sessions.delete(key);
      }
    });

    async function createSticker(stage) {
      const [pack, author] = text.split('|', 2).map(value => value.trim());
      stage('Descargando el archivo');
      let bytes;
      if (tiktok) {
        const video = await resolveTikTokVideo(tiktok);
        if (video.duration > MAX_SECONDS) throw new Error('El video de TikTok debe durar hasta 2 minutos.');
        bytes = await downloadTikTokVideo(video, MAX_INPUT);
      } else {
        bytes = await download(visual, sock);
      }
      stage('Preparando el sticker');
      const { sticker, sound } = await temporaryMedia(bytes, async (input, folder) => {
        const info = visual.kind === 'webp' ? {} : await inspect(input);
        if (visual.kind === 'video' && durationOf(info, 'video') > MAX_SECONDS) {
          throw new Error('El video debe durar hasta 2 minutos.');
        }
        const sticker = await makeSticker(input, folder, bytes, visual.kind, info,
          pack || config.botName, author || config.ownerName, longMode);
        stage('Preparando el audio');
        const sound = audio ? await downloadAudio(audio, sock)
          : visual.kind === 'video' ? await makeAudio(input, folder, info) : null;
        return { sticker, sound };
      });
      if (sound) {
        stage('Enviando el sticker');
        await sendSticker(sock, message.from, sticker, sound);
        if (sessions.get(key) === session) sessions.delete(key);
        return;
      }
      if (pending && sessions.get(key) !== pending) return 'Sesión de sticker cancelada.';
      if (!pending && sessions.get(key) && sessions.get(key) !== session) {
        return 'No pude extraer audio de ese video.';
      }
      const next = pending || reserveSession(key);
      startSession(key, next, sticker);
      if (next.processing) return 'Sticker preparado. El audio está en cola.';
      return 'Sticker preparado. Mandá un audio, nota de voz o video en los próximos 60 segundos. El sonido se recorta a 2 minutos. Para salir, escribí .as cancelar.';
    }
  },

  async onMedia(message, sock) {
    if (!message?.hasMedia || message.body?.trim()) return false;
    const key = keyFor(message, sock);
    const session = activeSession(key);
    if (!session) return false;
    const media = source(message);
    if (!media || !['audio', 'video'].includes(media.kind)) return false;
    queueSessionAudio(message, sock, key, session, media);
    return true;
  }
};
