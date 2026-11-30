#!/usr/bin/env node
/**
 * Диагностика реальной страницы: задаёт вопрос и сохраняет структуру DOM.
 * Запуск: node scripts/inspect.mjs "вопрос"
 * Результат: alice-bridge/state/inspect.json + screenshot.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBridge } from "../alice-bridge/bridge.mjs";

const question = process.argv.slice(2).join(" ") || "Сколько будет 2+2? Ответь одним числом.";
const dir = process.env.INSPECT_DIR || fs.mkdtempSync(path.join(os.tmpdir(), "alice-inspect-"));

const bridge = createBridge({
  port: 0,
  stateDir: dir,
  aliceUrl: process.env.SMOKE_URL || "https://alice.yandex.ru/",
  browser: { headless: false, userDataDir: path.join(dir, "profile"), extraArgs: ["--disable-gpu"] },
  timing: { answerTimeoutMs: 100000, stableMs: 1500, pollMs: 500, minIntervalMs: 0, pageLoadTimeoutMs: 45000 },
  limits: { dailyMax: 20, maxQueue: 2 },
  cache: { enabled: false },
  log: { level: process.env.LOG_LEVEL || "info" }
});

const { url } = await bridge.listen();
let askResult;
try {
  const res = await fetch(`${url}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, fresh: true })
  });
  askResult = await res.json();

  const dump = await bridge.browser.eval(`(() => {
    const vis = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 2 && r.height > 2 && s.visibility !== "hidden" && s.display !== "none"; };
    const attrs = (el) => ({
      tag: el.tagName.toLowerCase(),
      cls: String(el.className || "").slice(0, 160),
      role: el.getAttribute("role") || "",
      testid: el.getAttribute("data-testid") || "",
      aria: el.getAttribute("aria-label") || "",
      text: (el.innerText || "").trim().replace(/\\s+/g, " ").slice(0, 220),
      len: (el.innerText || "").trim().length,
      depth: (() => { let d = 0, n = el; while (n && n !== document.body) { d++; n = n.parentElement; } return d; })(),
      rect: (() => { const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })()
    });
    const all = [...document.querySelectorAll("body *")].filter(vis);
    const textLeaves = all
      .filter((el) => (el.innerText || "").trim().length > 0)
      .filter((el) => ![...el.children].some((c) => (c.innerText || "").trim().length > 0))
      .map(attrs)
      .filter((a) => a.len <= 6000)
      .slice(0, 400);
    const keyword = all
      .filter((el) => /answer|message|bubble|response|markdown|source|источник|ответ/i.test(String(el.className || "") + " " + (el.getAttribute("data-testid") || "")))
      .map(attrs)
      .slice(0, 120);
    return { url: location.href, title: document.title, body: (document.body.innerText || "").slice(0, 8000), textLeaves, keyword };
  })()`).catch((e) => ({ error: e.message }));

  fs.mkdirSync("alice-bridge/state", { recursive: true });
  fs.writeFileSync("alice-bridge/state/inspect.json", JSON.stringify({ question, askResult, dump }, null, 2));

  const shot = await bridge.browser.cdp.send("Page.captureScreenshot", { format: "png" }, bridge.browser.sessionId).catch(() => null);
  if (shot?.data) fs.writeFileSync("alice-bridge/state/inspect.png", Buffer.from(shot.data, "base64"));

  console.log("askResult:", JSON.stringify(askResult, null, 2));
  console.log("body:", (dump.body || "").slice(0, 1500));
  console.log("saved: alice-bridge/state/inspect.json / inspect.png");
  console.log("profile:", dir);
} finally {
  await bridge.close().catch(() => {});
}
process.exit(0);
