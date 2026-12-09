import fs from "node:fs";
import path from "node:path";
import { JimpMime } from "jimp";
import { getSubbot, listSubbots, stopSubbot } from "./subbotManager.js";
import { readProfilePhoto } from "./profilePhoto.js";
import { syncOfficialGroup } from "./officialGroup.js";
import config from "../config.js";

const directory = process.env.GHOST_ANDROID_STATE;
const avatarRetryMs = 60 * 60 * 1000;
const avatarChecks = new Map();

function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(directory, name), "utf8")); }
  catch { return fallback; }
}

function writeJson(name, value) {
  const file = path.join(directory, name);
  const text = JSON.stringify(value);
  if (fs.existsSync(file) && fs.readFileSync(file, "utf8") === text) return;
  fs.writeFileSync(file + ".tmp", text, { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}

export function parseChannelLink(link) {
  try {
    const url = new URL(link);
    if (url.origin !== "https://whatsapp.com" && url.origin !== "https://www.whatsapp.com") return null;
    if (url.username || url.password) return null;
    return /^\/channel\/([A-Za-z0-9_-]{10,128})\/?$/.exec(url.pathname)?.[1] || null;
  } catch { return null; }
}

async function updateAvatar(phone) {
  const entry = getSubbot(phone);
  if (entry?.status !== "ready" || !entry.sock) return;
  const now = Date.now();
  if ((avatarChecks.get(phone) || 0) > now) return;
  avatarChecks.set(phone, now + avatarRetryMs);
  const image = await readProfilePhoto(entry.sock);
  if (!image || entry.shuttingDown || getSubbot(phone) !== entry) return;
  const avatarDir = path.join(directory, "avatars");
  fs.mkdirSync(avatarDir, { recursive: true, mode: 0o700 });
  const file = path.join(avatarDir, `${phone}.jpg`);
  const bytes = await image.cover({ w: 144, h: 144 }).getBuffer(JimpMime.jpeg, { quality: 84 });
  if (entry.shuttingDown || getSubbot(phone) !== entry) return;
  fs.writeFileSync(file + ".tmp", bytes, { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}

export async function syncChannel({ plan, state, ready, isCurrent = () => true, save }) {
  const invite = plan.enabled ? parseChannelLink(plan.url) : null;
  if (!invite) return state;
  if (state.invite !== invite) state = { invite, results: {} };
  if (state.revision !== plan.revision) {
    state.revision = plan.revision;
    state.error = "";
    state.results = Object.fromEntries(Object.entries(state.results).filter(([, value]) => value === "following"));
    save(state);
  }
  if (state.error || !ready.length) return state;
  if (!state.channelId) {
    try {
      const channel = await ready[0].sock.newsletterMetadata("invite", invite);
      if (!/^\d+@newsletter$/.test(channel?.id || "")) throw new Error("Canal no disponible");
      if (!isCurrent()) return state;
      state.channelId = channel.id;
      state.name = channel.name?.text || (typeof channel.name === "string" ? channel.name : "") ||
        channel.thread_metadata?.name?.text || "Canal de WhatsApp";
    } catch {
      if (!isCurrent()) return state;
      state.error = "WhatsApp no pudo abrir el canal. Revisá el enlace y volvé a aplicar.";
    }
    save(state);
  }
  if (!state.channelId || !isCurrent()) return state;

  const next = ready.find((entry) => !state.results[entry.phone] && (entry.connected?.() ?? true));
  if (!next) return state;
  try {
    const result = await next.sock.newsletterFollow(state.channelId);
    if (result == null || result === false || result.success === false) throw new Error("Seguimiento rechazado");
    state.results[next.phone] = "following";
  } catch (error) {
    if (next.connected && !next.connected()) return state;
    state.results[next.phone] = /already.*(subscrib|follow|join)/i.test(error.message || "") ? "following" : "error";
  }
  if (isCurrent()) save(state);
  return state;
}

async function applySubbotDeletion() {
  const requests = path.join(directory, "subbot-delete");
  if (!fs.existsSync(requests)) return;
  for (const name of fs.readdirSync(requests)) {
    const phone = /^([1-9][0-9]{7,14})\.json$/.exec(name)?.[1];
    if (!phone) continue;
    const entry = getSubbot(phone);
    if (entry && ["starting", "reconnecting", "stopping"].includes(entry.status)) continue;
    try {
      await stopSubbot(phone, { authRoot: path.resolve(config.authPath) });
      fs.rmSync(path.join(directory, "avatars", phone + ".jpg"), { force: true });
      avatarChecks.delete(phone);
    } catch {
      writeJson(`subbot-delete/${phone}.error`, { error: "No se pudo borrar. Probá de nuevo." });
    }
    fs.rmSync(path.join(requests, name), { force: true });
    return;
  }
}

export function startAndroidDashboard() {
  if (!directory) return;
  const readPlan = () => readJson("channel-plan.json", {});
  const readGroupPlan = () => readJson("group-plan.json", {});
  const saveChannel = (state) => writeJson("channel-state.json", state);
  const getSnapshot = () => listSubbots().filter(({ phone }) => /^\d{8,15}$/.test(phone))
    .map(({ phone, status, updatedAt }) => ({ phone, status, updatedAt }))
    .sort((a, b) => a.phone.localeCompare(b.phone));
  let syncPending = false;
  let groupPending = false;
  let deletePending = false;
  const heartbeat = () => {
    const subbots = getSnapshot();
    writeJson("subbots.json", { subbots });
    if (!deletePending) {
      deletePending = true;
      applySubbotDeletion().catch(() => {}).finally(() => { deletePending = false; });
    }
    const ready = subbots.filter(({ status }) => status === "ready")
      .map(({ phone }) => ({
        phone, sock: getSubbot(phone)?.sock,
        connected() { return getSubbot(phone)?.status === "ready" && getSubbot(phone)?.sock === this.sock; }
      })).filter(({ sock }) => sock);
    if (!groupPending) {
      const groupPlan = readGroupPlan();
      if (groupPlan.enabled) {
        groupPending = true;
        syncOfficialGroup({
          plan: groupPlan, state: readJson("group-state.json", {}),
          ready, save: state => writeJson("group-state.json", state),
          isCurrent: () => {
            const current = readGroupPlan();
            return current.enabled && current.revision === groupPlan.revision;
          }
        }).catch(() => {}).finally(() => { groupPending = false; });
      }
    }
    if (syncPending) return;
    syncPending = true;
    const plan = readPlan();
    const nextAvatar = ready.find(({ phone }) => (avatarChecks.get(phone) || 0) <= Date.now());
    const avatar = nextAvatar ? updateAvatar(nextAvatar.phone) : Promise.resolve();
    Promise.allSettled([
      avatar,
      syncChannel({
        plan, state: readJson("channel-state.json", { results: {} }),
        ready, save: saveChannel,
        isCurrent: () => {
          const current = readPlan();
          return current.enabled && current.revision === plan.revision;
        }
      })
    ]).finally(() => { syncPending = false; });
  };
  setInterval(heartbeat, 1800).unref();
}
