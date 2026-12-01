import http from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig, makeLogger } from "./config.mjs";
import { AliceBrowser } from "./browser.mjs";
import {
  AnswerCache,
  DailyCounter,
  QueueFullError,
  RateLimiter,
  SerialQueue,
  ensureStateDir
} from "./store.mjs";

const VERSION = "0.1.1";

function sendJson(res, code, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(code, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store"
  });
  res.end(body);
}

async function readJsonBody(req, limit = 1_000_000) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("Слишком большое тело запроса"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (err) {
        reject(new Error(`Некорректный JSON: ${err.message}`));
      }
    });
    req.on("error", reject);
  });
}

const clamp = (v, min, max, def) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
};

export function createBridge(overrides = {}) {
  const cfg = loadConfig(overrides);
  const log = makeLogger(cfg.log.level);
  ensureStateDir(cfg.stateDir);

  const browser = new AliceBrowser(cfg, log);
  const queue = new SerialQueue(cfg.limits.maxQueue);
  const limiter = new RateLimiter(cfg.timing.minIntervalMs);
  const daily = new DailyCounter(cfg.limits.dailyMax, path.join(cfg.stateDir, "usage.json"));
  const cache = new AnswerCache(cfg.cache, path.join(cfg.stateDir, "cache.json"));
  let lastAsk = null;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    const route = `${req.method} ${url.pathname}`;

    if (cfg.apiToken) {
      const auth = req.headers.authorization || "";
      if (auth !== `Bearer ${cfg.apiToken}`) {
        return sendJson(res, 401, { status: "unauthorized", detail: "Нужен Authorization: Bearer <ALICE_BRIDGE_TOKEN>" });
      }
    }

    try {
      if (route === "GET /health") {
        return sendJson(res, 200, {
          ok: true,
          version: VERSION,
          browser: browser.status(),
          queue: { depth: queue.depth, running: queue.running, maxPending: cfg.limits.maxQueue },
          limits: { dailyMax: daily.max, used: daily.used, remaining: daily.remaining, minIntervalMs: cfg.timing.minIntervalMs },
          cache: { enabled: cfg.cache.enabled, size: cache.size },
          lastAsk,
          aliceUrl: cfg.aliceUrl
        });
      }

      if (route === "POST /ask") {
        const body = await readJsonBody(req);
        const question = typeof body.question === "string" ? body.question.trim() : "";
        if (!question) return sendJson(res, 400, { status: "bad_request", detail: "Поле question обязательно" });
        if (question.length > 4000) return sendJson(res, 400, { status: "bad_request", detail: "question длиннее 4000 символов" });

        const fresh = body.fresh === true;
        const timeoutMs = clamp(body.timeout_ms, 15000, 300000, cfg.timing.answerTimeoutMs);
        const maxChars = clamp(body.max_chars, 200, 12000, cfg.answer.maxChars);

        if (!fresh) {
          const hit = cache.get(question);
          if (hit) {
            const payload = { status: "ok", answer: hit.answer, cached: true, took_ms: 0, cache_age_ms: Date.now() - hit.ts };
            lastAsk = { ...payload, question: question.slice(0, 160), at: new Date().toISOString() };
            return sendJson(res, 200, payload);
          }
        }

        if (!daily.canUse()) {
          return sendJson(res, 429, {
            status: "daily_limit",
            detail: `Дневной лимит ${daily.max} запросов исчерпан. Сбросится в 00:00 UTC.`,
            used: daily.used
          });
        }

        const started = Date.now();
        let result;
        try {
          result = await queue.run(async () => {
            if (!daily.canUse()) throw new Error("daily_limit");
            await limiter.wait();
            daily.inc();
            return browser.ask(question, { timeoutMs, maxChars });
          });
        } catch (err) {
          if (err instanceof QueueFullError) {
            return sendJson(res, 429, { status: "queue_full", detail: err.message, queue: queue.depth });
          }
          if (err.message === "daily_limit") {
            return sendJson(res, 429, { status: "daily_limit", detail: "Дневной лимит исчерпан", used: daily.used });
          }
          throw err;
        }

        if (result.status === "ok" && result.answer) cache.set(question, result.answer);
        const payload = {
          ...result,
          cached: false,
          queue_depth: queue.depth,
          day_used: daily.used,
          day_remaining: daily.remaining
        };
        lastAsk = { ...payload, question: question.slice(0, 160), at: new Date().toISOString(), elapsed_ms: Date.now() - started };
        log.info(`ask -> ${payload.status}`, { tookMs: payload.took_ms, len: payload.answer?.length || 0, remaining: daily.remaining });
        return sendJson(res, 200, payload);
      }

      if (route === "POST /new-chat" || route === "POST /reset") {
        const result = await queue.run(() => browser.newChat());
        return sendJson(res, 200, { status: "ok", ...result });
      }

      if (route === "POST /calibrate") {
        const result = await queue.run(() => browser.calibrate());
        return sendJson(res, 200, { status: "ok", ...result });
      }

      if (route === "POST /open") {
        const result = await queue.run(() => openBrowser());
        return sendJson(res, 200, { status: "ok", ...result });
      }

      if (route === "POST /shutdown") {
        sendJson(res, 200, { status: "ok" });
        setTimeout(() => shutdown("http"), 100);
        return;
      }

      return sendJson(res, 404, { status: "not_found", route });
    } catch (err) {
      log.error(`Ошибка ${route}: ${err.message}`);
      return sendJson(res, 500, { status: "error", detail: err.message, route });
    }
  });

  let shuttingDown = false;
  async function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info(`Останавливаюсь (${reason})`);
    await new Promise((resolve) => server.close(resolve));
    await browser.close();
  }

  async function openBrowser() {
    await browser.ensureAlice();
    await browser.focus();
    const url = await browser.eval("location.href").catch(() => "");
    return { url, browser: browser.status() };
  }

  return {
    cfg,
    log,
    browser,
    server,
    queue,
    daily,
    cache,
    openBrowser,
    async listen() {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(cfg.port, cfg.bind, resolve);
      });
      const addr = server.address();
      const url = `http://${cfg.bind}:${addr.port}`;
      const shouldOpen = cfg.browser.openOnStart !== false && process.env.ALICE_NO_OPEN !== "1";
      if (shouldOpen) {
        queue
          .run(() => openBrowser())
          .then(() => log.info("Окно браузера открыто. При необходимости войдите в Яндекс ID — сессия сохранится."))
          .catch((err) =>
            log.warn(`Не удалось открыть браузер: ${err.message}. Запустите open-alice.cmd или укажите путь в alice-bridge/config.json -> browser.executablePath.`)
          );
      }
      return { port: addr.port, url };
    },
    async close() {
      await shutdown("close()");
    },
    shutdown
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const bridge = createBridge();
  const info = await bridge.listen();
  bridge.log.info(`Alice bridge ${VERSION} слушает ${info.url}`);
  bridge.log.info("Первый запуск: войдите в Яндекс ID в открывшемся окне. Сессия сохранится в профиле.");
  process.on("SIGINT", () => bridge.shutdown("SIGINT").then(() => process.exit(0)));
  process.on("SIGTERM", () => bridge.shutdown("SIGTERM").then(() => process.exit(0)));
}
