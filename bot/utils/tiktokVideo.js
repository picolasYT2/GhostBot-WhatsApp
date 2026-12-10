import { readHttpText } from './readHttpText.js';
import { setTimeout as delay } from 'node:timers/promises';

const provider = new URL('https://www.tikwm.com/api/');
const headers = { 'User-Agent': 'Mozilla/5.0' };
const tiktokHosts = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']);
const mediaHosts = ['tikwm.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com', 'muscdn.com'];
const videoPath = /^\/@[\w.-]+\/video\/\d+\/?$/;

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

async function searchTikWM(query, signal) {
  const request = new URL('feed/search/', provider);
  request.search = new URLSearchParams({ keywords: query, count: '8', cursor: '0' });
  const result = JSON.parse(await searchResponse(request, signal, 'application/json', 512 * 1024));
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

async function searchBrave(query, signal) {
  const request = new URL('https://search.brave.com/search');
  request.search = new URLSearchParams({ q: `site:tiktok.com ${query}`, source: 'web' });
  const html = await searchResponse(request, signal, 'text/html', 1024 * 1024);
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

export async function searchTikTokVideos(query) {
  let emptyResult = false;
  for (const search of [searchTikWM, searchBrave]) {
    try {
      const matches = await search(query, AbortSignal.timeout(14_000));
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
  let data;
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch(request, {
      headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000)
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new Error('El proveedor de TikTok no respondió. Probá de nuevo en un rato.');
    }
    const result = JSON.parse(await readHttpText(response, 512 * 1024));
    data = result.data;
    if (!/api limit/i.test(result.msg || '')) break;
    if (attempt === 1) throw new Error('El proveedor de TikTok limitó las descargas. Probá en un rato.');
    await delay(1200);
  }
  const video = parseVideo(data);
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
