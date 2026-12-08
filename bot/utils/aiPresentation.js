const imageTag = /<image\b((?:"[^"]*"|'[^']*'|[^'">])*)>\s*(?:<\/image\s*>)?/gi;
const suggestionTag = /<elicitation\b((?:"[^"]*"|'[^']*'|[^'">])*)>\s*(?:<\/elicitation\s*>)?/gi;

function decodeHtml(text) {
  return text.replace(/&(amp|quot|apos|lt|gt|#39|#34);/gi, (whole, name) =>
    ({ amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", "#39": "'", "#34": '"' })[name.toLowerCase()] || whole);
}

function attributes(text) {
  const result = {};
  for (const match of text.matchAll(/([a-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    result[match[1].toLowerCase()] = decodeHtml(match[2] ?? match[3]);
  }
  return result;
}

function caption(value, size = 150) {
  return String(value || "").replace(/<[^>]*>/g, "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, size);
}

function reference(value) {
  return String(value || "").match(/image_agent_tag_\d+/i)?.[0].toLowerCase() ||
    String(value || "").match(/image_(?:retrieval|generation_content)\/\d+/i)?.[0].toLowerCase() || "";
}

function formatLines(text) {
  const lines = text.split(/\r?\n/);
  const cells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map(s => s.trim());
  const tableRow = (line) => /^\s*\|.*\|\s*$/.test(line || "");
  const separator = (line) => tableRow(line) && cells(line).every(c => /^:?-{2,}:?$/.test(c));
  const output = [];
  for (let i = 0; i < lines.length; i++) {
    if (tableRow(lines[i]) && separator(lines[i + 1])) {
      const headers = cells(lines[i]);
      i += 2;
      while (i < lines.length && tableRow(lines[i])) {
        const values = cells(lines[i]);
        if (values.some(Boolean)) {
          output.push("• " + (values[0] || headers[0]) + values.slice(1)
            .map((value, col) => value ? ` · ${headers[col + 1] || "Detalle"}: ${value}` : "").join(""));
        }
        i++;
      }
      i--;
      continue;
    }
    output.push(lines[i].replace(/^\s{0,3}#{1,6}\s+(.+)$/, "*$1*")
      .replace(/^\s*[-*]\s+/, "• ").replace(/^\s*[-*_]{3,}\s*$/, ""));
  }
  return output.join("\n").replace(/\*\*([^*\n]+)\*\*/g, "*$1*").replace(/__([^_\n]+)__/g, "*$1*");
}

export function presentAiReply(reply) {
  const references = [];
  const suggestions = [];
  const original = typeof reply === "string" ? reply : reply?.text || "";
  const text = original.split(/(```[\s\S]*?(?:```|$))/g).map((block, index) => {
    if (index % 2) return block.replace(/^```[^\n`]*\n/, "```\n");
    const cleaned = block
      .replace(imageTag, (_, raw) => { references.push(attributes(raw)); return ""; })
      .replace(suggestionTag, (_, raw) => {
        if (suggestions.length < 3) {
          const prompt = caption(attributes(raw).query, 180);
          if (prompt) suggestions.push(prompt);
        }
        return "";
      })
      .replace(/<\/?[a-z][\w:.-]*(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi, "")
      .replace(/<\/?(?:elicitationsgroup|elicitation|image|video|audio)\b[^>]*$/gi, "")
      .replace(/https?:\/\/googleusercontent\.com\/(?:image_[\w]+\/)*image_agent_tag_\d+\b/gi, "")
      .replace(/https?:\/\/googleusercontent\.com\/(?:image_collection\/)?image_(?:retrieval|generation_content)\/\d+\b/gi, "")
      .replace(/\bimage_agent_tag_\d+\b/gi, "")
      .replace(/\[cite:\s*[\d, ]+\]/gi, "")
      .replace(/\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)]+)\)/g, "$1 ($2)");
    return formatLines(cleaned);
  }).join("").replace(/\n{3,}/g, "\n\n").trim();

  const images = [];
  const used = new Set();
  const provider = Array.isArray(reply?.images) ? reply.images : [];
  // References with a real identifier are matched first. A provider may also
  // return a plain ordered list (OpenAI-compatible message.images).
  for (const ref of references) {
    const id = reference(ref.src);
    const image = provider.find(item => id && reference(item.id) === id && !used.has(item.url)) ||
      provider.find(item => !reference(item.id) && !used.has(item.url));
    if (image?.url) {
      images.push({ ...image, caption: caption(ref.caption || ref.alt || image.caption) });
      used.add(image.url);
    }
  }
  for (const image of provider) {
    if (!image.url || used.has(image.url)) continue;
    images.push({ ...image, caption: caption(image.caption) });
    used.add(image.url);
  }
  if (references.length === 1 && images.length === 1 && !images[0].caption) {
    images[0].caption = caption(references[0].caption || references[0].alt);
  }

  return {
    text: [text, suggestions.length ? "*Para seguir*\n" + suggestions.map(prompt => "▸ .ai " + prompt).join("\n") : ""]
      .filter(Boolean).join("\n\n"),
    images: images.slice(0, 3),
    referencedImages: references.length > 0
  };
}

const maxImage = 5 * 1024 * 1024;

function isTrustedImageUrl(url) {
  const domain = url.hostname;
  return url.protocol === "https:" && !url.username && !url.password && !url.port &&
    (domain === "lh3.googleusercontent.com" || domain.endsWith(".googleusercontent.com") ||
      /^encrypted-tbn\d+\.gstatic\.com$/.test(domain) || domain === "upload.wikimedia.org");
}

function sniffImage(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) return "image/png";
  if (bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP") return "image/webp";
  return null;
}

export async function downloadAiImage(image, { validateUrl = isTrustedImageUrl, signal = AbortSignal.timeout(8500) } = {}) {
  let bytes;
  const inline = /^data:image\/(?:jpeg|png|webp);base64,([a-z0-9+/=\r\n]+)$/i.exec(image.url);
  if (inline) {
    if (inline[1].length > Math.ceil(maxImage / 3) * 4) return null;
    bytes = Buffer.from(inline[1], "base64");
  } else {
    let url = new URL(image.url);
    for (let i = 0; i < 3; i++) {
      if (!validateUrl(url)) return null;
      const response = await fetch(url, { signal, redirect: "manual", headers: { Accept: "image/*" } });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        void response.body?.cancel().catch(() => {});
        const next = response.headers.get("location");
        if (!next) return null;
        url = new URL(next, url);
        continue;
      }
      if (!response.ok || Number(response.headers.get("content-length")) > maxImage || !response.body) {
        void response.body?.cancel().catch(() => {});
        return null;
      }
      const chunks = [];
      let size = 0;
      for await (const block of response.body) {
        size += block.byteLength;
        if (size > maxImage) return null;
        chunks.push(block);
      }
      bytes = Buffer.concat(chunks);
      break;
    }
  }
  const mime = bytes ? sniffImage(bytes) : null;
  return mime ? { bytes, mime } : null;
}
