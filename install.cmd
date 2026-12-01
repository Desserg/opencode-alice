@echo off
chcp 65001 >nul
setlocal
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

"%NODE%" install.mjs %*
set "RC=%errorlevel%"
echo.
if not "%RC%"=="0" (
  echo Installation failed with code %RC%.
) else (
  echo Done.
)
pause
exit /b %RC%
