#!/usr/bin/env node
/**
 * Живой smoke-тест: один вопрос настоящей Алисе через отдельный профиль.
 * Запуск: node scripts/smoke.mjs "Сколько будет 2+2? Ответь одним числом."
 * Переменные: SMOKE_HEADLESS=1, SMOKE_KEEP_PROFILE=1
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBridge } from "../alice-bridge/bridge.mjs";

const question = process.argv.slice(2).join(" ") || "Сколько будет 2+2? Ответь одним числом.";
const headless = process.env.SMOKE_HEADLESS === "1";
const keep = process.env.SMOKE_KEEP_PROFILE === "1";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alice-smoke-"));

const bridge = createBridge({
  port: 0,
  stateDir: dir,
  aliceUrl: process.env.SMOKE_URL || "https://alice.yandex.ru/",
  browser: { headless, userDataDir: path.join(dir, "profile"), extraArgs: ["--disable-gpu"] },
  timing: { answerTimeoutMs: 100000, stableMs: 1500, pollMs: 500, minIntervalMs: 0, pageLoadTimeoutMs: 45000 },
  limits: { dailyMax: 20, maxQueue: 2 },
  cache: { enabled: false },
  log: { level: "info" }
});

const { url } = await bridge.listen();
console.log(`bridge: ${url}`);
console.log(`вопрос: ${question}\n`);

let code = 1;
try {
  const res = await fetch(`${url}/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question, fresh: true })
  });
  const data = await res.json();
  console.log(JSON.stringify(data, null, 2));
  code = data.status === "ok" ? 0 : 2;
} finally {
  await bridge.close().catch(() => {});
  if (!keep) {
    setTimeout(() => {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* профиль может быть занят */
      }
    }, 500);
  } else {
    console.log(`профиль сохранён: ${dir}`);
  }
}
process.exit(code);
