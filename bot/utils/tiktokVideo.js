import { readHttpText } from './readHttpText.js';

const provider = new URL('https://www.tikwm.com/api/');
const headers = { 'User-Agent': 'Mozilla/5.0' };
const tiktokHosts = new Set(['tiktok.com', 'www.tiktok.com', 'm.tiktok.com', 'vm.tiktok.com', 'vt.tiktok.com']);
const mediaHosts = ['tikwm.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'tiktokv.com', 'muscdn.com'];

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

function mediaUrl(input, base) {
  const url = new URL(input, base);
  if (!secureUrl(url) || !mediaHosts.some(host => url.hostname === host || url.hostname.endsWith('.'+host))) {
    throw new Error('TikTok devolvió una dirección de descarga desconocida.');
  }
  return url;
}

export async function resolveTikTokVideo(link) {
  const request = new URL(provider);
  request.searchParams.set('url', link.href);
  const response = await fetch(request, {
    headers, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error('El proveedor de TikTok no respondió. Probá de nuevo en un rato.');
  }
  const { data } = JSON.parse(await readHttpText(response, 512 * 1024));
  const candidates = [data?.play, data?.wmplay, data?.hdplay];
  const urls = [...new Set(candidates.filter(Boolean))].flatMap(candidate => {
    try { return [mediaUrl(candidate, provider)]; }
    catch { return []; }
  });
  if (!urls.length) throw new Error('No pude obtener un video de ese enlace. Probá con un video público de TikTok.');
  return { urls, title: data.title || '', duration: Number(data.duration) || 0 };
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
