@echo off
setlocal
chcp 65001 >nul
rem LikeGirl one-click toolkit - 04: unified entry. Runs 01 deploy first (waits for exit), then builds the APK.
rem The only pause for the whole flow is at the end of this file. Extra args: --apk <path> --out <dir> --tools <dir>
cd /d "%~dp0..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Please install Node.js 22 or newer and retry.
  echo.
  pause
  exit /b 1
)

node "scripts\one-click\one-click.mjs" %*
set "EXITCODE=%ERRORLEVEL%"
echo.
if not "%EXITCODE%"=="0" (
  echo [ERROR] One-click flow did not finish successfully ^(exit code %EXITCODE%^). See messages above.
) else (
  echo [OK] One-click flow completed: website deployed and APK built.
)
echo.
pause
endlocal & exit /b %EXITCODE%
