/* Drive the ordinary Duck.ai chat UI and read its response without changing its requests. */
(() => {
  if (window.ghostDuckLocal) return;

  const visible = node => node && node.getClientRects().length > 0;
  const disabled = node => node.disabled || node.getAttribute("aria-disabled") === "true";
  const normalize = value => String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const composer = () => document.querySelector('[data-testid="duckai-chat-input"]');
  const picker = () => [...document.querySelectorAll('[data-testid="model-picker-button"]')].find(visible);
  const verification = "Duck.ai pidió una verificación. Abrí Duck.ai en el Panel para revisar el aviso.";
  const unavailable = "No se pudo abrir el chat de Duck.ai. Revisá si hay algún aviso desde el Panel.";
  const result = {};
  let phase = "model";
  let sent = false;
  let selectedAt = 0;
  let chosenModel;
  let started;

  function failure(error, status = 502) {
    if (!result.error && !result.text) Object.assign(result, { error, status });
  }

  function processEvent(line, answer) {
    if (!line.startsWith("data:")) return;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") return;
    let event;
    try { event = JSON.parse(data); } catch { return; }
    if (event.action === "error" || event.error) {
      const details = JSON.stringify(event);
      if (/ERR_CHALLENGE|ERR_BN_LIMIT/.test(details)) failure(verification, 403);
      else if (/ERR_RATE_LIMIT|429|USAGE_LIMIT/i.test(details)) failure("Duck.ai alcanzó el límite de consultas.", 429);
      else failure("Duck.ai devolvió un error al responder.");
    } else if (typeof event.message === "string" && (!event.role || event.role === "assistant")) {
      answer.text = (answer.text + event.message).slice(0, 32000);
    }
  }

  async function capture(response) {
    if (!response.ok) {
      if ([401, 403, 418].includes(response.status)) failure(verification, 403);
      else if (response.status === 429) failure("Duck.ai alcanzó el límite de consultas.", 429);
      else failure("Duck.ai devolvió un error al responder.", response.status);
      return;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const answer = { text: "" };
    let pending = "";
    try {
      for (;;) {
        const chunk = await reader.read();
        pending += chunk.done ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
        if (pending.length > 4_000_000) {
          failure("Duck.ai devolvió una respuesta demasiado grande.");
          void reader.cancel();
          break;
        }
        const lines = pending.split("\n");
        pending = lines.pop();
        for (const line of lines) processEvent(line, answer);
        if (chunk.done) {
          processEvent(pending, answer);
          if (answer.text.trim() && !result.error) Object.assign(result, { text: answer.text, model: chosenModel });
          else failure("Duck.ai no devolvió texto.");
          break;
        }
      }
    } finally {
      reader.releaseLock();
    }
  }

  const fetchPage = window.fetch;
  window.fetch = async function(input, init) {
    let monitor = false;
    if (sent) {
      const address = new URL(typeof input === "string" || input instanceof URL ? input : input.url, location.href);
      monitor = address.origin === location.origin && address.pathname === "/duckchat/v1/chat";
    }
    let actual;
    if (monitor) {
      try {
        const body = typeof init?.body === "string" ? init.body
          : input instanceof Request ? await input.clone().text() : "";
        actual = JSON.parse(body).model;
      } catch {}
    }
    try {
      const response = await fetchPage.apply(this, arguments);
      if (monitor) {
        if (normalize(actual) !== normalize(chosenModel)) failure("Duck.ai no confirmó el modelo solicitado.");
        else if (!result.error && !result.text) void capture(response.clone()).catch(() => failure("Se interrumpió la respuesta de Duck.ai."));
      }
      return response;
    } catch (error) {
      if (monitor) failure("No se pudo conectar con Duck.ai.");
      throw error;
    }
  };

  window.ghostDuckLocal = (model, label, pickerLabel, question) => {
    if (!started) {
      started = performance.now();
      chosenModel = model;
    }
    if (result.text || result.error) return result;
    if (sent) {
      if (visible(document.querySelector('[data-testid="UsageLimitBanner"]')))
        failure("Duck.ai alcanzó el límite de consultas.", 429);
      return result;
    }
    if (document.querySelector('[data-testid="user-message"]')) {
      failure("Duck.ai abrió un chat anterior. Abrí Duck.ai en el Panel y empezá un chat nuevo.");
      return result;
    }
    const button = picker();
    const input = composer()?.querySelector("textarea");
    const buttonLabel = normalize(button?.textContent);
    const matchesPicker = buttonLabel === normalize(pickerLabel) || buttonLabel === normalize(label);
    if (!visible(button) || !visible(input)) {
      if (performance.now() - started > 12000) failure(unavailable);
      return result;
    }
    if (phase === "model") {
      if (matchesPicker) {
        phase = "type";
      } else {
        if (button.getAttribute("aria-expanded") !== "true") {
          if (!disabled(button)) button.click();
          return result;
        }
        const rows = [...document.querySelectorAll('[data-testid^="model-picker-row-"]')].filter(visible);
        const item = rows.find(node => node.getAttribute("data-testid") === "model-picker-row-" + model);
        if (!item) {
          if (rows.length) failure(label + " no está disponible en Duck.ai en este dispositivo.");
          return result;
        }
        if (disabled(item)) {
          failure(label + " no está disponible en esta sesión de Duck.ai.");
          return result;
        }
        item.click();
        selectedAt = performance.now();
        phase = "confirm";
        return result;
      }
    }
    if (phase === "confirm") {
      if (!matchesPicker) {
        if (performance.now() - selectedAt > 5000) failure("Duck.ai no seleccionó el modelo solicitado.");
        return result;
      }
      phase = "type";
    }
    if (phase === "type") {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(input, question);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      phase = "send";
      return result;
    }
    const submit = composer()?.querySelector('button[type="submit"]');
    if (!matchesPicker) {
      failure("Duck.ai cambió el modelo antes de enviar la consulta.");
      return result;
    }
    if (visible(submit) && !disabled(submit)) {
      sent = true;
      submit.click();
    } else if (performance.now() - started > 12000) {
      failure(unavailable);
    }
    return result;
  };
})();
