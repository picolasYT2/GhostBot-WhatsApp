import { handleAgentMessage } from "../utils/agentChat.js";

export default {
  name: "agent", aliases: ["agente"], category: "ai",
  description: "Crea archivos y seguí editándolos en tu conversación con el agente.",
  example: ".agent Creame una web de gatos con animaciones",
  async execute({ sock, message, args, commandPrefix = "." }) {
    const prompt = (message.body?.trim().match(/^\S+\s+([\s\S]+)$/)?.[1] || args.join(" ")).trim();
    if (!prompt) {
      return message.reply(`Probá ${commandPrefix}agent Creame una web de gatos. Para continuar, respondé a un mensaje del agente o volvé a usar el comando.\n${commandPrefix}agent archivos reenvía tu proyecto. ${commandPrefix}agent nuevo reinicia tu conversación.\nEn grupos la respuesta y los archivos se ven en el grupo.`);
    }
    await handleAgentMessage({ sock, message, prompt });
  }
};
