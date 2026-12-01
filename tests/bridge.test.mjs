import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createBridge } from "../alice-bridge/bridge.mjs";
import { findBrowserExecutable } from "../alice-bridge/browser.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const pageUrl = (mode = "normal") => `${pathToFileURL(path.join(here, "fake-alice.html")).href}?mode=${mode}`;

function makeOverrides(profile, url) {
  return {
    port: 0,
    stateDir: profile,
    aliceUrl: url,
    browser: {
      headless: true,
      openOnStart: false,
      userDataDir: profile,
      extraArgs: ["--disable-gpu"]
    },
    timing: {
      answerTimeoutMs: 25000,
      stableMs: 350,
      pollMs: 120,
      minIntervalMs: 0,
      pageLoadTimeoutMs: 15000
    },
    limits: { dailyMax: 100, maxQueue: 5 },
    cache: { enabled: false },
    answer: { maxChars: 4000, minChars: 2 },
    log: { level: "error" }
  };
}

async function withBridge(url, fn) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "alice-profile-"));
  const bridge = createBridge(makeOverrides(profile, url));
  const { url: base } = await bridge.listen();
  try {
    await fn(base);
  } finally {
    await bridge.close().catch(() => {});
    setTimeout(() => {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch {
        /* Windows иногда держит профиль */
      }
    }, 500);
  }
}

function haveChrome() {
  try {
    findBrowserExecutable({ browser: { executablePath: "" } });
    return true;
  } catch {
    return false;
  }
}

const skip = !haveChrome() && "Chrome/Edge не найден";

test("ask возвращает стабилизированный ответ и чистит поле ввода", { skip }, async () => {
  await withBridge(pageUrl("normal"), async (base) => {
    const res = await fetch(`${base}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "2+2" })
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.status, "ok", JSON.stringify(data));
    assert.match(data.answer, /Ответ на «2\+2»/);
    assert.match(data.answer, /2\+2=4/);
    assert.ok(!data.cached);

    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.ok, true);
    assert.equal(health.limits.used, 1);
  });
});

test("повторный вопрос берётся из кэша", { skip }, async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "alice-profile-"));
  const bridge = createBridge({
    ...makeOverrides(profile, pageUrl("normal")),
    cache: { enabled: true, ttlMs: 60000, maxEntries: 10 }
  });
  const { url: base } = await bridge.listen();
  try {
    const call = () =>
      fetch(`${base}/ask`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: "кэш-тест" })
      }).then((r) => r.json());
    const first = await call();
    assert.equal(first.status, "ok");
    assert.equal(first.cached, false);
    const second = await call();
    assert.equal(second.status, "ok");
    assert.equal(second.cached, true);
    assert.equal(second.answer, first.answer);
  } finally {
    await bridge.close().catch(() => {});
  }
});

test("капча распознаётся и не отправляет вопрос", { skip }, async () => {
  await withBridge(pageUrl("captcha"), async (base) => {
    const res = await fetch(`${base}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "привет" })
    });
    const data = await res.json();
    assert.equal(data.status, "captcha", JSON.stringify(data));
  });
});

test("страница логина даёт auth_required", { skip }, async () => {
  await withBridge(pageUrl("login"), async (base) => {
    const res = await fetch(`${base}/ask`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question: "привет" })
    });
    const data = await res.json();
    assert.equal(data.status, "auth_required", JSON.stringify(data));
  });
});

test("/open запускает браузер и возвращает адрес", { skip }, async () => {
  await withBridge(pageUrl("normal"), async (base) => {
    const res = await fetch(`${base}/open`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.status, "ok", JSON.stringify(data));
    assert.match(data.url, /fake-alice\.html/);
    const health = await (await fetch(`${base}/health`)).json();
    assert.equal(health.browser.ready, true);
  });
});

test("listen сам открывает браузер при openOnStart", { skip }, async () => {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "alice-profile-"));
  const baseOverrides = makeOverrides(profile, pageUrl("normal"));
  const bridge = createBridge({
    ...baseOverrides,
    browser: { ...baseOverrides.browser, openOnStart: true }
  });
  const { url: base } = await bridge.listen();
  try {
    let ready = false;
    for (let i = 0; i < 60; i++) {
      const health = await (await fetch(`${base}/health`)).json();
      if (health.browser?.ready) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 200));
    }
    assert.equal(ready, true, "браузер не открылся автоматически");
  } finally {
    await bridge.close().catch(() => {});
  }
});
