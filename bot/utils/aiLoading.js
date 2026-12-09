const frames = ["◌ Cargando .", "◔ Cargando ..", "◑ Cargando ...", "◕ Cargando ..", "● Cargando .", "◕ Cargando .."];
const period = 1400;

export function startAiLoading(sock, jid, options = {}) {
  if (!sock?.sendMessage) return async () => false;
  const animation = options.label ? frames.map(frame => frame.replace("Cargando", options.label)) : frames;
  const render = options.render || (index => animation[index % animation.length]);
  const interval = options.interval ?? period;
  let running = true;
  let key;
  let timer;
  let frame = 0;
  let pending;

  function schedule() {
    if (!running || !key) return;
    timer = setTimeout(() => {
      if (!running) return;
      pending = sock.sendMessage(jid, { text: render(++frame), edit: key })
        .then(schedule).catch(() => {});
    }, interval);
    timer.unref();
  }

  pending = Promise.resolve().then(() => sock.sendMessage(jid, { text: render(0) }))
    .then(message => { key = message?.key; schedule(); }).catch(() => {});

  return async (text) => {
    running = false;
    clearTimeout(timer);
    await pending;
    if (!key) return false;
    try {
      await sock.sendMessage(jid, { text, edit: key });
      return true;
    } catch {
      return false;
    }
  };
}
