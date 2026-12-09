export default {
  name: "ping",
  description: "Comprueba si el bot responde y muestra su tiempo de procesamiento.",
  async execute({ message }) {
    const elapsed = performance.now() - message.receivedAt;
    const timing = Number.isFinite(elapsed) && elapsed >= 0
      ? `\nTiempo interno del bot: ${Math.round(elapsed * 10) / 10} ms`
      : "";
    await message.reply("🏓 Pong!" + timing);
  }
};
