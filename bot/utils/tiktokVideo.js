import { writeFile } from 'node:fs/promises';
import { gimmeclipHost } from './gimmeclip.js';
import { fetchPublic, publicUrl } from './publicMedia.js';
import { readHttpText } from './readHttpText.js';
import { setTimeout as delay } from 'node:timers/promises';

const provider = new URL('https://www.tikwm.com/api/');
const headers = { 'User-Agent': 'Mozilla/5.0' };
const tiktokHosts = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']);
const mediaHosts = ['tikwm.com', 'tiktok.com', 'tiktokcdn.com', 'tiktokcdn-us.com',
  'tiktokcdn-eu.com', 'tiktokv.com', 'tiktokv.us', 'tiktokv.eu', 'muscdn.com', 'byteoversea.com'];
const mediaHost = hostname => mediaHosts.some(host => hostname === host || hostname.endsWith('.' + host));
const videoPath = /^\/@[\w.-]+\/video\/\d+\/?$/;
const providerInterval = 1100;
let providerQueue = Promise.resolve();
let nextProviderRequest = 0;
const pendingSearches = new Map();

function secureUrl(url) {
  return url.protocol === 'https:' && !url.port && !url.username && !url.password;
}

export function parseTikTokLink(input) {
  try {
    const url = new URL(input);
    if (secureUrl(url) && tiktokHosts.has(url.hostname)) return url;
  } catch {}
  return null;
}

async function searchResponse(request, signal, accept, limit) {
  const response = await fetch(request, { headers: { ...headers, Accept: accept }, redirect: 'error', signal });
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`Buscador HTTP ${response.status}`);
  }
  return readHttpText(response, limit);
}

function retryAfter(value) {
  if (!value) return providerInterval;
  const seconds = Number(value);
  const milliseconds = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now();
  return Number.isFinite(milliseconds) ? Math.max(providerInterval, milliseconds) : providerInterval;
}

async function requestTikWM(request) {
  // Search and URL resolution share the provider's request interval.
  const task = providerQueue.then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = nextProviderRequest - Date.now();
      if (wait > 10_000) break;
      if (wait > 0) await delay(wait);
      nextProviderRequest = Date.now() + providerInterval;
      const response = await fetch(request, {
        headers: { ...headers, Accept: 'application/json' }, cache: 'no-store',
        redirect: 'error', signal: AbortSignal.timeout(15_000)
      });
      if (response.status === 429) {
        nextProviderRequest = Date.now() + retryAfter(response.headers.get('retry-after'));
        await response.body?.cancel().catch(() => {});
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        throw new Error(`TikWM respondió con HTTP ${response.status}.`);
      }
      const result = JSON.parse(await readHttpText(response, 512 * 1024));
      if (!/api limit|too many requests/i.test(result.msg || '')) return result;
      nextProviderRequest = Date.now() + providerInterval * (attempt + 1);
    }
    throw new Error('TikWM está recibiendo demasiadas solicitudes.');
  });
  providerQueue = task.catch(() => {});
  return task;
}

async function searchTikWM(query) {
  const request = new URL('feed/search/', provider);
  request.search = new URLSearchParams({ keywords: query, count: '8', cursor: '0' });
  const result = await requestTikWM(request);
  if (result.code !== 0 || !Array.isArray(result.data?.videos)) {
    throw new Error('TikWM no devolvió una lista de videos');
  }
  const matches = new Map();
  for (const item of result.data.videos) {
    const author = item?.author?.unique_id;
    const id = String(item?.video_id || item?.id || '');
    if (!/^[\w.-]+$/.test(author || '') || !/^\d+$/.test(id || '') || matches.has(id)) continue;
    const link = new URL(`https://www.tiktok.com/@${author}/video/${id}`);
    const video = parseVideo(item);
    matches.set(id, { link, video: video.urls.length ? video : null });
    if (matches.size === 5) break;
  }
  return [...matches.values()];
}

async function searchBrave(query) {
  const request = new URL('https://search.brave.com/search');
  request.search = new URLSearchParams({ q: `site:tiktok.com ${query}`, source: 'web' });
  const html = await searchResponse(request, AbortSignal.timeout(14_000), 'text/html', 1024 * 1024);
  const matches = new Map();
  for (const [, href] of html.matchAll(/<a\b[^>]*\bhref=["'](https:\/\/[^"'<>]+)["']/gi)) {
    const candidate = parseTikTokLink(href.replaceAll('&amp;', '&'));
    if (!candidate || !videoPath.test(candidate.pathname)) continue;
    const pathname = candidate.pathname.replace(/\/$/, '');
    const id = pathname.split('/').at(-1);
    matches.set(id, { link: new URL(`https://www.tiktok.com${pathname}`), video: null });
    if (matches.size === 5) break;
  }
  return [...matches.values()];
}

export async function* searchTikTokVideos(query) {
  const seen = new Set();
  let searched = false;
  for (const search of [searchTikWM, searchBrave]) {
    const key = search.name + ':' + query.toLowerCase();
    if (!pendingSearches.has(key)) {
      pendingSearches.set(key, search(query).finally(() => pendingSearches.delete(key)));
    }
    let matches;
    try {
      matches = await pendingSearches.get(key);
      searched = true;
    } catch (error) {
      console.warn('[tiktok search]', search.name, error.message);
      continue;
    }
    for (const match of matches) {
      const id = match.link.pathname.split('/').at(-1);
      if (seen.has(id)) continue;
      seen.add(id);
      yield match;
    }
  }
  if (!seen.size) {
    throw new Error(searched
      ? 'No encontré videos públicos de TikTok para esa búsqueda.'
      : 'La búsqueda de TikTok no está disponible en este momento.');
  }
}

function videoUrls(candidates, base) {
  return [...new Set(candidates.filter(value => typeof value === 'string' && value.trim()))]
    .map(candidate => publicUrl(candidate, mediaHost, base)).filter(Boolean);
}

function parseVideo(data) {
  const urls = videoUrls([data?.play, data?.wmplay, data?.hdplay], provider);
  return { urls, title: data?.title || '', duration: Number(data?.duration) || 0 };
}

export async function resolveTikTokVideo(link) {
  const request = new URL(provider);
  request.searchParams.set('url', link.href);
  const result = await requestTikWM(request);
  const video = parseVideo(result.data);
  if (!video.urls.length) throw new Error('TikWM no devolvió un MP4 para ese video.');
  return video;
}

export async function resolveTikTokWebVideo(link) {
  const { response, url } = await fetchPublic(link, host => tiktokHosts.has(host), {
    headers: { ...headers, Accept: 'text/html' }, signal: AbortSignal.timeout(12_000)
  });
  if (response.status !== 200 || !videoPath.test(url.pathname)) {
    await response.body?.cancel().catch(() => {});
    throw new Error('TikTok no devolvió una página de video.');
  }
  const html = await readHttpText(response, 4 * 1024 * 1024);
  const hydration = html.match(/<script\b[^>]*\bid=["']__UNIVERSAL_DATA_FOR_REHYDRATION__["'][^>]*>([\s\S]*?)<\/script>/i);
  const data = hydration && JSON.parse(hydration[1]);
  const detail = data?.__DEFAULT_SCOPE__?.['webapp.video-detail'];
  const item = detail?.itemInfo?.itemStruct;
  const id = url.pathname.split('/').filter(Boolean).at(-1);
  if (!item?.video || String(item.id) !== id) throw new Error('TikTok no devolvió datos del video solicitado.');

  const video = item.video;
  const encodes = Array.isArray(video.bitrateInfo) ? video.bitrateInfo
    .filter(format => !/265|hevc|bytevc/i.test(format?.CodecType || format?.GearName || ''))
    .sort((a, b) => Number(a.Bitrate) - Number(b.Bitrate)) : [];
  const variants = encodes.slice(0, 3).flatMap(format => format.PlayAddr?.UrlList || []);
  const urls = videoUrls([video.downloadAddr, video.playAddr, ...variants], url).slice(0, 8);
  if (!urls.length) throw new Error('TikTok no publicó una dirección de descarga.');
  return { urls, title: item.desc || '', duration: Number(video.duration) || 0 };
}

export class TikTokSizeError extends Error {
  constructor(limit) {
    super(`El video supera el límite de ${limit === 2_000_000_000 ? '2 GB' : limit / (1024 * 1024) + ' MiB'}.`);
  }
}

async function* mp4Chunks(body, limit, announcedSize) {
  let size = 0;
  let header = Buffer.alloc(0);
  for await (const chunk of body) {
    size += chunk.byteLength;
    if (size > limit) throw new TikTokSizeError(limit);
    if (header.length < 8) {
      const needed = 8 - header.length;
      header = Buffer.concat([header, chunk.subarray(0, needed)]);
      if (header.length < 8) continue;
      if (header.toString('ascii', 4) !== 'ftyp') throw new Error('La descarga no devolvió un MP4.');
      yield header;
      yield chunk.subarray(needed);
    } else {
      yield chunk;
    }
  }
  if (size < 16 || (announcedSize > 0 && size !== announcedSize)) {
    throw new Error('El MP4 recibido está incompleto.');
  }
}

async function downloadFrom(url, limit, signal, file) {
  const allowedHost = gimmeclipHost(url.hostname) ? gimmeclipHost : mediaHost;
  const { response } = await fetchPublic(url, allowedHost, {
    headers: { ...headers, Referer: 'https://www.tiktok.com/', 'Accept-Encoding': 'identity' }, signal
  });
  if (response.status !== 200 || !response.body) {
    await response.body?.cancel().catch(() => {});
    throw new Error(`El servidor de video respondió con HTTP ${response.status}.`);
  }
  const announcedSize = response.headers.get('content-encoding') ? 0 : Number(response.headers.get('content-length'));
  if (announcedSize > limit) {
    await response.body.cancel().catch(() => {});
    throw new TikTokSizeError(limit);
  }
  const chunks = mp4Chunks(response.body, limit, announcedSize);
  if (file) return writeFile(file, chunks, { signal });
  const bytes = [];
  for await (const chunk of chunks) bytes.push(chunk);
  return Buffer.concat(bytes);
}

export async function downloadTikTokVideo(video, limit, { file, attempted = new Set() } = {}) {
  const budget = AbortSignal.timeout(file ? 120_000 : 40_000);
  let lastError;
  let sizeError;
  for (const url of video.urls) {
    if (budget.aborted) break;
    if (attempted.has(url.href)) continue;
    attempted.add(url.href);
    try {
      const timeout = file && limit > 30 * 1024 * 1024 ? 90_000 : 25_000;
      const signal = AbortSignal.any([budget, AbortSignal.timeout(timeout)]);
      return await downloadFrom(url, limit, signal, file);
    } catch (error) {
      lastError = error;
      if (error instanceof TikTokSizeError) sizeError ??= error;
    }
  }
  throw sizeError || lastError || new Error('No quedaron direcciones de descarga para ese video.');
}
