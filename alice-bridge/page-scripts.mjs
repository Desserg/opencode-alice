/**
 * Скрипты, которые выполняются внутри страницы Алисы.
 * Каждый скрипт — самодостаточное выражение, селекторы передаются через JSON.
 */

const json = (v) => JSON.stringify(v);

function helpers(selectors) {
  return `
    const S = ${json(selectors)};
    const visible = (el) => {
      if (!el || !el.getBoundingClientRect) return false;
      const r = el.getBoundingClientRect();
      const st = getComputedStyle(el);
      return r.width > 4 && r.height > 4 && st.visibility !== "hidden" && st.display !== "none" && Number(st.opacity) !== 0;
    };
    const findAny = (list) => {
      for (const sel of list || []) {
        let nodes = [];
        try { nodes = [...document.querySelectorAll(sel)]; } catch { continue; }
        const hit = nodes.find(visible);
        if (hit) return hit;
      }
      return null;
    };
    const inputKind = (el) => {
      if (!el) return "none";
      if (el.tagName === "TEXTAREA") return "textarea";
      if (el.tagName === "INPUT") return "input";
      if (el.isContentEditable) return "contenteditable";
      return "other";
    };
    const pickInput = () => {
      const candidates = [];
      for (const sel of S.input || []) {
        let nodes = [];
        try { nodes = [...document.querySelectorAll(sel)]; } catch { continue; }
        for (const n of nodes) {
          if (!visible(n)) continue;
          if (n.disabled || n.readOnly) continue;
          const r = n.getBoundingClientRect();
          if (r.width < 80 || r.height < 16) continue;
          candidates.push(n);
        }
        if (candidates.length) break;
      }
      candidates.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
      return candidates[0] || null;
    };
  `;
}

export function scriptSnapshot(selectors) {
  return `(() => {
    ${helpers(selectors)}
    const input = pickInput();
    const raw = [];
    for (const sel of S.message || []) {
      try { raw.push(...document.querySelectorAll(sel)); } catch { /* ignore */ }
    }
    const uniq = [...new Set(raw)].filter((n) => visible(n) && (n.innerText || "").trim().length > 0);
    // Оставляем самые вложенные узлы: контейнер со всем чатом отбрасывается.
    const leaves = uniq.filter((n) => !uniq.some((o) => o !== n && n.contains(o)));
    leaves.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
    const texts = leaves.map((n) => (n.innerText || "").trim()).filter((t) => t.length > 0 && t.length < 15000);
    const isUserMsg = (m) => !!m.querySelector("[data-testid*='from-user'], [class*='from_user'], [class*='from-user']");
    const chatMsgs = [...document.querySelectorAll("[data-testid='alice-chat-message']")];
    const botTexts = chatMsgs
      .filter((m) => !isUserMsg(m))
      .map((m) => {
        const parts = [...m.querySelectorAll("[data-testid='markdown-text']")]
          .map((n) => (n.innerText || "").trim())
          .filter(Boolean);
        if (parts.length) return parts.join("\\n\\n");
        const bubble = m.querySelector("[data-testid='alice-text-bubble']");
        return bubble ? (bubble.innerText || "").trim() : "";
      })
      .filter(Boolean);
    const body = (document.body && document.body.innerText ? document.body.innerText : "").slice(0, 60000);
    return {
      url: location.href,
      title: document.title,
      ready: document.readyState,
      input: input
        ? { found: true, kind: inputKind(input), value: String(input.value ?? input.innerText ?? "").slice(0, 300) }
        : { found: false, kind: "none", value: "" },
      messages: {
        count: texts.length,
        last: texts.length ? texts[texts.length - 1] : "",
        lastLen: texts.length ? texts[texts.length - 1].length : 0
      },
      assistant: {
        count: botTexts.length,
        last: botTexts.length ? botTexts[botTexts.length - 1] : ""
      },
      body,
      stop: !!findAny(S.stop),
      captcha: !!findAny(S.captcha) || /подтвердите, что вы не робот|я не робот|showcaptcha/i.test(location.href + " " + body),
      loginHint: /passport\\.yandex/i.test(location.href) || /войти в аккаунт|войдите в аккаунт/i.test(body)
    };
  })()`;
}

export function scriptFocusInput(selectors) {
  return `(() => {
    ${helpers(selectors)}
    const el = pickInput();
    if (!el) return { ok: false, kind: "none" };
    el.focus();
    if (el.isContentEditable) {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    }
    return { ok: true, kind: inputKind(el) };
  })()`;
}

export function scriptSetInput(selectors, text) {
  return `(() => {
    ${helpers(selectors)}
    const el = pickInput();
    if (!el) return { ok: false, kind: "none", method: "none" };
    const kind = inputKind(el);
    if (kind === "textarea" || kind === "input") {
      const proto = kind === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value").set;
      setter.call(el, ${json(text)});
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { ok: true, kind, method: "native-setter" };
    }
    if (kind === "contenteditable") {
      el.focus();
      const range = document.createRange();
      range.selectNodeContents(el);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const ok = document.execCommand("insertText", false, ${json(text)});
      if (!ok || (el.innerText || "").trim() !== ${json(text)}.trim()) {
        el.textContent = ${json(text)};
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${json(text)} }));
      }
      return { ok: true, kind, method: ok ? "execCommand" : "textContent" };
    }
    return { ok: false, kind, method: "unsupported" };
  })()`;
}

export function scriptInputValue(selectors) {
  return `(() => {
    ${helpers(selectors)}
    const el = pickInput();
    return el ? String(el.value ?? el.innerText ?? "") : "";
  })()`;
}

export function scriptSendRect(selectors) {
  return `(() => {
    ${helpers(selectors)}
    let btn = findAny(S.send);
    if (!btn) {
      const buttons = [...document.querySelectorAll("button, [role='button']")].filter(visible);
      btn = buttons.find((b) => /^(отправить|send)$/i.test((b.getAttribute("aria-label") || b.textContent || "").trim()));
    }
    if (!btn || btn.disabled) return null;
    const r = btn.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: Math.round(r.width), h: Math.round(r.height) };
  })()`;
}

export function scriptClickSend(selectors) {
  return `(() => {
    ${helpers(selectors)}
    const bySelector = findAny(S.send);
    if (bySelector && !bySelector.disabled) {
      bySelector.click();
      return { ok: true, method: "selector", label: (bySelector.getAttribute("aria-label") || bySelector.textContent || "").trim().slice(0, 60) };
    }
    const buttons = [...document.querySelectorAll("button, [role='button']")].filter(visible);
    const byText = buttons.find((b) => /^(отправить|send)$/i.test((b.getAttribute("aria-label") || b.textContent || "").trim()));
    if (byText && !byText.disabled) {
      byText.click();
      return { ok: true, method: "text", label: (byText.textContent || "").trim().slice(0, 60) };
    }
    return { ok: false, method: "none", label: "" };
  })()`;
}

export function scriptCalibrate(selectors) {
  return `(() => {
    ${helpers(selectors)}
    const describe = (el) => {
      const r = el.getBoundingClientRect();
      return {
        tag: el.tagName.toLowerCase(),
        id: el.id || "",
        class: String(el.className || "").slice(0, 120),
        role: el.getAttribute("role") || "",
        aria: el.getAttribute("aria-label") || "",
        testid: el.getAttribute("data-testid") || "",
        placeholder: el.getAttribute("placeholder") || el.getAttribute("data-placeholder") || "",
        contenteditable: String(el.isContentEditable),
        text: (el.innerText || el.value || "").trim().replace(/\\s+/g, " ").slice(0, 80),
        rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
      };
    };
    const inputs = [...document.querySelectorAll("textarea, input, [contenteditable='true'], [role='textbox']")]
      .filter(visible).slice(0, 20).map(describe);
    const buttons = [...document.querySelectorAll("button, [role='button']")]
      .filter(visible).slice(0, 40).map(describe);
    return { url: location.href, title: document.title, inputs, buttons, picked: pickInput() ? describe(pickInput()) : null };
  })()`;
}
