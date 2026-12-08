import { jidNormalizedUser } from "@whiskeysockets/baileys";
import { Jimp } from "jimp";

const maxPhotoSize = 3 * 1024 * 1024;

export async function readProfilePhoto(sock, { lookupTimeout = 3500, downloadTimeout = 4000 } = {}) {
  if (typeof sock?.profilePictureUrl !== "function" || !sock.user?.id) return null;
  try {
    const url = await sock.profilePictureUrl(jidNormalizedUser(sock.user.id), "preview", lookupTimeout);
    if (!url || new URL(url).protocol !== "https:") return null;
    const response = await fetch(url, { signal: AbortSignal.timeout(downloadTimeout) });
    if (!response.ok || !response.body) return null;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxPhotoSize) return null;
      chunks.push(chunk);
    }
    return await Jimp.read(Buffer.concat(chunks));
  } catch {
    return null;
  }
}

