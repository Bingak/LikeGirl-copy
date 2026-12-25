@echo off
setlocal
chcp 65001 >nul
rem LikeGirl one-click toolkit - 02: build the Android APK only (website must already be deployed).
rem Domain priority: --domain argument > host in .likegirl-deploy.json > interactive prompt.
rem Optional passthrough arguments: --apk <base.apk> --out <dir> --tools <dir>
cd /d "%~dp0..\.."

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Please install Node.js 22 or newer and retry.
  echo.
  pause
  exit /b 1
)

node "scripts\one-click\lib\apk-build.mjs" %*
set "EXITCODE=%ERRORLEVEL%"
if not "%EXITCODE%"=="0" (
  echo.
  echo [ERROR] APK build failed with exit code %EXITCODE%. See the messages above.
  echo.
  pause
  exit /b %EXITCODE%
)

echo.
echo APK build completed. The output path is shown in the build summary above.
echo.
pause
endlocal
