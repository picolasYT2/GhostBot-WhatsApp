const groupJid = /^\d+(?:-\d+)?@g\.us$/;
const reviewInterval = 60_000;

export function parseGroupInvite(input) {
  try {
    const url = new URL(input);
    if (url.origin !== "https://chat.whatsapp.com" || url.username || url.password) return null;
    return /^\/([A-Za-z0-9_-]{16,64})\/?$/.exec(url.pathname)?.[1] || null;
  } catch { return null; }
}

export async function syncOfficialGroup({ plan, state, ready, save, isCurrent, now = Date.now() }) {
  const invite = plan.enabled && parseGroupInvite(plan.url);
  if (!invite || !isCurrent()) return;
  if (state.revision !== plan.revision) {
    state = { revision: plan.revision, results: {}, nextCheck: {} };
    save(state);
  }

  const entry = ready.find(item => item.connected() && state.results[item.phone] !== "joined" &&
    (state.nextCheck[item.phone] || 0) <= now);
  if (!entry || (state.retryAt || 0) > now) return;
  const { phone, sock } = entry;

  if (!state.groupId) {
    try {
      const group = await sock.groupGetInviteInfo(invite);
      if (!groupJid.test(group?.id || "")) throw new Error("Grupo no disponible");
      if (!isCurrent() || !entry.connected()) return;
      state.groupId = group.id;
      state.name = group.subject || "Grupo oficial";
      state.approval = Boolean(group.joinApprovalMode);
      state.error = "";
      delete state.retryAt;
    } catch {
      if (!isCurrent() || !entry.connected()) return;
      state.error = "WhatsApp no pudo abrir la invitación al grupo. Revisá el enlace.";
      state.retryAt = now + reviewInterval;
      save(state);
      return;
    }
    save(state);
  }

  let result = state.results[phone];
  try {
    const groups = await sock.groupFetchAllParticipating();
    if (!isCurrent() || !entry.connected()) return;
    if (Object.hasOwn(groups || {}, state.groupId)) {
      result = "joined";
    } else if (result !== "approval") {
      const joined = await sock.groupAcceptInvite(invite);
      if (state.approval) result = "approval";
      else result = joined === state.groupId ? "joined" : "error";
    }
  } catch (error) {
    if (result !== "approval") {
      result = /(?:pending|request.*sent|awaiting approval)/i.test(error.message || "")
        ? "approval" : "error";
    }
  }
  if (!isCurrent() || !entry.connected()) return;
  state.results[phone] = result;
  state.nextCheck[phone] = now + reviewInterval;
  save(state);
}
