import test from "node:test";
import assert from "node:assert/strict";
import { cleanAnswer } from "../alice-bridge/browser.mjs";

test("убирает UI-мусор из ответа с кодом", () => {
  const raw = [
    "python",
    "Переносить",
    "Свернуть",
    "Копировать",
    "def f():",
    "    return 1",
    "Хороший ответ",
    "Плохой ответ",
    "Источники"
  ].join("\n");
  const out = cleanAnswer(raw, "напиши код", 4000);
  assert.equal(out, "python\ndef f():\n    return 1");
});

test("не возвращает эхо вопроса", () => {
  assert.equal(cleanAnswer("привет", "привет", 4000), "");
});

test("обрезает длинный ответ", () => {
  const out = cleanAnswer("x".repeat(50), "q", 10);
  assert.match(out, /^x{10}\n…\[обрезано до 10 символов\]$/);
});
