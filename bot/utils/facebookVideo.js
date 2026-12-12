import { fetchMedia, fetchPublic, publicUrl } from "./publicMedia.js";
import { readHttpText } from "./readHttpText.js";
import { gimmeclipHost, resolveGimmeclip } from "./gimmeclip.js";

const provider = "https://www.socialdownloader.space";
const providerHost = host => host === "www.socialdownloader.space" || host === "socialdownloader.space";
const facebookHost = host => host === "fb.watch" || /^(?:(?:www|m|web|video)\.)?facebook\.com$/.test(host);
const cdnHost = host => /(?:^|\.)fbcdn\.net$/.test(host);
const mediaHost = host => cdnHost(host) || providerHost(host);
const maxFacebookBytes = 30 * 1024 * 1024;

export function parseFacebookLink(input) {
  const url = publicUrl(input, facebookHost);
  if (!url || url.pathname === "/" || /^(?:\/login|\/checkpoint)/i.test(url.pathname)) return null;
  url.hash = "";
  return url;
}

async function resolveWithProvider(link) {
  const { response } = await fetchPublic(provider + "/api/download", providerHost, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ url: link.href })
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    return [];
  }
  const data = JSON.parse(await readHttpText(response, 512 * 1024));
  if (!data.success || typeof data.downloadUrl !== "string") return [];
  const url = publicUrl(data.downloadUrl, mediaHost, provider);
  if (!url) return [];
  if (!providerHost(url.hostname)) return [url];
  const direct = url.pathname === "/api/video" && publicUrl(url.searchParams.get("url"), cdnHost);
  return direct ? [direct, url] : [];
}

async function resolvePublicPage(link) {
  const { response, url } = await fetchPublic(link, facebookHost, {
    headers: { "User-Agent": "Mozilla/5.0", Accept: "text/html" }
  });
  if (!response.ok || /^(?:\/login|\/checkpoint)/i.test(url.pathname)) {
    await response.body?.cancel().catch(() => {});
    return [];
  }
  const html = await readHttpText(response, 2 * 1024 * 1024);
  const native = /"(?:browser_native_hd_url|browser_native_sd_url|playable_url_quality_hd|playable_url)"\s*:\s*("(?:\\.|[^"\\])*")/g;
  const candidates = [...html.matchAll(native)].flatMap(([, literal]) => {
    try { return [JSON.parse(literal)]; } catch { return []; }
  });
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    const property = /\s(?:property|name)\s*=\s*(['"])og:video(?::secure_url|:url)?\1/i;
    const content = /\scontent\s*=\s*(['"])([^]*?)\1/i;
    if (!property.test(tag)) continue;
    const match = content.exec(tag);
    if (match) candidates.push(match[2]);
  }
  return [...new Set(candidates)].filter(value => typeof value === "string")
    .map(value => publicUrl(value.replaceAll("&amp;", "&"), cdnHost)).filter(Boolean).slice(0, 4);
}

export async function downloadFacebookVideo(link, onVideoFound) {
  for (const resolve of [resolveWithProvider, resolvePublicPage]) {
    const urls = await resolve(link).catch(() => []);
    if (urls.length) onVideoFound();
    for (const url of urls) {
      const file = await fetchMedia(url, mediaHost).catch(() => null);
      if (file?.mime === "video/mp4" && file.bytes.toString("ascii", 4, 8) === "ftyp") return file.bytes;
    }
  }
  const exported = await resolveGimmeclip(link.href, AbortSignal.timeout(120_000)).catch(() => null);
  if (exported?.size > maxFacebookBytes) {
    throw new Error("El MP4 de Facebook supera el límite de 30 MiB de este comando.");
  }
  if (exported) {
    onVideoFound();
    const file = await fetchMedia(exported.file, gimmeclipHost, maxFacebookBytes).catch(() => null);
    if (file?.mime === "video/mp4" && file.bytes.toString("ascii", 4, 8) === "ftyp") return file.bytes;
  }
  throw new Error("Los proveedores no pudieron obtener el MP4 de este video de Facebook.");
}
