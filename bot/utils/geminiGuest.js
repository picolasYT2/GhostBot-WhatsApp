/**
 * Text-only client for the public guest session of Gemini Web.
 * The app never reads browser storage or imports signed-in account cookies.
 * Protocol behavior checked against Avasz/gemini-web-to-openai-proxy
 * and HanaokaYuzu/Gemini-API.
 */
import { randomInt, randomUUID } from "node:crypto";
import { readHttpText } from "./readHttpText.js";

const base = "https://gemini.google.com";
const streamPath = "/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate";
const locale = "es";
const guestCookies = new Set(["NID", "COMPASS", "AEC", "SOCS", "ENID"]);
const lifetime = 5 * 60_000;
let current;
let opening;

function pageField(html, name) {
  const value = html.match(new RegExp(`"${name}"\\s*:\\s*("(?:\\\\.|[^"\\\\])*")`))?.[1];
  return value ? JSON.parse(value) : "";
}

async function openSession(signal) {
  const response = await fetch(base + "/app", {
    headers: { Accept: "text/html", "Accept-Language": "es" },
    signal,
    redirect: "error"
  });
  if (!response.ok) throw new Error("guest unavailable");
  const cookies = response.headers.getSetCookie()
    .map(header => header.split(";", 1)[0])
    .filter(cookie => guestCookies.has(cookie.split("=", 1)[0])).join("; ");
  const page = await readHttpText(response, 4 * 1024 * 1024);
  const build = pageField(page, "cfb2h");
  const id = pageField(page, "FdrFJe");
  if (!build || !id) throw new Error("guest session missing");
  return { build, id, cookies, sequence: randomInt(10_000, 100_000), expires: Date.now() + lifetime };
}

function guestSession(signal) {
  if (current?.expires > Date.now()) return current;
  opening ||= openSession(signal).then(session => { current = session; return session; })
    .finally(() => { opening = null; });
  return opening;
}

function generationBody(prompt, id) {
  const fields = new Array(81).fill(null);
  const options = {
    0: [prompt, 0, null, null, null, null, 0],
    1: [locale],
    2: ["", "", "", null, null, null, null, null, null, ""],
    6: [1], 7: 1, 10: 1, 11: 0, 17: [[0]], 18: 0, 27: 1, 30: [4],
    41: [1], 53: 0, 59: id, 61: [], 68: 1, 79: 1, 80: 1
  };
  Object.assign(fields, options);
  return new URLSearchParams({ at: "", "f.req": JSON.stringify([null, JSON.stringify(fields)]) });
}

function guestError(message, rateLimited = false) {
  const error = new Error(message);
  error.rateLimited = rateLimited;
  return error;
}

function richField(candidate, index) {
  const extras = candidate?.[12];
  if (!Array.isArray(extras)) return [];
  return Array.isArray(extras[index]) ? extras[index] : extras.at(-1)?.[String(index + 1)] || [];
}

function imageReferences(candidate) {
  const web = richField(candidate, 1);
  const generated = richField(candidate, 7)[0];
  return [
    ...(Array.isArray(web) ? web : []).map(item => ({
      url: item?.[0]?.[0]?.[0], id: item?.[7]?.[0], caption: item?.[0]?.[4],
      source: item?.[1]?.[0]?.[0]
    })),
    ...(Array.isArray(generated) ? generated : []).map(item => ({
      url: item?.[0]?.[3]?.[3], id: item?.[1]?.[0], caption: item?.[0]?.[3]?.[2]
    }))
  ].filter(item => typeof item.url === "string");
}

export function extractGuestReply(data) {
  if (!data.startsWith(")]}'")) throw guestError("unexpected guest response");
  let offset = 4;
  let result = "";
  const images = new Map();
  while (offset < data.length) {
    const segment = data.slice(offset);
    const marker = /^\s*(\d+)(?=\r?\n)/.exec(segment);
    if (!marker) break;
    const length = Number(marker[1]);
    const start = offset + marker[0].length;
    const end = start + length;
    if (!length || end > data.length) throw guestError("incomplete guest response");
    offset = end;
    const rows = JSON.parse(data.slice(start, end));
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      if (!Array.isArray(row) || row[0] !== "wrb.fr") continue;
      const failure = row[5]?.[2]?.[0]?.[1]?.[0];
      if (failure === 1037 || failure === 1060) throw guestError("guest request limited", true);
      if (typeof row[2] !== "string") continue;
      const reply = JSON.parse(row[2]);
      const candidate = reply?.[4]?.[0];
      const text = candidate?.[1]?.[0];
      if (typeof text === "string" && text.trim()) result = text.trim();
      for (const image of imageReferences(candidate)) {
        if (images.size < 24) images.set(image.id || image.url, image);
      }
    }
  }
  if (!result && !images.size) throw guestError("Gemini did not return content");
  return { text: result, images: [...images.values()] };
}

export async function answerFromGeminiGuest(prompt, { timeout = 42_000 } = {}) {
  const signal = AbortSignal.timeout(timeout);
  const session = await guestSession(signal);
  const requestId = randomUUID().toUpperCase();
  const request = new URL(streamPath, base);
  request.search = new URLSearchParams({
    hl: locale, bl: session.build, "f.sid": session.id, _reqid: String(session.sequence), rt: "c"
  });
  session.sequence += 100_000;
  const headers = {
    Origin: base,
    Referer: base + "/",
    "X-Same-Domain": "1",
    "x-goog-ext-525005358-jspb": JSON.stringify([requestId, 1])
  };
  if (session.cookies) headers.Cookie = session.cookies;
  const response = await fetch(request, {
    method: "POST", headers, body: generationBody(prompt, requestId),
    signal, redirect: "error"
  });
  if (!response.ok) {
    void response.body?.cancel().catch(() => {});
    throw guestError("Gemini guest unavailable", [403, 429].includes(response.status));
  }
  return extractGuestReply(await readHttpText(response, 2 * 1024 * 1024));
}
