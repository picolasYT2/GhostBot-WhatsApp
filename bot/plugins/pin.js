import { fetchMedia, fetchPublic, publicUrl } from "../utils/publicMedia.js";
import { readHttpText } from "../utils/readHttpText.js";

const origin = "https://www.pinterest.com";
const pinHost = host => host === "pin.it" || /^(?:[a-z]+\.)?pinterest\.com$/.test(host);
const mediaHost = host => /^(?:i|v|v1)\.pinimg\.com$/.test(host);
const headers = {
  "User-Agent": "Mozilla/5.0",
  "X-Requested-With": "XMLHttpRequest",
  "X-Pinterest-AppState": "active",
  "X-Pinterest-Source-Url": "/ideas/",
  "X-Pinterest-PWS-Handler": "www/ideas.js"
};

async function pinterestResource(resource, options) {
  const url = new URL(`/resource/${resource}/get/`, origin);
  url.searchParams.set("data", JSON.stringify({ options, context: {} }));
  const { response } = await fetchPublic(url, pinHost, { headers });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error("Pinterest no pudo encontrar ese contenido.");
  }
  const data = JSON.parse(await readHttpText(response, 2 * 1024 * 1024)).resource_response?.data;
  if (!data) throw new Error("Pinterest no devolvió contenido.");
  return data;
}

async function getPin(link) {
  let url = link;
  if (url.hostname === "pin.it") {
    const resolved = await fetchPublic(url, pinHost, { headers });
    await resolved.response.body?.cancel().catch(() => {});
    url = resolved.url;
  }
  const id = /^\/pin\/(\d+)\/?$/.exec(url.pathname)?.[1];
  if (!id) throw new Error("Pasame el enlace de un pin individual.");
  return pinterestResource("PinResource", { id, field_set_key: "detailed" });
}

function pinMedia(pin) {
  const videos = Object.values(pin.videos?.video_list || {}).map(video => video.url);
  const images = [pin.images?.orig?.url, pin.images?.["736x"]?.url, pin.images?.["474x"]?.url];
  return [...videos.filter(url => /\.mp4(?:[?#]|$)/i.test(url || "")),
    ...images.filter(url => url && !/\.(?:heic|heif|avif)(?:[?#]|$)/i.test(url))]
    .filter(url => publicUrl(url, mediaHost));
}

export default {
  name: "pin",
  aliases: ["pinterest"],
  category: "download",
  description: "Busca hasta cinco pines o descarga el archivo de un enlace de Pinterest.",

  async execute({ message, args, MessageMedia, sock, commandPrefix = "." }) {
    const text = args.join(" ").trim();
    if (!text) return message.reply(`Usá ${commandPrefix}pin seguido de una búsqueda o el enlace de un pin.`);
    const link = publicUrl(args[0], pinHost);
    if (!link && /^https?:\/\//i.test(text)) return message.reply("Pasame un enlace de Pinterest.");
    try {
      const query = link?.pathname.startsWith("/search/pins") ? link.searchParams.get("q") : null;
      const single = link && !query;
      const pins = single ? [await getPin(link)] :
        (await pinterestResource("BaseSearchResource", { query: query || text, bookmarks: [""] })).results || [];
      const used = new Set();
      let sent = 0;
      for (const pin of pins.slice(0, 20)) {
        if (sent >= (single ? 1 : 5)) break;
        for (const url of pinMedia(pin)) {
          if (used.has(url)) continue;
          const media = await fetchMedia(url, mediaHost).catch(() => null);
          if (!media) continue;
          used.add(url);
          const title = [pin.grid_title, pin.title, pin.auto_alt_text].find(value => typeof value === "string" && value.trim()) || "Pinterest";
          const ext = media.mime.split("/")[1].replace("jpeg", "jpg");
          const caption = `${sent + 1}. ${title.slice(0, 160)}\nDescarga: ${media.url}`;
          if (media.mime === "image/webp" && sock?.sendMessage) {
            await sock.sendMessage(message.from, { image: media.bytes, mimetype: media.mime, caption });
          } else {
            const data = new MessageMedia(media.mime, media.bytes.toString("base64"), `pinterest-${sent + 1}.${ext}`);
            await message.reply(data, undefined, { caption });
          }
          sent++;
          break;
        }
      }
      if (!sent) return message.reply("No encontré archivos descargables en Pinterest.");
    } catch (error) {
      console.warn("[pin]", error.message);
      await message.reply("No pude obtener el contenido de Pinterest. Probá con otra búsqueda o un pin público.");
    }
  }
};
