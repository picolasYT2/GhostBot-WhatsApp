import { startAiLoading } from "./aiLoading.js";

const frames = ["▰▱▱▱▱", "▱▰▱▱▱", "▱▱▰▱▱", "▱▱▱▰▱", "▱▱▱▱▰"];

export async function withSocialDownload({ sock, message }, initialStage, task) {
  let stage = initialStage;
  if (!sock?.sendMessage) await message.reply(`⏳ ${stage}…`);
  const finish = startAiLoading(sock, message.from, {
    render: step => `${frames[step % frames.length]} ${stage}…`
  });
  try {
    await task(next => { stage = next; });
    await finish("✅ Video enviado.");
  } catch (error) {
    const text = `❌ ${error.message || "No pude completar la descarga."}`;
    if (!await finish(text)) await message.reply(text);
  }
}
