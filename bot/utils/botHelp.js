const lastReply = new Map();

const howTo = /\b(?:como (?:hago|haces|hacemos|se hace|puedo|uso|usar|funciona|creo|creamos|crear|convierto|convierta|vinculo|vincular|pido|descargo)|(?:que|cual(?: es| era)?) (?:el )?comando|que puede hacer|que hace|que comandos)\b/;
const request = /\b(?:(?:me|nos) (?:pueden? |pod(?:es|rian) )?(?:hace(?:s|n)?|hac(?:er|eme)|crea(?:s|n|r|me)?|arma(?:s|n|r|me)?|convirti(?:en|s)|pas(?:as|an))|(?:alguien|el bot|ghost bot|bot) (?:me |nos )?(?:puede |podria )?(?:hacer|crear|armar|convertir|hace|crea)|quiero (?:hacer|crear|armar|convertir|vincular)|necesito (?:hacer|crear|armar|convertir|vincular))\b/;

function normalize(text) {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, " ").trim();
}

export function botHelp(text, commands, prefix = ".") {
  const input = normalize(text.slice(0, 2000));
  if (!howTo.test(input) && !request.test(input)) return null;

  const name = command => prefix + command;
  const sticker = /\bst[ie][ck]{1,2}e?rs?\b/.test(input);
  if (sticker && /\b(?:audio|sonido|musica|voz|sonoro|sonoros)\b/.test(input) &&
      commands.has("as")) {
    const aliases = commands.get("as") === commands.get("sa") ? `*${name("as")}* o *${name("sa")}*` : `*${name("as")}*`;
    return `Respondé al video o GIF que querés convertir con ${aliases}. Si tiene sonido, el bot usa ese audio. También podés responder a una foto o sticker y mandar el audio dentro de los 60 segundos.`;
  }
  if (sticker && commands.has("sticker")) {
    return `Respondé a la imagen que querés convertir con *${name("sticker")}*.`;
  }
  if (/\b(?:vincul\w+|enlaz\w+|conect\w+)\b/.test(input) &&
      /\b(?:subbot|subbots|ghost bot|bot|whatsapp)\b/.test(input) && commands.has("code")) {
    return `Escribime por privado y mandá *${name("code")}* para vincular por código${commands.get("qr")?.name === "qr" ? ` o *${name("qr")}* para hacerlo con un QR` : ""}.`;
  }
  if (/\b(?:imagen|ilustracion|dibujo)\b/.test(input) && /\b(?:ia|ghost bot|bot)\b/.test(input) &&
      commands.has("crearimagen")) {
    return `Usá *${name("crearimagen")}* seguido de una descripción. Por ejemplo, *${name("crearimagen")} una luna gigante sobre una ciudad*.`;
  }
  if (/\b(?:pagina web|sitio web|archivo|proyecto)\b/.test(input) &&
      /\b(?:agente|agent|ghost bot|bot)\b/.test(input) && commands.has("agent")) {
    return `Mandá *${name("agent")}* seguido de lo que querés crear. Por ejemplo, *${name("agent")} armá una página web para mi negocio*.`;
  }
  const explicit = /(?:^|\s)[.!]([a-z0-9_]+)\b/i.exec(text)?.[1]?.toLowerCase();
  const command = explicit && commands.get(explicit);
  if (command?.description) return `*${name(explicit)}* · ${command.description}`;
  if (commands.has("menu") && /\b(?:ghost bot|bot|comandos del bot|comandos tiene|comandos hay)\b/.test(input)) {
    return `Mandá *${name("menu")}* para ver los comandos disponibles por categoría.`;
  }
  return null;
}

export async function answerBotQuestion(message, commands, prefix) {
  if (!commands || !/@(?:g\.us|s\.whatsapp\.net|c\.us|lid|hosted|hosted\.lid)$/.test(message.from || "")) return false;
  const reply = botHelp(message.body, commands, prefix);
  if (!reply) return false;
  const now = Date.now();
  const key = message.from;
  if ((lastReply.get(key) || 0) > now) return false;
  if (lastReply.size >= 500) lastReply.delete(lastReply.keys().next().value);
  lastReply.set(key, now + 20_000);
  await message.reply(reply);
  return true;
}
