import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { install, uninstall, stripJsonc } from "../install.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function setup() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "alice-install-"));
  const configDir = path.join(base, "opencode-config");
  const installDir = path.join(base, "app");
  fs.mkdirSync(configDir, { recursive: true });
  const configFile = path.join(configDir, "opencode.json");
  fs.writeFileSync(
    configFile,
    `{
  // пользовательский комментарий
  "$schema": "https://opencode.ai/config.json",
  "model": "lmstudio/local",
  "mcp": {
    "servers": {
      "other": { "type": "local", "command": ["node", "other.mjs"], },
    },
  },
}
`
  );
  const agents = path.join(configDir, "AGENTS.md");
  fs.writeFileSync(agents, "# Мои глобальные правила\n\n- Не трогать прод.\n");
  return { base, configDir, installDir, configFile, agents };
}

test("stripJsonc убирает комментарии и висячие запятые", () => {
  const parsed = JSON.parse(stripJsonc('{ /* c */ "a": 1, // x\n "b": [1,2,], }'));
  assert.deepEqual(parsed, { a: 1, b: [1, 2] });
});

test("install добавляет MCP глобально и сохраняет чужой конфиг", async () => {
  const t = setup();
  try {
    const res = await install({
      installDir: t.installDir,
      configDir: t.configDir,
      packageDir: root,
      nodeBin: process.execPath,
      checkBrowser: false,
      stopProcesses: false,
      log: () => {}
    });
    assert.equal(res.configFile, t.configFile);

    const cfg = JSON.parse(fs.readFileSync(t.configFile, "utf8"));
    assert.equal(cfg.model, "lmstudio/local");
    assert.ok(cfg.mcp.servers.other, "чужой MCP-сервер сохранён");
    const alice = cfg.mcp.servers.alice;
    assert.equal(alice.type, "local");
    assert.equal(alice.codemode, false);
    assert.equal(alice.cwd, t.installDir);
    assert.equal(alice.command[1], path.join(t.installDir, "alice-mcp", "server.mjs"));
    assert.ok(fs.existsSync(alice.command[1]));
    assert.ok(fs.existsSync(path.join(t.installDir, "alice-bridge", "bridge.mjs")));

    const agents = fs.readFileSync(t.agents, "utf8");
    assert.match(agents, /Мои глобальные правила/);
    assert.match(agents, /opencode-alice:start/);
    assert.match(agents, /проверяй локально/i);

    // Повторная установка не должна дублировать блок и не должна затирать config.json.
    const localCfg = path.join(t.installDir, "alice-bridge", "config.json");
    const edited = JSON.parse(fs.readFileSync(localCfg, "utf8"));
    edited.limits.dailyMax = 7;
    fs.writeFileSync(localCfg, JSON.stringify(edited, null, 2));

    await install({
      installDir: t.installDir,
      configDir: t.configDir,
      packageDir: root,
      nodeBin: process.execPath,
      checkBrowser: false,
      stopProcesses: false,
      log: () => {}
    });
    const agents2 = fs.readFileSync(t.agents, "utf8");
    assert.equal((agents2.match(/opencode-alice:start/g) || []).length, 1);
    const kept = JSON.parse(fs.readFileSync(localCfg, "utf8"));
    assert.equal(kept.limits.dailyMax, 7);

    await uninstall({ installDir: t.installDir, configDir: t.configDir, log: () => {} });
    const after = JSON.parse(fs.readFileSync(t.configFile, "utf8"));
    assert.equal(after.mcp.servers.alice, undefined);
    assert.ok(after.mcp.servers.other);
    const agents3 = fs.readFileSync(t.agents, "utf8");
    assert.doesNotMatch(agents3, /opencode-alice:start/);
    assert.match(agents3, /Мои глобальные правила/);
  } finally {
    fs.rmSync(t.base, { recursive: true, force: true });
  }
});

test("install создаёт конфиг, если его нет", async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "alice-fresh-"));
  try {
    const configDir = path.join(base, "cfg");
    const installDir = path.join(base, "app");
    await install({
      installDir,
      configDir,
      packageDir: root,
      nodeBin: process.execPath,
      checkBrowser: false,
      stopProcesses: false,
      log: () => {}
    });
    const cfg = JSON.parse(fs.readFileSync(path.join(configDir, "opencode.json"), "utf8"));
    assert.ok(cfg.mcp.servers.alice);
    assert.ok(fs.existsSync(path.join(configDir, "AGENTS.md")));
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});
