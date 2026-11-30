/**
 * Ручная проверка установленного пакета: MCP -> мост -> Chrome -> фейковая Алиса.
 * Запуск: node tests/installed-mcp.manual.mjs <packageDir> <installDir> <configDir>
 */
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const [pkgDir, installDir, configDir] = process.argv.slice(2);
if (!pkgDir || !installDir || !configDir) {
  console.error("usage: node tests/installed-mcp.manual.mjs <packageDir> <installDir> <configDir>");
  process.exit(1);
}

const bridgeCfgFile = path.join(installDir, "alice-bridge", "config.json");
const cfg = JSON.parse(fs.readFileSync(bridgeCfgFile, "utf8"));
cfg.aliceUrl = pathToFileURL(path.resolve("tests/fake-alice.html")).href + "?mode=normal";
cfg.browser.headless = true;
cfg.browser.extraArgs = ["--disable-gpu"];
cfg.timing.minIntervalMs = 0;
cfg.timing.stableMs = 350;
cfg.timing.pollMs = 120;
cfg.timing.answerTimeoutMs = 25000;
cfg.limits.dailyMax = 5;
cfg.cache.enabled = false;
cfg.log.level = "error";
fs.writeFileSync(bridgeCfgFile, JSON.stringify(cfg, null, 2));

const nodeBin = path.join(installDir, "runtime", process.platform === "win32" ? "node.exe" : "node");
const server = path.join(installDir, "alice-mcp", "server.mjs");
const child = spawn(nodeBin, [server], { stdio: ["pipe", "pipe", "inherit"] });

let buffer = "";
const waiters = new Map();
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  let idx;
  while ((idx = buffer.indexOf("\n")) >= 0) {
    const line = buffer.slice(0, idx).trim();
    buffer = buffer.slice(idx + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    if (msg.id && waiters.has(msg.id)) {
      waiters.get(msg.id)(msg);
      waiters.delete(msg.id);
    }
  }
});

let nextId = 1;
function rpc(method, params) {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${method}`)), 90000);
    waiters.set(id, (m) => {
      clearTimeout(timer);
      resolve(m);
    });
  });
}

try {
  const init = await rpc("initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "pkg-test", version: "1" }
  });
  console.log("initialize:", init.result?.serverInfo);
  child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");

  const res = await rpc("tools/call", {
    name: "ask",
    arguments: { question: "2+2", fresh: true }
  });
  const text = res.result?.content?.[0]?.text || "";
  console.log("MCP ask ->", text.split("\n")[0]);
  if (!/Проверка: 2\+2=4/.test(text)) {
    console.error("FAIL: неверный ответ");
    console.error(text);
    process.exit(2);
  }
  console.log("PASS: установленный MCP вернул ответ через браузер");
} finally {
  child.stdin.end();
  child.kill();
}

spawnSync(nodeBin, [path.join(pkgDir, "install.mjs"), "--uninstall", "--purge", "--dir", installDir, "--config-dir", configDir], {
  stdio: "inherit"
});
for (let i = 0; i < 40 && fs.existsSync(installDir); i++) {
  await new Promise((r) => setTimeout(r, 500));
}
console.log("purged:", !fs.existsSync(installDir));
if (fs.existsSync(installDir)) process.exit(3);
