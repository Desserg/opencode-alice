@echo off
chcp 65001 >nul
title Alice bridge
cd /d "%~dp0"

set "NODE=%~dp0runtime\node.exe"
if not exist "%NODE%" (
  where node >nul 2>nul
  if errorlevel 1 (
    echo [ERROR] Node.js not found.
    echo Use the full package with runtime\node.exe or install Node 20+.
    pause
    exit /b 1
  )
  set "NODE=node"
)

echo Starting Alice bridge...
echo A browser window should open in a few seconds.
echo Keep this window open. Press Ctrl+C to stop.
echo.
"%NODE%" alice-bridge\bridge.mjs
echo.
echo Bridge stopped. Code: %errorlevel%
pause
