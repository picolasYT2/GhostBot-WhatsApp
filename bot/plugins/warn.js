import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { adminFor, identities, memberTag, requireAdmin, resolveGroupMember } from "../utils/groupFeatures.js";

const warningsFile = resolve("data/warns.json");

function warningCommand(name, aliases, description, change) {
  return {
    name, aliases, category: "group", description,
    async execute({ message, sock, args }) {
      const group = await requireAdmin(sock, message);
      if (!group) return;
      const member = await resolveGroupMember(group, message, sock);
      if (!member) return;
      const ids = identities(member);
      if (change > 0 && adminFor(group, ids)) return message.reply("No se puede advertir a un administrador con este comando.");
      const store = existsSync(warningsFile) ? JSON.parse(readFileSync(warningsFile, "utf8")) : {};
      const warnings = store[message.from] || {};
      const count = Object.entries(warnings).reduce((total, [id, value]) =>
        total + (ids.includes(identities({ id })[0]) && Number.isSafeInteger(value) && value > 0 ? value : 0), 0);
      const next = Math.max(0, count + change);
      if (change && next !== count) {
        for (const id of Object.keys(warnings)) if (ids.includes(identities({ id })[0])) delete warnings[id];
        if (next) warnings[ids[0]] = next;
        store[message.from] = warnings;
        mkdirSync(dirname(warningsFile), { recursive: true });
        writeFileSync(warningsFile + ".tmp", JSON.stringify(store), { mode: 0o600 });
        renameSync(warningsFile + ".tmp", warningsFile);
      }
      const reason = change > 0 ? args.filter(arg => !arg.startsWith("@")).join(" ").slice(0, 300) : "";
      const action = change > 0 ? "⚠️ Advertencia" : change < 0 && count ? "Advertencia quitada" : "Advertencias";
      const text = `${action} · ${memberTag(member.id)}\nTotal: ${next}${reason ? "\nMotivo: " + reason : ""}`;
      return message.reply(text, null, { mentions: [member.id] });
    }
  };
}

export default [
  warningCommand("warn", ["advert", "advertir"], "Advierte a un integrante. Podés indicar el motivo.", 1),
  warningCommand("warns", ["advertencias"], "Consulta las advertencias de un integrante.", 0),
  warningCommand("unwarn", ["quitaradvert"], "Quita una advertencia a un integrante.", -1)
];
