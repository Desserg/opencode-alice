import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { stateDir } from "./config.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class QueueFullError extends Error {
  constructor() {
    super("Очередь запросов к Алисе переполнена");
    this.name = "QueueFullError";
  }
}

export function ensureStateDir(dir = stateDir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

export function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
  fs.renameSync(tmp, file);
}

/** Строго последовательная очередь: Алиса не любит параллельные запросы. */
export class SerialQueue {
  constructor(maxPending = 10) {
    this.maxPending = maxPending;
    this.pending = 0;
    this.running = false;
    this.tail = Promise.resolve();
  }

  get depth() {
    return this.pending;
  }

  run(task) {
    if (this.pending >= this.maxPending) return Promise.reject(new QueueFullError());
    this.pending += 1;
    const runPromise = this.tail.then(async () => {
      this.pending -= 1;
      this.running = true;
      try {
        return await task();
      } finally {
        this.running = false;
      }
    });
    this.tail = runPromise.catch(() => {});
    return runPromise;
  }
}

export class RateLimiter {
  constructor(minIntervalMs) {
    this.minIntervalMs = Math.max(0, Number(minIntervalMs) || 0);
    this.nextAt = 0;
  }

  async wait() {
    const now = Date.now();
    const at = Math.max(now, this.nextAt);
    this.nextAt = at + this.minIntervalMs;
    if (at > now) await sleep(at - now);
  }
}

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

export class DailyCounter {
  constructor(max, file = path.join(stateDir, "usage.json")) {
    this.max = Math.max(1, Number(max) || 200);
    this.file = file;
    const saved = readJson(file, null);
    this.state = saved && saved.date === todayKey() ? saved : { date: todayKey(), count: 0 };
  }

  #roll() {
    const key = todayKey();
    if (this.state.date !== key) {
      this.state = { date: key, count: 0 };
      writeJson(this.file, this.state);
    }
  }

  get used() {
    this.#roll();
    return this.state.count;
  }

  get remaining() {
    return Math.max(0, this.max - this.used);
  }

  canUse() {
    return this.remaining > 0;
  }

  inc() {
    this.#roll();
    this.state.count += 1;
    writeJson(this.file, this.state);
  }
}

export class AnswerCache {
  constructor(cfg, file = path.join(stateDir, "cache.json")) {
    this.cfg = cfg;
    this.file = file;
    this.entries = readJson(this.file, {}) || {};
  }

  static key(question) {
    const normalized = String(question).trim().replace(/\s+/g, " ").toLowerCase();
    return crypto.createHash("sha256").update(normalized).digest("hex");
  }

  get(question) {
    if (!this.cfg.enabled) return null;
    const e = this.entries[AnswerCache.key(question)];
    if (!e) return null;
    if (Date.now() - e.ts > this.cfg.ttlMs) {
      delete this.entries[AnswerCache.key(question)];
      return null;
    }
    e.hits = (e.hits || 0) + 1;
    this.save();
    return { answer: e.answer, ts: e.ts, hits: e.hits };
  }

  set(question, answer) {
    if (!this.cfg.enabled) return;
    const k = AnswerCache.key(question);
    this.entries[k] = { question: String(question).slice(0, 200), answer, ts: Date.now(), hits: 0 };
    this.#prune();
    this.save();
  }

  #prune() {
    const now = Date.now();
    for (const [k, e] of Object.entries(this.entries)) {
      if (now - e.ts > this.cfg.ttlMs) delete this.entries[k];
    }
    const keys = Object.keys(this.entries);
    if (keys.length > this.cfg.maxEntries) {
      keys
        .sort((a, b) => (this.entries[a].ts || 0) - (this.entries[b].ts || 0))
        .slice(0, keys.length - this.cfg.maxEntries)
        .forEach((k) => delete this.entries[k]);
    }
  }

  save() {
    try {
      writeJson(this.file, this.entries);
    } catch {
      /* кэш не критичен */
    }
  }

  get size() {
    return Object.keys(this.entries).length;
  }
}
