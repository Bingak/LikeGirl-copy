@echo off
chcp 65001 >nul
cd /d "%~dp0\..\.."
where node >nul 2>nul
if errorlevel 1 (
  echo Need Node.js 22 or newer: https://nodejs.org/
  pause
  exit /b 1
)
node "scripts\one-click\lib\cloudflare-deploy.mjs"
echo.
pause
