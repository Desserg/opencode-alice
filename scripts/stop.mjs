#!/usr/bin/env node
/** Останавливает мост Алисы, если он запущен (читает порт и токен из config.json). */
import fs from "node:fs";
import path from "node:path";
import { projectDir } from "../alice-bridge/config.mjs";

let port = 8765;
let token = "";
try {
  const cfg = JSON.parse(fs.readFileSync(path.join(projectDir, "alice-bridge", "config.json"), "utf8"));
  port = Number(cfg.port) || 8765;
  token = cfg.apiToken || "";
} catch {
  /* defaults */
}

try {
  const res = await fetch(`http://127.0.0.1:${port}/shutdown`, {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(3000)
  });
  console.log(res.ok ? `Мост остановлен (порт ${port}).` : `Мост ответил HTTP ${res.status}.`);
} catch {
  console.log(`Мост на порту ${port} не запущен.`);
}
