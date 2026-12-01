import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const bridgeDir = path.dirname(fileURLToPath(import.meta.url));
export const projectDir = path.resolve(bridgeDir, "..");
export const stateDir = path.join(bridgeDir, "state");

export const DEFAULT_CONFIG = {
  bind: "127.0.0.1",
  port: 8765,
  // Если задать непустой токен, все запросы к bridge должны нести Authorization: Bearer <token>.
  apiToken: "",
  // Пусто = alice-bridge/state. В тестах переопределяется во временную папку.
  stateDir: "",
  aliceUrl: "https://alice.yandex.ru/",
  browser: {
    // Пусто = найти Chrome/Edge автоматически.
    executablePath: "",
    // Открывать окно браузера сразу при старте моста.
    openOnStart: true,
    headless: false,
    width: 1280,
    height: 900,
    userDataDir: "",
    lang: "ru-RU",
    extraArgs: []
  },
  timing: {
    answerTimeoutMs: 120000,
    stableMs: 2000,
    pollMs: 700,
    // Минимальный интервал между отправками в Алису (анти-флуд).
    minIntervalMs: 8000,
    pageLoadTimeoutMs: 45000
  },
  limits: {
    dailyMax: 200,
    maxQueue: 10
  },
  cache: {
    enabled: true,
    ttlMs: 86400000,
    maxEntries: 300
  },
  answer: {
    maxChars: 4000,
    minChars: 1
  },
  selectors: {
    input: [
      "textarea",
      "[contenteditable='true']",
      "[role='textbox']",
      "input[type='text']"
    ],
    message: [
      "[data-message-author-role]",
      "[data-testid*='message' i]",
      "[class*='message' i]",
      "[class*='Message']",
      "article"
    ],
    send: [
      "button[type='submit']",
      "[data-testid*='send' i]",
      "button[aria-label*='Отправить' i]",
      "button[aria-label*='Send' i]",
      "[class*='send' i]"
    ],
    stop: [
      "button[aria-label='Остановить']",
      "button[aria-label='Stop']",
      "[data-testid='stop-generating']"
    ],
    captcha: [
      "iframe[src*='captcha' i]",
      ".SmartCaptcha",
      "[class*='captcha' i]",
      "[id*='captcha' i]"
    ]
  },
  log: {
    level: "info"
  }
};

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

export function mergeDeep(base, extra) {
  if (!isPlainObject(extra)) return extra === undefined ? base : extra;
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra)) {
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? mergeDeep(out[k], v) : v;
  }
  return out;
}

function readJsonIfExists(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (err) {
    if (err && err.code === "ENOENT") return null;
    throw new Error(`Не удалось прочитать ${file}: ${err.message}`);
  }
}

export function loadConfig(overrides = {}, configFile = path.join(bridgeDir, "config.json")) {
  let cfg = mergeDeep(DEFAULT_CONFIG, {});
  const fileCfg = readJsonIfExists(configFile);
  if (fileCfg) cfg = mergeDeep(cfg, fileCfg);
  cfg = mergeDeep(cfg, overrides);

  if (!cfg.browser.userDataDir) cfg.browser.userDataDir = path.join(bridgeDir, "profile");
  if (!path.isAbsolute(cfg.browser.userDataDir)) {
    cfg.browser.userDataDir = path.resolve(projectDir, cfg.browser.userDataDir);
  }
  if (!cfg.stateDir) cfg.stateDir = stateDir;
  else if (!path.isAbsolute(cfg.stateDir)) cfg.stateDir = path.resolve(projectDir, cfg.stateDir);
  cfg.port = Number(process.env.ALICE_BRIDGE_PORT || cfg.port);
  cfg.apiToken = process.env.ALICE_BRIDGE_TOKEN || cfg.apiToken || "";
  cfg.bind = process.env.ALICE_BRIDGE_BIND || cfg.bind;
  return cfg;
}

export function makeLogger(level = "info") {
  const rank = { debug: 10, info: 20, warn: 30, error: 40 };
  const min = rank[level] ?? 20;
  const emit = (lvl, msg, extra) => {
    if ((rank[lvl] ?? 20) < min) return;
    const line = `[${new Date().toISOString()}] ${lvl.toUpperCase()} ${msg}`;
    // stdout у MCP занят JSON-RPC, поэтому все логи только в stderr.
    console.error(extra === undefined ? line : `${line} ${JSON.stringify(extra)}`);
  };
  return {
    debug: (m, e) => emit("debug", m, e),
    info: (m, e) => emit("info", m, e),
    warn: (m, e) => emit("warn", m, e),
    error: (m, e) => emit("error", m, e)
  };
}
