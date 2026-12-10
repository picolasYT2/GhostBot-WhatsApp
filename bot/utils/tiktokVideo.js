import { readHttpText } from './readHttpText.js';
import { setTimeout as delay } from 'node:timers/promises';

const provider = new URL('https://www.tikwm.com/api/');
const headers = { 'User-Agent': 'Mozilla/5.0' };
const tiktokHosts = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']);
const mediaHosts = ['tikwm.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com', 'muscdn.com'];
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
    const id = item?.video_id;
    if (!/^[\w.-]+$/.test(author || '') || !/^\d+$/.test(id || '') || matches.has(id)) continue;
    const link = new URL(`https://www.tiktok.com/@${author}/video/${id}`);
    const video = parseVideo(item);
    matches.set(id, { link, video: video.urls.length ? video : null });
    if (matches.size === 3) break;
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
    if (matches.size === 3) break;
  }
  return [...matches.values()];
}

async function searchVideos(query) {
  let emptyResult = false;
  for (const search of [searchTikWM, searchBrave]) {
    try {
      const matches = await search(query);
      if (matches.length) return matches;
      emptyResult = true;
    } catch (error) {
      console.warn('Búsqueda de TikTok:', error.message);
    }
  }
  throw new Error(emptyResult
    ? 'No encontré videos de TikTok con esa búsqueda. Probá con otras palabras.'
    : 'Los buscadores de TikTok no están disponibles por ahora. Podés mandar un enlace directo.');
}

export function searchTikTokVideos(query) {
  const key = query.toLowerCase();
  if (!pendingSearches.has(key)) {
    pendingSearches.set(key, searchVideos(query).finally(() => pendingSearches.delete(key)));
  }
  return pendingSearches.get(key);
}

function mediaUrl(input, base) {
  const url = new URL(input, base);
  if (!secureUrl(url) || !mediaHosts.some(host => url.hostname === host || url.hostname.endsWith('.'+host))) {
    throw new Error('TikTok devolvió una dirección de descarga desconocida.');
  }
  return url;
}

function parseVideo(data) {
  const candidates = [data?.play, data?.wmplay, data?.hdplay];
  const urls = [...new Set(candidates.filter(Boolean))].flatMap(candidate => {
    try { return [mediaUrl(candidate, provider)]; }
    catch { return []; }
  });
  return { urls, title: data?.title || '', duration: Number(data?.duration) || 0 };
}

export async function resolveTikTokVideo(link) {
  const request = new URL(provider);
  request.searchParams.set('url', link.href);
  const result = await requestTikWM(request).catch(() => {
    throw new Error('El proveedor de TikTok no pudo preparar la descarga. Probá de nuevo en un rato.');
  });
  const video = parseVideo(result.data);
  if (!video.urls.length) throw new Error('No pude obtener un video de ese enlace. Probá con un video público de TikTok.');
  return video;
}

async function downloadFrom(url, limit, signal) {
  const tooLarge = () => new Error(`El video de TikTok supera los ${limit / (1024 * 1024)} MB.`);
  for (let count = 0; count <= 3; count++) {
    const response = await fetch(url, { headers, redirect: 'manual', signal });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) break;
      url = mediaUrl(location, url);
      continue;
    }
    if (response.status !== 200 || !response.body) {
      await response.body?.cancel().catch(() => {});
      throw new Error('No se pudo descargar ese video de TikTok.');
    }
    if (Number(response.headers.get('content-length')) > limit) {
      await response.body.cancel().catch(() => {});
      throw tooLarge();
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > limit) throw tooLarge();
      chunks.push(chunk);
    }
    const bytes = Buffer.concat(chunks, size);
    if (bytes.toString('ascii', 4, 8) !== 'ftyp') {
      throw new Error('TikTok no devolvió un video MP4 válido.');
    }
    return bytes;
  }
  throw new Error('TikTok devolvió demasiadas redirecciones.');
}

export async function downloadTikTokVideo(video, limit) {
  const signal = AbortSignal.timeout(40_000);
  let lastError;
  for (const url of video.urls) {
    try {
      return await downloadFrom(url, limit, signal);
    } catch (error) {
      signal.throwIfAborted();
      lastError = error;
    }
  }
  throw lastError;
}
