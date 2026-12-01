#!/usr/bin/env node
/**
 * Собирает dist/opencode-alice-lite-<ver>.zip и dist/opencode-alice-full-<ver>.zip.
 * Full-версия включает runtime/node.exe, чтобы работать без установленного Node.
 * Запуск: node scripts/package.mjs [--no-full]
 */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const version = pkg.version;
const dist = path.join(root, "dist");
const items = [
  "alice-bridge",
  "alice-mcp",
  "scripts",
  "install.mjs",
  "install.cmd",
  "uninstall.cmd",
  "start-alice.cmd",
  "stop-alice.cmd",
  "open-alice.cmd",
  "test-alice.cmd",
  "doctor.cmd",
  "package.json",
  "README.md",
  "INSTALL.md",
  "AGENTS.md"
];
const skip = new Set(["profile", "state", "node_modules", ".git", "dist"]);

const noFull = process.argv.includes("--no-full");

function copy(src, dest) {
  const st = fs.statSync(src);
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const e of fs.readdirSync(src, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      copy(path.join(src, e.name), path.join(dest, e.name));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

function stage(name, withNode) {
  const dir = path.join(dist, name);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  for (const item of items) {
    const src = path.join(root, item);
    if (fs.existsSync(src)) copy(src, path.join(dir, item));
  }
  if (withNode) {
    const runtime = path.join(dir, "runtime");
    fs.mkdirSync(runtime, { recursive: true });
    const exe = process.platform === "win32" ? "node.exe" : "node";
    fs.copyFileSync(process.execPath, path.join(runtime, exe));
  }
  return dir;
}

function zip(dir, outFile) {
  fs.rmSync(outFile, { force: true });
  if (process.platform === "win32") {
    const cmd = `Compress-Archive -Path '${dir.replace(/'/g, "''")}\\*' -DestinationPath '${outFile.replace(/'/g, "''")}' -CompressionLevel Optimal -Force`;
    const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-Command", cmd], { stdio: "inherit" });
    if (r.status !== 0) throw new Error(`Compress-Archive failed: ${r.status}`);
  } else {
    const r = spawnSync("zip", ["-qr", outFile, "."], { cwd: dir, stdio: "inherit" });
    if (r.status !== 0) throw new Error(`zip failed: ${r.status}`);
  }
}

fs.mkdirSync(dist, { recursive: true });

const liteDir = stage("opencode-alice-lite", false);
const liteZip = path.join(dist, `opencode-alice-lite-${version}.zip`);
zip(liteDir, liteZip);
console.log(`lite: ${liteZip} (${(fs.statSync(liteZip).size / 1024).toFixed(0)} KB)`);

if (!noFull) {
  const fullDir = stage("opencode-alice-full", true);
  const fullZip = path.join(dist, `opencode-alice-full-${version}.zip`);
  zip(fullDir, fullZip);
  console.log(`full: ${fullZip} (${(fs.statSync(fullZip).size / 1024 / 1024).toFixed(1)} MB)`);
}
