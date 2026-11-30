import { EventEmitter } from "node:events";

/**
 * Минимальный клиент Chrome DevTools Protocol поверх --remote-debugging-pipe.
 * Сообщения — JSON, разделённые нулевым байтом. Без npm-зависимостей.
 */
export class CDP extends EventEmitter {
  #child;
  #buffer = "";
  #nextId = 0;
  #pending = new Map();
  #closed = false;

  constructor(child) {
    super();
    this.#child = child;
    const out = child.stdio[4];
    if (!out) throw new Error("Нет pipe для чтения CDP (fd 4)");
    out.setEncoding("utf8");
    out.on("data", (chunk) => this.#onData(chunk));
    child.on("exit", (code, signal) => {
      this.#closed = true;
      const err = new Error(`Браузер завершился (code=${code ?? "?"}, signal=${signal ?? "?"})`);
      for (const [, p] of this.#pending) p.reject(err);
      this.#pending.clear();
      this.emit("exit", code, signal);
    });
    child.on("error", (err) => this.emit("error", err));
  }

  get closed() {
    return this.#closed;
  }

  #onData(chunk) {
    this.#buffer += chunk;
    let idx;
    while ((idx = this.#buffer.indexOf("\0")) >= 0) {
      const raw = this.#buffer.slice(0, idx);
      this.#buffer = this.#buffer.slice(idx + 1);
      if (!raw) continue;
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        continue;
      }
      if (msg.id !== undefined && this.#pending.has(msg.id)) {
        const p = this.#pending.get(msg.id);
        this.#pending.delete(msg.id);
        if (msg.error) {
          p.reject(new Error(`${msg.error.message || "CDP error"}${msg.error.data ? `: ${msg.error.data}` : ""}`));
        } else {
          p.resolve(msg.result);
        }
      } else {
        this.emit("event", msg);
      }
    }
  }

  send(method, params = {}, sessionId, timeoutMs = 60000) {
    if (this.#closed) return Promise.reject(new Error("CDP-соединение закрыто"));
    const id = ++this.#nextId;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    try {
      this.#child.stdio[3].write(JSON.stringify(payload) + "\0");
    } catch (err) {
      return Promise.reject(err);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.#pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        }
      });
    });
  }

  close() {
    try {
      this.#child.kill();
    } catch {
      /* ignore */
    }
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
