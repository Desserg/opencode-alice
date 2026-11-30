@echo off
chcp 65001 >nul
title Alice bridge
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js не найден в PATH. Нужен Node 20+.
  pause
  exit /b 1
)
node alice-bridge\bridge.mjs
echo.
echo Мост остановлен. Код выхода: %errorlevel%
pause
