import { randomInt } from "node:crypto";
import { isJidGroup, isPnUser } from "@whiskeysockets/baileys";
import { senderIds } from "../utils/chatFeatures.js";
import { communityScope, readCommunity, updateCommunity } from "../utils/communityState.js";
import { memberTag } from "../utils/groupFeatures.js";

const challenges = new Map();
const moves = ["piedra", "papel", "tijera"];
const riddles = [
  ["Tiene agujas y no sabe coser. ¿Qué es?", ["reloj", "un reloj"]],
  ["Cuanto más le quitás, más grande se vuelve. ¿Qué es?", ["agujero", "un agujero", "hoyo", "un hoyo"]],
  ["Pasa por el agua y no se moja. ¿Qué es?", ["sombra", "la sombra", "una sombra"]],
  ["Tiene hojas y no es un árbol. ¿Qué es?", ["libro", "un libro", "cuaderno", "un cuaderno"]]
];

function player(sock, message) {
  const ids = senderIds(sock, message);
  return ids.find(isPnUser) || ids[0];
}

function key(sock, message) {
  return JSON.stringify([communityScope(sock, message.from), player(sock, message)]);
}

function awardPoint(sock, message) {
  if (!isJidGroup(message.from)) return;
  const jid = player(sock, message);
  if (!jid) return;
  const scope = communityScope(sock, message.from);
  const { scores = {}, scoredMessages = [] } = readCommunity(scope);
  const id = message.key?.id;
  if (id && scoredMessages.includes(id)) return;
  updateCommunity(scope, {
    scores: { ...scores, [jid]: (scores[jid] || 0) + 1 },
    scoredMessages: id ? [...scoredMessages.slice(-149), id] : scoredMessages
  });
}

function challenge(sock, message, question, answers) {
  if (challenges.size >= 100) challenges.delete(challenges.keys().next().value);
  challenges.set(key(sock, message), { answers, expires: Date.now() + 60_000 });
  return message.reply(`✦ ${question}\nRespondé con .respuesta en los próximos 60 segundos.`);
}

export default [
  {
    name: "ppt", category: "game", description: "Jugá piedra, papel o tijera contra Ghost Bot.",
    execute({ message, args, sock }) {
      const player = moves.indexOf((args[0] || "").toLowerCase());
      if (player < 0) return message.reply("Elegí .ppt piedra, .ppt papel o .ppt tijera.");
      const bot = randomInt(moves.length);
      const result = player === bot ? "Empate" : (player + 2) % 3 === bot ? "Ganaste" : "Ganó Ghost Bot";
      if (result === "Ganaste") awardPoint(sock, message);
      return message.reply(`Vos: ${moves[player]} · Ghost Bot: ${moves[bot]}\n*${result}*`);
    }
  },
  {
    name: "coinflip", aliases: ["moneda", "cf", "flip"], category: "game",
    description: "Tirá una moneda. Podés elegir cara o cruz.",
    execute({ message, args, sock }) {
      const guess = (args[0] || "").toLowerCase();
      if (guess && !["cara", "cruz"].includes(guess)) return message.reply("Usá .moneda cara o .moneda cruz.");
      const face = ["cara", "cruz"][randomInt(2)];
      if (guess === face) awardPoint(sock, message);
      return message.reply(`Salió *${face}*.${guess ? (guess === face ? " Acertaste." : " Esta vez no.") : ""}`);
    }
  },
  {
    name: "dado", category: "game", description: "Tirá un dado de hasta 100 caras.",
    execute({ message, args }) {
      const sides = args.length ? Number(args[0]) : 6;
      if (!Number.isInteger(sides) || sides < 2 || sides > 100) return message.reply("Usá .dado o .dado 20.");
      return message.reply(`🎲 Salió *${randomInt(1, sides + 1)}* de ${sides}.`);
    }
  },
  {
    name: "acertijo", aliases: ["adivinanza"], category: "game", description: "Abre un acertijo para resolver en 60 segundos.",
    execute({ message, sock }) {
      const [question, answers] = riddles[randomInt(riddles.length)];
      return challenge(sock, message, question, answers);
    }
  },
  {
    name: "math", aliases: ["mates"], category: "game", description: "Abre un desafío de cálculo mental.",
    execute({ message, args, sock }) {
      const hard = args[0] === "dificil" || args[0] === "difícil";
      const a = randomInt(2, hard ? 16 : 51);
      const b = randomInt(2, hard ? 16 : 51);
      return challenge(sock, message, `¿Cuánto es ${a} ${hard ? "×" : "+"} ${b}?`, [String(hard ? a * b : a + b)]);
    }
  },
  {
    name: "respuesta", category: "game", description: "Responde a tu acertijo o desafío matemático.",
    execute({ message, args, sock }) {
      const id = key(sock, message);
      const current = challenges.get(id);
      if (!current || current.expires < Date.now()) {
        challenges.delete(id);
        return message.reply("Elegí un desafío con .acertijo o .math.");
      }
      const normalize = (s) => s.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[.!?]+$/, "");
      if (!current.answers.some(text => normalize(text) === normalize(args.join(" ")))) {
        return message.reply("Seguí probando con .respuesta.");
      }
      awardPoint(sock, message);
      challenges.delete(id);
      return message.reply("✓ ¡Correcto!");
    }
  },
  {
    name: "ranking", category: "game", description: "Muestra los puntajes de los juegos del grupo.",
    execute({ message, sock }) {
      if (!isJidGroup(message.from)) return message.reply("Usá .ranking en un grupo.");
      const { scores = {} } = readCommunity(communityScope(sock, message.from));
      const leaders = Object.entries(scores).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 10);
      if (!leaders.length) return message.reply("Todavía no hay puntos. Probá .acertijo, .math, .ppt o .moneda cara.");
      const lines = leaders.map(([jid, points], index) => `${index + 1}. ${memberTag(jid)} · ${points} ${points === 1 ? "punto" : "puntos"}`);
      return sock.sendMessage(message.from, { text: ["✦ *Ranking de juegos*", ...lines].join("\n"), mentions: leaders.map(([jid]) => jid) });
    }
  }
];
