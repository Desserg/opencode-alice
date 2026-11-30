@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "NODE=%~dp0runtime\node.exe"
if not exist "%NODE%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js не найден.
    echo Возьмите full-пакет с runtime\node.exe или установите Node 20+.
    pause
    exit /b 1
  )
  set "NODE=node"
)

"%NODE%" install.mjs %*
set "RC=%errorlevel%"
echo.
if not "%RC%"=="0" echo Установка завершилась с кодом %RC%.
pause
exit /b %RC%
