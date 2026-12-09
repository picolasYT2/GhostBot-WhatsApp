import { isJidGroup } from "@whiskeysockets/baileys";
import { communityGroups } from "./communityState.js";
import { logWarn } from "./logger.js";

const active = new WeakMap();
const promotion = "👻 ¡Convertí tu WhatsApp en un subbot de Ghost Bot y usá los mismos comandos!\nEscribime por privado con .code para vincular por código o .qr para usar un QR.";

export function setGroupPromo(sock, jid, interval) {
  const groups = active.get(sock);
  if (!groups) return;
  clearTimeout(groups.get(jid));
  groups.delete(jid);
  if (!interval) return;

  function schedule() {
    const timer = setTimeout(async () => {
      if (groups.get(jid) !== timer) return;
      try {
        await sock.sendMessage(jid, { text: promotion });
      } catch (error) {
        logWarn(`Promoción de Ghost Bot: ${error.message}`);
      } finally {
        if (groups.get(jid) === timer) schedule();
      }
    }, interval);
    timer.unref();
    groups.set(jid, timer);
  }
  schedule();
}

export function startGroupPromos(sock) {
  stopGroupPromos(sock);
  active.set(sock, new Map());
  for (const [jid, { promoInterval }] of communityGroups(sock)) {
    if (isJidGroup(jid) && Number.isInteger(promoInterval) &&
        promoInterval >= 60_000 && promoInterval <= 2_147_483_647) {
      setGroupPromo(sock, jid, promoInterval);
    }
  }
}

export function stopGroupPromos(sock) {
  const groups = active.get(sock);
  if (!groups) return;
  for (const timer of groups.values()) clearTimeout(timer);
  groups.clear();
  active.delete(sock);
}
