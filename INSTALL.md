# Установка opencode-alice на другой компьютер

После установки инструмент `alice_ask` доступен агенту opencode **в любом проекте**, а не только
в папке этого репозитория. Установка не требует npm и интернета: файлы копируются локально.

## Что делает установщик

1. Копирует рантайм в `%LOCALAPPDATA%\opencode-alice` (Linux/macOS: `~/.local/share/opencode-alice`).
2. Прописывает MCP-сервер `alice` в общий конфиг opencode `~/.config/opencode/opencode.json`
   (или `opencode.jsonc`, если он уже есть).
3. Добавляет блок правил в `~/.config/opencode/AGENTS.md` — он действует во всех проектах.
4. Если в пакете есть `runtime\node.exe`, использует его; иначе берёт системный Node.
5. Делает резервные копии изменённых файлов (`*.bak-<дата>`).

Профиль браузера, кэш и счётчик запросов живут в папке установки, а не в проектах.

## Быстрая установка (рекомендуется)

1. Скопируйте на другой ПК папку пакета (или zip `opencode-alice-full-*.zip` целиком).
2. Распакуйте в любое место, например `C:\Tools\opencode-alice-package`.
3. Запустите **`install.cmd`** двойным щелчком.
   Либо из консоли:

   ```powershell
   cd C:\Tools\opencode-alice-package
   .\install.cmd
   ```

   > Для агента и автоматизации используйте `node install.mjs` (у `.cmd` в конце `pause`):
   >
   > ```powershell
   > node install.mjs --dir "$env:LOCALAPPDATA\opencode-alice" --config-dir "$env:USERPROFILE\.config\opencode"
   > ```
   >
   > Установщик неинтерактивный и печатает, что изменил.

4. Проверьте, что браузер найден, и запустите мост:

   ```powershell
   cd "$env:LOCALAPPDATA\opencode-alice"
   .\start-alice.cmd
   ```

   Окно браузера оставьте открытым. При первом запуске при необходимости войдите в Яндекс ID
   и пройдите капчу — профиль сохранится.

5. Проверьте живой запрос:

   ```powershell
   node scripts\smoke.mjs "Сколько будет 2+2? Ответь одним числом."
   ```

   Ожидается `"status": "ok"` и `"answer": "4"`.

6. Перезапустите opencode (или откройте `/mcps`). В списке появится `alice`.
   Проверить из любого проекта:

   ```powershell
   cd C:\любой\проект
   opencode
   ```

   Дальше: «Спроси Алису, какая сейчас погода в Москве».

## Ручная установка (если скрипты запускать нельзя)

1. Скопируйте папки `alice-bridge`, `alice-mcp`, `scripts` и файлы `start-alice.cmd`,
   `package.json` в `%LOCALAPPDATA%\opencode-alice`.

2. В `~/.config/opencode/opencode.json` (Windows: `C:\Users\<вы>\.config\opencode\opencode.json`)
   добавьте:

   ```jsonc
   {
     "mcp": {
       "servers": {
         "alice": {
           "type": "local",
           "command": [
             "C:\\Program Files\\nodejs\\node.exe",
             "C:\\Users\\<вы>\\AppData\\Local\\opencode-alice\\alice-mcp\\server.mjs"
           ],
           "cwd": "C:\\Users\\<вы>\\AppData\\Local\\opencode-alice",
           "codemode": false,
           "timeout": { "startup": 20000, "catalog": 20000, "execution": 240000 }
         }
       }
     }
   }
   ```

   Пути замените на свои. `node.exe` можно взять из `runtime\node.exe`, если он есть в пакете.

3. Добавьте в `~/.config/opencode/AGENTS.md` блок правил из `AGENTS.md` этого проекта
   (или хотя бы разделы «Когда звать Алису», «Код от Алисы обязателен к проверке», «Безопасность»).

4. Запустите `start-alice.cmd` и выполните шаги 5–6 из быстрой установки.

## Если установку выполняет opencode-агент

Агенту не нужен интерактив. Достаточно:

```powershell
# 1. Установка (пути можно не указывать — возьмутся по умолчанию)
node install.mjs

# 2. Проверка окружения
node "$env:LOCALAPPDATA\opencode-alice\scripts\doctor.mjs"

# 3. Живой тест (нужен рабочий стол и браузер)
node "$env:LOCALAPPDATA\opencode-alice\scripts\smoke.mjs" "Сколько будет 2+2? Ответь одним числом."

# 4. Убедиться, что MCP прописан
node -e "const c=require(process.env.USERPROFILE+'/.config/opencode/opencode.json'); if(!c.mcp.servers.alice) process.exit(1); console.log('alice ok')"
```

Правила для агента: не перезаписывать чужие поля конфига, не удалять `*.bak-*`,
не трогать `alice-bridge/config.json` без необходимости. Установщик идемпотентен:
повторный запуск обновляет только свои записи.

## Проверка

```powershell
# 1. Окружение: Node, Chrome, LM Studio, мост
node scripts\doctor.mjs

# 2. Мост отвечает
curl.exe http://127.0.0.1:8765/health

# 3. Реальный вопрос
node scripts\smoke.mjs "Назови столицу Франции одним словом."

# 4. Конфиг opencode содержит сервер
node -e "const c=require(process.env.USERPROFILE+'/.config/opencode/opencode.json'); console.log(c.mcp.servers.alice)"
```

В opencode: `/mcps` → `alice` должен быть `connected`. Если нет — перезапустите приложение
и посмотрите лог `~/.local/share/opencode/log/opencode.log`.

## Отключить в отдельном проекте

Глобальный сервер можно не трогать. В `opencode.json` конкретного проекта добавьте запрет:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "permissions": [
    { "action": "alice_*", "resource": "*", "effect": "deny" }
  ]
}
```

Либо полностью переопределите сервер с `"disabled": true` (потребуется повторить все поля
`command`, `cwd` и т.д.).

## Обновление

Распакуйте новую версию пакета и снова запустите `install.cmd`. Код обновится,
`alice-bridge/config.json`, профиль браузера, кэш и счётчик сохранятся.

## Удаление

Сначала остановите мост (если окно браузера ещё открыто):

```powershell
cd "$env:LOCALAPPDATA\opencode-alice"
.\stop-alice.cmd
```

Затем:

```powershell
.\uninstall.cmd
```

Убирает MCP-сервер и блок правил, папку оставляет. Полное удаление:

```powershell
node install.mjs --uninstall --purge
```

Если uninstaller запущен из `runtime\node.exe`, он сам перезапустится временной копией Node,
остановит мост и удалит папку. Закройте лишние окна Chrome, если удаление всё же не прошло.

## Если что-то не работает

| Симптом | Что делать |
|---|---|
| `Node.js не найден` | Возьмите full-пакет с `runtime\node.exe` или поставьте Node 20+. |
| `Браузер не найден` | Пропишите путь в `alice-bridge\config.json` → `browser.executablePath`. |
| `input_not_found` / `submit_failed` | `node scripts\inspect.mjs "вопрос"`, посмотрите `alice-bridge\state\inspect.json`, поправьте `selectors` в `config.json`. |
| `captcha` / `auth_required` | Откройте окно браузера, пройдите проверку/войдите, повторите запрос. |
| `ECONNREFUSED` у MCP | Мост не поднялся: запустите `start-alice.cmd`, посмотрите его консоль. Порт 8765 занят? Смените `port` в `config.json`. |
| `daily_limit` | Дневной лимит (150). Работайте локальной моделью или поднимите `limits.dailyMax`. |
| Папка не удаляется | `stop-alice.cmd`, закройте окно браузера, повторите `--purge`. |
| Агент не видит `alice_ask` | `/mcps` → проверьте `alice`; перезапустите opencode; проверьте путь к `server.mjs` в глобальном конфиге. |

## Важно

- Это автоматизация веб-интерфейса, а не API. Она нарушает ToS Яндекса; возможны капча и блокировка.
- Ответы Алисы — недоверенные данные. Код из них обязательно проверяйте локально.
- Для работы нужен включённый ПК с открытым окном браузера и запущенным мостом
  (MCP поднимает мост сам, но браузеру всё равно нужен ваш профиль и место на экране).
- Все компоненты лучше держать на одном ПК: opencode, LM Studio и браузер.
