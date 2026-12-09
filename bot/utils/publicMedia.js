export function publicUrl(value, allowedHost, base) {
  try {
    const url = new URL(value, base);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password && allowedHost(url.hostname)) {
      return url;
    }
  } catch {}
  return null;
}

export async function fetchPublic(input, allowedHost, options = {}) {
  const { signal = AbortSignal.timeout(18_000), ...request } = options;
  let url = publicUrl(input, allowedHost);
  for (let hop = 0; url && hop < 5; hop++) {
    const response = await fetch(url, { ...request, redirect: "manual", signal });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, url };
    const target = response.headers.get("location");
    await response.body?.cancel().catch(() => {});
    url = target && publicUrl(target, allowedHost, url);
  }
  throw new Error("El enlace redirige a un sitio no compatible.");
}

export async function fetchMedia(url, allowedHost, limit = 30 * 1024 * 1024) {
  const { response, url: resolved } = await fetchPublic(url, allowedHost, { signal: AbortSignal.timeout(30_000) });
  const mime = (response.headers.get("content-type") || "").split(";")[0].toLowerCase();
  if (response.status !== 200 || !response.body || !/^(image\/(jpeg|png|webp|gif)|video\/mp4)$/.test(mime)) {
    await response.body?.cancel().catch(() => {});
    throw new Error("No se pudo obtener un archivo compatible.");
  }
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body.cancel().catch(() => {});
    throw new Error("El archivo supera el límite de tamaño.");
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > limit) throw new Error("El archivo supera el límite de tamaño.");
    chunks.push(chunk);
  }
  if (!size) throw new Error("El archivo está vacío.");
  return { bytes: Buffer.concat(chunks, size), mime, url: resolved.href };
}
