import { PairingRateLimitError } from "./confirmedPairing.js";

// Shared by the main bot, subbots and reloaded command modules.
const jobs = new Map();
const maxWait = 5 * 60_000;
let busy = false;
let nextStart = 0;
let timer;

function schedule() {
  clearTimeout(timer);
  if (busy || !jobs.size) return;
  let first;
  for (const job of jobs.values()) {
    if (job.running) continue;
    if (!first || job.due < first.due) first = job;
  }
  if (!first) return;
  const delay = Math.max(first.due, nextStart) - Date.now();
  timer = setTimeout(() => void processJob(first), Math.max(0, delay)).unref();
}

async function processJob(job) {
  if (jobs.get(job.phone) !== job || busy) return;
  if (Date.now() < Math.max(nextStart, job.due)) return schedule();
  if (job.context.sock?.ws?.isOpen === false) {
    // Do not generate a short-lived code while the requesting bot is offline.
    if (Date.now() >= job.expires) jobs.delete(job.phone);
    else job.due = Date.now() + 5_000;
    return schedule();
  }
  busy = true;
  job.running = true;
  let result;
  let failure;
  try {
    if (Date.now() >= job.expires) throw new Error("La solicitud venció. Volvé a pedir el código.");
    result = await job.start(job.context);
  } catch (error) {
    if (jobs.get(job.phone) !== job) return;
    if (error instanceof PairingRateLimitError) {
      if (!error.cooldown) nextStart = Date.now() + 10_000;
      if (!job.retried && error.retryAt - Date.now() <= maxWait && error.retryAt < job.expires) {
        job.retried = true;
        job.due = error.retryAt;
        job.running = false;
        return;
      }
    }
    failure = error instanceof PairingRateLimitError
      ? error.message : `No pude completar el vínculo. ${error.message}`;
  } finally {
    busy = false;
    nextStart = Math.max(nextStart, Date.now() + 3_000);
    schedule();
  }
  if (jobs.get(job.phone) !== job) return;
  try {
    if (failure) await job.context.message.reply(failure);
    else await job.deliver(result, job.context);
  } catch {
    console.warn("No se pudo entregar la respuesta privada de vinculación.");
  } finally {
    if (jobs.get(job.phone) === job) jobs.delete(job.phone);
  }
}

export function pendingCode(phone) {
  return jobs.get(phone);
}

export function queueCode({ phone, context, start, deliver }) {
  const now = Date.now();
  jobs.set(phone, {
    phone, context, start, deliver, ownerChat: context.message.from,
    account: context.sock?.user?.id, due: now, expires: now + maxWait + 60_000,
    running: false, retried: false
  });
  schedule();
}

export function cancelCode(phone) {
  jobs.delete(phone);
  schedule();
}

export function reconnectCodeRequests(client) {
  const account = client.sock?.user?.id;
  if (!account) return;
  for (const job of jobs.values()) {
    if (job.account !== account || job.context.sock === client.sock) continue;
    const message = { from: job.ownerChat, reply: text => client.sendMessage(job.ownerChat, text) };
    job.context = { client, sock: client.sock, message };
  }
  schedule();
}
