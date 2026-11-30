#!/usr/bin/env node
/**
 * Проверка окружения: Node, браузер, LM Studio, мост Алисы.
 * Запуск: node scripts/doctor.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, projectDir } from "../alice-bridge/config.mjs";
import { findBrowserExecutable } from "../alice-bridge/browser.mjs";

const ok = (m) => console.log(`  OK   ${m}`);
const warn = (m) => console.log(`  WARN ${m}`);
const bad = (m) => console.log(`  FAIL ${m}`);

console.log("=== doctor ===");

const major = Number(process.versions.node.split(".")[0]);
if (major >= 20) ok(`Node.js ${process.versions.node}`);
else bad(`Node.js ${process.versions.node} — нужен 20+`);

const cfg = loadConfig();
try {
  ok(`Браузер: ${findBrowserExecutable(cfg)}`);
} catch (err) {
  bad(err.message);
}

const profile = cfg.browser.userDataDir;
if (fs.existsSync(profile)) ok(`Профиль браузера: ${profile}`);
else warn(`Профиля ещё нет (создастся при первом запуске): ${profile}`);

const lmUrl = process.env.LMSTUDIO_URL || "http://127.0.0.1:1234";
const lmHeaders = process.env.LMSTUDIO_API_KEY ? { authorization: `Bearer ${process.env.LMSTUDIO_API_KEY}` } : {};
try {
  const res = await fetch(`${lmUrl}/api/v1/models`, { headers: lmHeaders, signal: AbortSignal.timeout(4000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const models = data.models || data.data || [];
  const chat = models.filter((m) => !m.type || m.type === "llm" || m.type === "vlm");
  ok(`LM Studio: ${lmUrl}, моделей: ${chat.length}`);
  for (const m of chat.slice(0, 8)) {
    console.log(`         - lmstudio/${m.key || m.id}`);
  }
  if (!chat.length) warn("Нет загруженных чат-моделей. Загрузите модель и включите Local Server.");
} catch (err) {
  bad(`LM Studio недоступен (${lmUrl}): ${err.message}`);
}

const bridgeUrl = process.env.ALICE_BRIDGE_URL || `http://${cfg.bind}:${cfg.port}`;
const token = process.env.ALICE_BRIDGE_TOKEN || cfg.apiToken;
try {
  const res = await fetch(`${bridgeUrl}/health`, {
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(3000)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  ok(`Мост: ${bridgeUrl}`);
  console.log(`         браузер: ${data.browser?.running ? "запущен" : "ещё не запускался"}`);
  console.log(`         лимит: ${data.limits?.used ?? 0}/${data.limits?.dailyMax ?? "?"} сегодня`);
} catch {
  warn(`Мост не запущен (${bridgeUrl}). Это нормально: MCP поднимет его сам или запустите start-alice.cmd.`);
}

const oc = path.join(projectDir, "opencode.jsonc");
if (fs.existsSync(oc)) ok(`Конфиг opencode: ${oc}`);
else warn("opencode.jsonc не найден — запускайте opencode из корня проекта.");

console.log("\nДальше: node scripts/lmstudio-models.mjs → впишите модель в opencode.jsonc → opencode");
