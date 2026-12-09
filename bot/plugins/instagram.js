import { fetchMedia, fetchPublic, publicUrl } from "../utils/publicMedia.js";
import { readHttpText } from "../utils/readHttpText.js";

const provider = "https://www.socialdownloader.space";
const providerHost = host => host === "www.socialdownloader.space" || host === "socialdownloader.space";
const instagramHost = host => /^(?:www\.|m\.)?instagram\.com$/.test(host);
const cdnHost = host => /(?:^|\.)(?:cdninstagram\.com|fbcdn\.net)$/.test(host);
const mediaHost = host => providerHost(host) || cdnHost(host);

function instagramPost(input) {
  const url = publicUrl(input, instagramHost);
  const match = /\/(p|reels?|tv)\/([A-Za-z0-9_-]{5,64})\/?$/.exec(url?.pathname || "");
  return match ? `https://www.instagram.com/${match[1] === "reels" ? "reel" : match[1]}/${match[2]}/` : null;
}

async function instagramMedia(link) {
  const { response } = await fetchPublic(provider + "/api/download", providerHost, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify({ url: link })
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new Error(response.status === 422
      ? "No pude acceder a ese contenido. Probá con una publicación o un reel público."
      : "El descargador de Instagram no respondió. Probá de nuevo en un rato.");
  }
  const result = JSON.parse(await readHttpText(response, 512 * 1024));
  if (!result.success) return [];
  const images = Array.isArray(result.metadata?.images) ? result.metadata.images.map(item => item?.url) : [];
  return [...new Set([result.downloadUrl, ...images].filter(value => typeof value === "string"))]
    .map(value => publicUrl(value, mediaHost, provider)).filter(url => {
      if (!url) return false;
      if (!providerHost(url.hostname)) return true;
      return ["/api/video", "/api/image"].includes(url.pathname) && publicUrl(url.searchParams.get("url"), cdnHost);
    });
}

export default {
  name: "instagram",
  aliases: ["ig", "igdl"],
  category: "download",
  description: "Descarga reels, fotos y carruseles públicos de Instagram.",

  async execute({ message, args, MessageMedia, commandPrefix = "." }) {
    const link = instagramPost(args[0]);
    if (!link) return message.reply(`Usá ${commandPrefix}ig seguido del enlace de una publicación o un reel de Instagram.`);
    try {
      const urls = await instagramMedia(link);
      let sent = 0;
      for (const url of urls.slice(0, 10)) {
        const media = await fetchMedia(url, mediaHost).catch(error => {
          console.warn("[instagram] Archivo:", error.message);
          return null;
        });
        if (!media) continue;
        const ext = media.mime.split("/")[1].replace("jpeg", "jpg");
        const file = new MessageMedia(media.mime, media.bytes.toString("base64"), `instagram-${++sent}.${ext}`);
        await message.reply(file, undefined, { caption: "📸 Instagram" });
      }
      if (!sent) return message.reply("No pude descargar los archivos de esa publicación de Instagram.");
    } catch (error) {
      console.warn("[instagram]", error.message);
      await message.reply(/^(?:No pude acceder|El descargador)/.test(error.message)
        ? error.message : "No pude descargar esa publicación de Instagram. Probá con otro enlace público.");
    }
  }
};
