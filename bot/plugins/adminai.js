import { communityScope, readCommunity, updateCommunity } from "../utils/communityState.js";
import { requireAdmin } from "../utils/groupFeatures.js";

export default {
  name: "adminai",
  category: "group",
  description: "Activa la detección de otros bots y aplica mutes y advertencias.",
  example: ".adminai on",

  async execute({ sock, message, args, commandPrefix }) {
    const action = (args[0] || "estado").toLowerCase();
    if (!await requireAdmin(sock, message, action === "on")) return;
    const scope = communityScope(sock, message.from);
    if (args.length > 1 || !["on", "off", "estado"].includes(action)) {
      return message.reply(`Usá ${commandPrefix || "."}adminai on, off o estado.`);
    }
    if (action === "estado") {
      return message.reply(`Admin AI está ${readCommunity(scope).adminAi ? "activado" : "desactivado"} en este grupo.`);
    }
    updateCommunity(scope, { adminAi: action === "on" });
    return message.reply(action === "on"
      ? "Admin AI activado. Si confirma que alguien usó otro bot en el grupo, lo silencia 10 minutos y le avisa por privado. A la tercera advertencia lo expulsa."
      : "Admin AI desactivado en este grupo.");
  }
};
