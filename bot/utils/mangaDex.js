import { createAgentZip } from "./agentZip.js";
import { readHttpText } from "./readHttpText.js";

const api = "https://api.mangadex.org";
const site = "https://mangadex.org";
const headers = { "User-Agent": "GhostBot/1.0 (https://github.com/picolasYT2/GhostBot-WhatsApp)" };
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const imageExtensions = new Map([
  ["image/jpeg", "jpg"], ["image/png", "png"], ["image/webp", "webp"], ["image/gif", "gif"]
]);
const maxBytes = 24 * 1024 * 1024;

export class MangaDexError extends Error {}

export function mangaDexId(input, kind) {
  if (uuid.test(input)) return input.toLowerCase();
  const url = URL.canParse(input) && new URL(input);
  if (!url || url.origin !== site || url.username || url.password) return null;
  const [, type, id] = url.pathname.split("/");
  return type === kind && uuid.test(id) ? id.toLowerCase() : null;
}

export function mangaTitle(attributes = {}) {
  const titles = [attributes.title || {}, ...(attributes.altTitles || [])];
  return titles.find(title => title["es-la"])?.["es-la"]
    || titles.find(title => title.es)?.es || attributes.title?.en
    || Object.values(attributes.title || {})[0] || "Manga";
}

async function mangaDexApi(path, params = []) {
  const url = new URL(path, api);
  url.search = new URLSearchParams(params);
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 429) throw new MangaDexError("MangaDex está recibiendo muchos pedidos. Probá en un rato.");
    if (response.status === 404) throw new MangaDexError("MangaDex no encontró ese título o capítulo.");
    throw new Error(`MangaDex HTTP ${response.status}`);
  }
  return JSON.parse(await readHttpText(response, 2 * 1024 * 1024));
}

export async function searchManga(query) {
  const result = await mangaDexApi("/manga", [
    ["title", query], ["limit", "5"], ["contentRating[]", "safe"]
  ]);
  return result.data;
}

export async function listMangaChapters(id, languages, offset, limit) {
  return mangaDexApi(`/manga/${id}/feed`, [
    ["offset", String(offset)], ["limit", String(limit)],
    ...languages.map(language => ["translatedLanguage[]", language]),
    ["includeExternalUrl", "0"], ["contentRating[]", "safe"], ["order[chapter]", "asc"]
  ]);
}

function cdnBase(value) {
  const url = new URL(value);
  const host = url.hostname;
  if (url.protocol !== "https:" || url.port || url.username || url.password || url.search || url.hash
    || (host !== "uploads.mangadex.org" && !host.endsWith(".mangadex.network"))) {
    throw new Error("Servidor de páginas desconocido");
  }
  return url.href.replace(/\/$/, "");
}

async function readPage(url, remaining, signal) {
  const response = await fetch(url, {
    headers, redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)])
  });
  const extension = imageExtensions.get(response.headers.get("content-type")?.split(";")[0]);
  if (!response.ok || !extension || !response.body) {
    await response.body?.cancel();
    throw new Error(`Página de MangaDex no disponible (HTTP ${response.status})`);
  }
  const tooLarge = () => new MangaDexError("El capítulo supera el límite de 24 MB. Podés leerlo en MangaDex.");
  if (Number(response.headers.get("content-length")) > remaining) {
    await response.body.cancel();
    throw tooLarge();
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > remaining) throw tooLarge();
    chunks.push(chunk);
  }
  if (!size) throw new Error("Página vacía");
  return { content: Buffer.concat(chunks, size), extension };
}

export async function downloadMangaChapter(id, onStart) {
  const source = `${site}/chapter/${id}`;
  const { data } = await mangaDexApi(`/chapter/${id}`, [
    ["includes[]", "manga"], ["includes[]", "scanlation_group"]
  ]);
  const { attributes, relationships } = data;
  const manga = relationships.find(item => item.type === "manga")?.attributes;
  if (manga?.contentRating !== "safe") throw new MangaDexError("Ese capítulo no está disponible para descargar con Ghost Bot.");
  if (attributes.externalUrl || attributes.pages === 0) {
    throw new MangaDexError(`Este capítulo se lee desde su página en MangaDex.\n${source}`);
  }
  const title = mangaTitle(manga);
  const chapter = attributes.chapter == null ? "Especial" : `Capítulo ${attributes.chapter}`;
  const groups = relationships.filter(item => item.type === "scanlation_group").map(item =>
    item.attributes?.name || `${site}/group/${item.id}`);
  const credit = [
    `${title} · ${chapter}`, `Idioma: ${attributes.translatedLanguage}`,
    ...(groups.length ? [`Traducción: ${groups.join(", ")}`] : []), `Fuente: MangaDex · ${source}`
  ].join("\n");

  const atHome = await mangaDexApi(`/at-home/server/${id}`, [["forcePort443", "true"]]);
  const { hash, dataSaver, data: originals } = atHome.chapter;
  const compressed = Boolean(dataSaver?.length) && dataSaver.length === originals?.length;
  const pages = compressed ? dataSaver : originals;
  if (!pages?.length || !/^(?:[a-f0-9]{32}|[a-f0-9]{64})$/i.test(hash)) throw new Error("Capítulo sin páginas");
  if (pages.length > 150) throw new MangaDexError(`El capítulo tiene más de 150 páginas. Podés leerlo en MangaDex.\n${source}`);
  const base = cdnBase(atHome.baseUrl);
  const path = compressed ? "data-saver" : "data";
  await onStart(`📥 Descargando ${title} · ${chapter} (${pages.length} páginas)\nFuente: MangaDex`);

  const signal = AbortSignal.timeout(110_000);
  const files = [];
  let remaining = maxBytes;
  for (const [index, name] of pages.entries()) {
    if (!/^[\w.-]+\.(?:jpe?g|png|webp|gif)$/i.test(name)) throw new Error("Nombre de página inválido");
    const { content, extension } = await readPage(`${base}/${path}/${hash}/${name}`, remaining, signal);
    remaining -= content.length;
    files.push({ name: `${String(index + 1).padStart(3, "0")}.${extension}`, content });
  }
  files.push({ name: "creditos.txt", content: credit });
  const zip = createAgentZip(files);
  if (zip.length > maxBytes) throw new MangaDexError(`El ZIP supera el límite de 24 MB.\n${source}`);
  return { title, chapter, credit, zip };
}
