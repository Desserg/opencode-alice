#!/usr/bin/env node
/**
 * Открывает окно браузера с Алисой (и поднимает мост, если он не запущен).
 * Используется open-alice.cmd для входа в Яндекс ID или когда окно закрыли.
 */
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { projectDir } from "../alice-bridge/config.mjs";

const bridgePath = path.join(projectDir, "alice-bridge", "bridge.mjs");
const base = (process.env.ALICE_BRIDGE_URL || "http://127.0.0.1:8765").replace(/\/+$/, "");
let token = process.env.ALICE_BRIDGE_TOKEN || "";
if (!token) {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(projectDir, "alice-bridge", "config.json"), "utf8"));
    token = cfg.apiToken || "";
  } catch {
    /* ignore */
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const headers = token ? { authorization: `Bearer ${token}` } : {};

async function health(timeout = 2000) {
  const res = await fetch(`${base}/health`, { headers, signal: AbortSignal.timeout(timeout) });
  return res.ok;
}

async function open() {
  const res = await fetch(`${base}/open`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(120000)
  });
  return res.json();
}

try {
  if (!(await health().catch(() => false))) {
    console.log("Мост не запущен, запускаю…");
    const child = spawn(process.execPath, [bridgePath], {
      cwd: projectDir,
      detached: true,
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env }
    });
    child.unref();
    let ok = false;
    for (let i = 0; i < 60; i++) {
      await sleep(700);
      if (await health().catch(() => false)) {
        ok = true;
        break;
      }
    }
    if (!ok) throw new Error("Мост не поднялся за 45 секунд. Запустите start-alice.cmd и посмотрите его окно.");
  }

  const data = await open();
  console.log("Окно браузера открыто.");
  if (data.url) console.log(`Страница: ${data.url}`);
  console.log("Если нужно — войдите в Яндекс ID. Это необязательно: гостевой режим работает.");
  console.log("Окно не закрывайте. Мост продолжит работать в фоне.");
} catch (err) {
  console.error(`Ошибка: ${err.message}`);
  process.exit(1);
}
