import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const filename = resolve(process.env.GHOST_ANDROID_STATE || "data", "community.json");
let state;

function readState() {
  if (!state) state = existsSync(filename) ? JSON.parse(readFileSync(filename, "utf8")) : {};
  return state;
}

export function communityScope(sock, jid) {
  const account = (sock.user?.id || sock.user?.lid || "").replace(/:\d+(?=@)/, "");
  return `${account}|${jid}`;
}

export function readCommunity(scope) {
  return readState()[scope] || {};
}

export function communityGroups(sock) {
  const prefix = communityScope(sock, "");
  return Object.entries(readState())
    .filter(([scope]) => scope.startsWith(prefix))
    .map(([scope, settings]) => [scope.slice(prefix.length), settings]);
}

export function updateCommunity(scope, patch) {
  const next = { ...readState(), [scope]: { ...readCommunity(scope), ...patch } };
  mkdirSync(dirname(filename), { recursive: true });
  writeFileSync(filename + ".tmp", JSON.stringify(next), { mode: 0o600 });
  renameSync(filename + ".tmp", filename);
  state = next;
}
