#!/usr/bin/env node
/**
 * Печатает модели, доступные в LM Studio, в формате opencode: lmstudio/<id>.
 * Запуск: node scripts/lmstudio-models.mjs
 */
const base = (process.env.LMSTUDIO_URL || "http://127.0.0.1:1234").replace(/\/+$/, "");
const headers = process.env.LMSTUDIO_API_KEY ? { authorization: `Bearer ${process.env.LMSTUDIO_API_KEY}` } : {};

async function getJson(path) {
  const res = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} на ${path}`);
  return res.json();
}

let data;
try {
  data = await getJson("/api/v1/models");
} catch (err) {
  try {
    data = await getJson("/v1/models");
  } catch (err2) {
    console.error(`Не удалось получить модели из ${base}: ${err.message}; ${err2.message}`);
    process.exit(1);
  }
}

const models = data.models || data.data || [];
const rows = models
  .map((m) => ({
    id: m.key || m.id,
    type: m.type || "llm",
    ctx: m.max_context_length || m.context_length || m.loaded_context_length || "",
    vision: !!(m.capabilities?.vision || m.vision),
    tools: m.capabilities?.trained_for_tool_use ?? m.capabilities?.tool_use ?? null
  }))
  .filter((m) => m.id && m.type !== "embedding");

if (!rows.length) {
  console.error("Моделей нет. Загрузите модель в LM Studio и включите Local Server.");
  process.exit(1);
}

console.log(`LM Studio: ${base}\n`);
for (const m of rows) {
  const flags = [
    m.ctx ? `ctx=${m.ctx}` : "",
    m.vision ? "vision" : "",
    m.tools === true ? "tools" : m.tools === false ? "no-tools?" : ""
  ].filter(Boolean);
  console.log(`lmstudio/${m.id}${flags.length ? `   (${flags.join(", ")})` : ""}`);
}

const best = rows.find((m) => m.tools === true) || rows[0];
console.log(`\nПример для opencode.jsonc:\n  \"model\": \"lmstudio/${best.id}\"`);
