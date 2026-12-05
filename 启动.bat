@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Douyin Studio

echo ==========================================
echo   Douyin Studio  -  Local Workbench
echo ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [X] Node.js not found.
  echo     Please install Node.js 18+ from https://nodejs.org
  echo     Then run this file again.
  echo.
  pause
  exit /b 1
)

if not exist node_modules (
  echo [1/2] Installing dependencies, first run may take 1-3 minutes...
  call npm install --registry=https://registry.npmmirror.com --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo [X] npm install failed. Check your network and retry.
    pause
    exit /b 1
  )
) else (
  echo [1/2] Dependencies already installed.
)

echo [2/2] Starting server at http://127.0.0.1:8787
echo.
echo   Keep this window OPEN while using the workbench.
echo   Press Ctrl+C to stop.
echo.

start "" http://127.0.0.1:8787
node server/index.js

echo.
echo Server stopped.
pause
