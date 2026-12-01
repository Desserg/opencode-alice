import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { CDP, sleep } from "./cdp.mjs";
import * as Page from "./page-scripts.mjs";

const COMMON_PATHS = [
  process.env.CHROME_PATH,
  process.env.EDGE_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  path.join(process.env.LOCALAPPDATA || "", "Google/Chrome/Application/chrome.exe"),
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
];

export function findBrowserExecutable(cfg) {
  const explicit = cfg.browser?.executablePath;
  if (explicit) {
    if (!fs.existsSync(explicit)) throw new Error(`browser.executablePath не найден: ${explicit}`);
    return explicit;
  }
  for (const p of COMMON_PATHS) {
    if (p && fs.existsSync(p)) return p;
  }
  throw new Error(
    "Не найден Chrome/Edge. Укажите путь в alice-bridge/config.json -> browser.executablePath"
  );
}

function commonPrefixLen(a, b) {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

const UI_NOISE = new Set([
  "Копировать",
  "Свернуть",
  "Развернуть",
  "Переносить",
  "Скачать",
  "Поделиться",
  "Хороший ответ",
  "Плохой ответ",
  "Источники",
  "Регенерировать",
  "Остановить",
  "Показать код",
  "Скрыть код"
]);

export function cleanAnswer(text, question, maxChars) {
  let out = String(text || "")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  out = out
    .split("\n")
    .filter((line) => !UI_NOISE.has(line.trim()))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (question && out === question.trim()) out = "";
  if (out.length > maxChars) out = `${out.slice(0, maxChars)}\n…[обрезано до ${maxChars} символов]`;
  return out;
}

export class AliceBrowser {
  constructor(cfg, log) {
    this.cfg = cfg;
    this.log = log;
    this.child = null;
    this.cdp = null;
    this.sessionId = null;
    this.lastError = null;
    this.startedAt = null;
    this.startPromise = null;
  }

  get running() {
    return !!(this.cdp && !this.cdp.closed);
  }

  get ready() {
    return !!(this.running && this.sessionId);
  }

  async start() {
    if (this.ready) return;
    if (this.startPromise) return this.startPromise;
    this.startPromise = this.#startInternal()
      .then(() => {
        this.lastError = null;
      })
      .catch((err) => {
        this.lastError = err.message;
        throw err;
      })
      .finally(() => {
        this.startPromise = null;
      });
    return this.startPromise;
  }

  async #startInternal() {
    if (this.ready) return;
    const exe = findBrowserExecutable(this.cfg);
    const b = this.cfg.browser;
    fs.mkdirSync(b.userDataDir, { recursive: true });
    const args = [
      "--remote-debugging-pipe",
      `--user-data-dir=${b.userDataDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-session-crashed-bubble",
      "--hide-crash-restore-bubble",
      "--disable-features=Translate,MediaRouter,OptimizationHints",
      `--window-size=${b.width},${b.height}`,
      `--lang=${b.lang}`,
      ...(b.headless ? ["--headless=new"] : []),
      ...(Array.isArray(b.extraArgs) ? b.extraArgs : []),
      "about:blank"
    ];
    this.log.info(`Запускаю браузер: ${exe}`);
    this.child = spawn(exe, args, {
      stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"],
      windowsHide: !!b.headless
    });
    this.cdp = new CDP(this.child);
    this.cdp.on("exit", () => {
      this.log.warn("Браузер закрыт/упал");
    });
    await this.#attachPage();
    this.startedAt = Date.now();
    await this.ensureAlice();
  }

  async #attachPage() {
    const deadline = Date.now() + this.cfg.timing.pageLoadTimeoutMs;
    let target = null;
    while (Date.now() < deadline) {
      try {
        const res = await this.cdp.send("Target.getTargets", {}, undefined, 5000);
        target = (res.targetInfos || []).find((t) => t.type === "page");
        if (target) break;
      } catch {
        /* Chrome ещё поднимается */
      }
      await sleep(250);
    }
    if (!target) {
      try {
        const created = await this.cdp.send("Target.createTarget", { url: "about:blank" });
        target = { targetId: created.targetId };
      } catch (err) {
        throw new Error(`Не удалось открыть вкладку: ${err.message}`);
      }
    }
    const attached = await this.cdp.send("Target.attachToTarget", { targetId: target.targetId, flatten: true });
    this.sessionId = attached.sessionId;
    await this.cdp.send("Page.enable", {}, this.sessionId);
    await this.cdp.send("Runtime.enable", {}, this.sessionId);
    this.log.debug("CDP-сессия установлена", { targetId: target.targetId });
  }

  async restartIfNeeded() {
    if (this.ready) return;
    if (this.startPromise) {
      await this.startPromise;
      return;
    }
    this.log.warn("Браузер не готов, запускаю");
    this.cdp = null;
    this.sessionId = null;
    await this.start();
  }

  async focus() {
    await this.restartIfNeeded();
    await this.cdp.send("Page.bringToFront", {}, this.sessionId).catch(() => {});
    return true;
  }

  async eval(expression, timeoutMs = 30000) {
    const res = await this.cdp.send(
      "Runtime.evaluate",
      { expression, awaitPromise: true, returnByValue: true, userGesture: true },
      this.sessionId,
      timeoutMs
    );
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error(`Ошибка в странице: ${d.text || "exception"} ${d.exception?.description || ""}`.trim());
    }
    return res.result?.value;
  }

  async goto(url) {
    await this.cdp.send("Page.navigate", { url }, this.sessionId);
    const deadline = Date.now() + this.cfg.timing.pageLoadTimeoutMs;
    while (Date.now() < deadline) {
      try {
        const ready = await this.eval("document.readyState");
        if (ready === "complete" || ready === "interactive") return;
      } catch {
        /* навигация ещё идёт */
      }
      await sleep(300);
    }
    throw new Error(`Страница не загрузилась за ${this.cfg.timing.pageLoadTimeoutMs} мс: ${url}`);
  }

  async ensureAlice() {
    await this.restartIfNeeded();
    const current = await this.eval("location.href").catch(() => "");
    let navigated = false;
    if (!current || current === "about:blank") {
      await this.goto(this.cfg.aliceUrl);
      navigated = true;
    } else {
      const target = new URL(this.cfg.aliceUrl);
      if (target.protocol === "file:" || target.protocol === "data:") {
        if (current.split("#")[0] !== this.cfg.aliceUrl.split("#")[0]) {
          await this.goto(this.cfg.aliceUrl);
          navigated = true;
        }
      } else if (!current.startsWith(target.origin)) {
        await this.goto(this.cfg.aliceUrl);
        navigated = true;
      }
    }
    if (navigated) await this.#waitHydrated();
  }

  /** SPA дорисовывается после load: ждём поле ввода и стабильный DOM. */
  async #waitHydrated(timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    let lastSig = "";
    let stableSince = 0;
    while (Date.now() < deadline) {
      const snap = await this.snapshot().catch(() => null);
      if (snap && !snap.input.found && (snap.captcha || snap.loginHint)) return false;
      if (snap?.input?.found) {
        const sig = `${snap.input.value}|${snap.body.length}|${snap.title}|${snap.messages.count}`;
        if (sig === lastSig) {
          if (stableSince && Date.now() - stableSince >= 1200) return true;
        } else {
          lastSig = sig;
          stableSince = Date.now();
        }
      }
      await sleep(300);
    }
    this.log.warn("Страница не стабилизировалась, продолжаю");
    return false;
  }

  async snapshot() {
    return this.eval(Page.scriptSnapshot(this.cfg.selectors));
  }

  async #pressEnter() {
    const key = {
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      text: "\r",
      unmodifiedText: "\r"
    };
    await this.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", ...key }, this.sessionId);
    await this.cdp.send(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 },
      this.sessionId
    );
  }

  async #pressKey(key, code, vk, modifiers = 0) {
    await this.cdp.send(
      "Input.dispatchKeyEvent",
      { type: "rawKeyDown", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers },
      this.sessionId
    );
    await this.cdp.send(
      "Input.dispatchKeyEvent",
      { type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers },
      this.sessionId
    );
  }

  /** Доверенные (isTrusted) события: сайт игнорирует синтетические input/keydown. */
  async #typeTrusted(text) {
    const focus = await this.eval(Page.scriptFocusInput(this.cfg.selectors));
    if (!focus?.ok) return { ok: false, kind: focus?.kind || "none" };

    await sleep(150);
    await this.#pressKey("a", "KeyA", 65, 2); // Ctrl+A
    await this.#pressKey("Backspace", "Backspace", 8);
    await sleep(200);

    await this.cdp.send("Input.insertText", { text }, this.sessionId);
    await sleep(200);
    let method = "cdp-insertText";
    let value = await this.eval(Page.scriptInputValue(this.cfg.selectors)).catch(() => "");

    if (!String(value).includes(text.slice(0, Math.min(20, text.length)))) {
      for (const ch of text) {
        await this.cdp.send(
          "Input.dispatchKeyEvent",
          { type: "char", text: ch, unmodifiedText: ch, key: ch },
          this.sessionId
        );
      }
      await sleep(250);
      method = "cdp-char";
      value = await this.eval(Page.scriptInputValue(this.cfg.selectors)).catch(() => "");
    }

    if (!String(value).includes(text.slice(0, Math.min(20, text.length)))) {
      // Последний шанс для нестандартных полей. Синтетические события сайт может игнорировать.
      const res = await this.eval(Page.scriptSetInput(this.cfg.selectors, text));
      return { ok: !!res?.ok, kind: res?.kind || focus.kind, method: "synthetic-fallback", trusted: false };
    }
    return { ok: true, kind: focus.kind, method, trusted: true };
  }

  async #clickSendTrusted() {
    const rect = await this.eval(Page.scriptSendRect(this.cfg.selectors)).catch(() => null);
    if (!rect) return false;
    const { x, y } = rect;
    await this.cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, this.sessionId);
    await this.cdp.send(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x, y, button: "left", buttons: 1, clickCount: 1 },
      this.sessionId
    );
    await this.cdp.send(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", x, y, button: "left", buttons: 0, clickCount: 1 },
      this.sessionId
    );
    return true;
  }

  async #screenshot(tag) {
    try {
      fs.mkdirSync(this.cfg.stateDir, { recursive: true });
      const { data } = await this.cdp.send("Page.captureScreenshot", { format: "png" }, this.sessionId);
      const file = path.join(this.cfg.stateDir, `${tag}-${new Date().toISOString().replace(/[:.]/g, "-")}.png`);
      fs.writeFileSync(file, Buffer.from(data, "base64"));
      return file;
    } catch {
      return null;
    }
  }

  async #sendQuestion(question) {
    let typed = null;
    for (let cycle = 0; cycle < 2; cycle++) {
      typed = await this.#typeTrusted(question);
      if (!typed.ok) return { ok: false, kind: typed.kind || "none", detail: `typed=${typed.method}` };

      await sleep(cycle === 0 ? 300 : 700);
      let method = "enter";
      await this.#pressEnter();

      for (let attempt = 0; attempt < 3; attempt++) {
        await sleep(attempt === 0 ? 1000 : 800);
        const value = await this.eval(Page.scriptInputValue(this.cfg.selectors)).catch(() => "");
        if (String(value).trim() !== question.trim()) return { ok: true, method, typed };

        if (await this.#clickSendTrusted()) {
          method = "mouse";
          await sleep(900);
          const after = await this.eval(Page.scriptInputValue(this.cfg.selectors)).catch(() => "");
          if (String(after).trim() !== question.trim()) return { ok: true, method, typed };
        }
        if (attempt < 2) await this.#pressEnter();
      }
    }
    return { ok: false, kind: "submit", detail: `typed=${typed?.method}, trusted=${typed?.trusted}`, typed };
  }

  /**
   * Отправляет вопрос и ждёт стабилизации ответа.
   * @returns {{status:string, answer?:string, tookMs:number, screenshot?:string, detail?:string}}
   */
  async ask(question, options = {}) {
    const started = Date.now();
    const timeoutMs = options.timeoutMs || this.cfg.timing.answerTimeoutMs;
    const maxChars = options.maxChars || this.cfg.answer.maxChars;
    const minChars = this.cfg.answer.minChars;

    await this.ensureAlice();
    const before = await this.snapshot().catch(() => null);
    if (!before) {
      const screenshot = await this.#screenshot("error-snapshot");
      return { status: "error", detail: "Не удалось прочитать страницу", tookMs: Date.now() - started, screenshot };
    }
    if (before.captcha) {
      await this.cdp.send("Page.bringToFront", {}, this.sessionId).catch(() => {});
      return {
        status: "captcha",
        detail: "Алиса просит капчу. Откройте окно браузера и пройдите проверку.",
        tookMs: Date.now() - started,
        screenshot: await this.#screenshot("captcha")
      };
    }
    if (!before.input.found) {
      await this.goto(this.cfg.aliceUrl).catch(() => {});
      await sleep(1500);
      const again = await this.snapshot().catch(() => null);
      if (!again || !again.input.found) {
        await this.cdp.send("Page.bringToFront", {}, this.sessionId).catch(() => {});
        const login = again?.loginHint || before.loginHint;
        return {
          status: login ? "auth_required" : "input_not_found",
          detail: login
            ? "Нужен вход в Яндекс ID: откройте окно браузера и войдите один раз, сессия сохранится в профиле."
            : "Не найдено поле ввода. Запустите /calibrate и проверьте alice-bridge/state/calibrate.json.",
          tookMs: Date.now() - started,
          screenshot: await this.#screenshot(login ? "login" : "no-input")
        };
      }
    }

    const sent = await this.#sendQuestion(question);
    if (!sent.ok) {
      await this.cdp.send("Page.bringToFront", {}, this.sessionId).catch(() => {});
      return {
        status: sent.kind === "submit" ? "submit_failed" : "input_not_found",
        detail: `Не удалось отправить вопрос. ${sent.detail || ""} Проверьте окно браузера.`,
        tookMs: Date.now() - started,
        screenshot: await this.#screenshot("send-failed")
      };
    }

    const deadline = Date.now() + timeoutMs;
    let candidate = "";
    let candidateSince = 0;
    let lastSnap = before;

    while (Date.now() < deadline) {
      await sleep(this.cfg.timing.pollMs);
      const snap = await this.snapshot().catch(() => null);
      if (!snap) continue;
      lastSnap = snap;

      if (snap.captcha) {
        await this.cdp.send("Page.bringToFront", {}, this.sessionId).catch(() => {});
        return {
          status: "captcha",
          detail: "Появилась капча. Пройдите её в окне браузера, затем повторите запрос.",
          tookMs: Date.now() - started,
          screenshot: await this.#screenshot("captcha")
        };
      }

      let next = "";
      if (snap.assistant && snap.assistant.last && (snap.assistant.count > before.assistant?.count || snap.assistant.last !== before.assistant?.last)) {
        next = snap.assistant.last;
      } else if (snap.messages.count > before.messages.count && snap.messages.last && snap.messages.last !== before.messages.last) {
        next = snap.messages.last;
      } else if (snap.body !== before.body) {
        const diff = snap.body.slice(commonPrefixLen(before.body, snap.body)).trim();
        if (diff.length >= minChars) next = diff;
      }
      next = cleanAnswer(next, question, maxChars);

      if (next) {
        if (next !== candidate) {
          this.log.debug("candidate", {
            len: next.length,
            head: next.slice(0, 80).replace(/\n/g, " "),
            stop: snap.stop,
            bots: snap.assistant?.count,
            botLen: snap.assistant?.last?.length || 0
          });
          candidate = next;
          candidateSince = Date.now();
        } else if (Date.now() - candidateSince >= this.cfg.timing.stableMs && candidate.length >= minChars) {
          return { status: "ok", answer: candidate, tookMs: Date.now() - started };
        }
      }
    }

    const partial = cleanAnswer(candidate, question, maxChars);
    return {
      status: "timeout",
      answer: partial,
      detail: `Ответ не стабилизировался за ${Math.round(timeoutMs / 1000)} с (url=${lastSnap?.url || "?"}).`,
      tookMs: Date.now() - started,
      screenshot: await this.#screenshot("timeout")
    };
  }

  async newChat() {
    await this.ensureAlice();
    const clicked = await this.eval(`(() => {
      const nodes = [...document.querySelectorAll("button, [role='button'], a")];
      const hit = nodes.find((n) => /^(новый чат|новый диалог|new chat)$/i.test((n.innerText || n.getAttribute("aria-label") || "").trim()));
      if (!hit) return false;
      hit.click();
      return true;
    })()`).catch(() => false);
    if (!clicked) await this.goto(this.cfg.aliceUrl);
    return { reset: true, clickedButton: !!clicked };
  }

  async calibrate() {
    await this.ensureAlice();
    const data = await this.eval(Page.scriptCalibrate(this.cfg.selectors));
    fs.mkdirSync(this.cfg.stateDir, { recursive: true });
    const file = path.join(this.cfg.stateDir, "calibrate.json");
    fs.writeFileSync(file, JSON.stringify({ generatedAt: new Date().toISOString(), ...data }, null, 2));
    return { file, ...data };
  }

  status() {
    return {
      running: this.running,
      ready: this.ready,
      starting: !!this.startPromise,
      startedAt: this.startedAt,
      lastError: this.lastError,
      profile: this.cfg.browser.userDataDir
    };
  }

  async close() {
    if (this.cdp) this.cdp.close();
    this.cdp = null;
    this.sessionId = null;
  }
}
