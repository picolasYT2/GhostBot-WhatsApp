import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isLidUser, isPnUser, jidNormalizedUser } from "@whiskeysockets/baileys";
import { senderIds } from "./chatFeatures.js";
import { communityScope } from "./communityState.js";

const directory = path.resolve(process.env.GHOST_ANDROID_STATE || "data", "agent-sessions");

export async function sessionKey(sock, message) {
  const ids = senderIds(sock, message);
  const lid = ids.find(isLidUser);
  let person = ids.find(isPnUser);
  if (!person && lid) {
    const mapper = sock.signalRepository?.lidMapping;
    if (mapper?.getPNForLID) person = await mapper.getPNForLID(lid).catch(() => null);
  }
  person = jidNormalizedUser(person || lid || ids[0]);
  if (!person || !message.from || !sock.user?.id) return null;
  return createHash("sha256").update(JSON.stringify([communityScope(sock, message.from), person])).digest("hex");
}

export async function getAgentSession(key) {
  try {
    return JSON.parse(await readFile(path.join(directory, key + ".json"), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { history: [], files: [], replyIds: [] };
  }
}

export async function saveAgentSession(key, session) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const destination = path.join(directory, key + ".json");
  await writeFile(destination + ".tmp", JSON.stringify(session), { mode: 0o600 });
  await rename(destination + ".tmp", destination);
}

export async function clearAgentSession(key) {
  await rm(path.join(directory, key + ".json"), { force: true });
}
