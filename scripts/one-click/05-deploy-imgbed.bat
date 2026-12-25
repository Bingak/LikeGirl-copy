@echo off
setlocal EnableExtensions
title LoveNest ImgBed One-Click Deploy

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..\..") do set "REPO_ROOT=%%~fI"
set "DEPLOYER=%REPO_ROOT%\scripts\one-click\lib\imgbed-deploy.mjs"

if not exist "%DEPLOYER%" (
  echo [ERROR] Deployer not found: %DEPLOYER%
  echo Keep the scripts\one-click directory structure intact.
  if not defined IMGBED_NO_PAUSE pause
  exit /b 1
)

set "NODE_EXE="
if defined IMGBED_NODE_EXE if exist "%IMGBED_NODE_EXE%" set "NODE_EXE=%IMGBED_NODE_EXE%"
if not defined NODE_EXE if exist "%REPO_ROOT%\runtime\node.exe" set "NODE_EXE=%REPO_ROOT%\runtime\node.exe"
if not defined NODE_EXE if exist "%REPO_ROOT%\runtime\node\node.exe" set "NODE_EXE=%REPO_ROOT%\runtime\node\node.exe"
if not defined NODE_EXE if exist "%REPO_ROOT%\tools\node\node.exe" set "NODE_EXE=%REPO_ROOT%\tools\node\node.exe"
if not defined NODE_EXE if exist "%SCRIPT_DIR%runtime\node.exe" set "NODE_EXE=%SCRIPT_DIR%runtime\node.exe"
if not defined NODE_EXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE (
  for /f "delims=" %%I in ('where node.exe 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%I"
)
if not defined NODE_EXE (
  echo [ERROR] Node.js was not found.
  echo Install Node.js 20 LTS or newer, then open a new terminal and run this script again.
  if not defined IMGBED_NO_PAUSE pause
  exit /b 1
)

"%NODE_EXE%" "%DEPLOYER%" %*
set "RC=%ERRORLEVEL%"
echo.
if not "%RC%"=="0" (
  echo Deployment did not finish. Read the reason and suggestion above, then run again to resume.
) else (
  echo Finished. Credentials are not written to the local progress file.
)
if not defined IMGBED_NO_PAUSE (
  echo.
  pause
)
endlocal & exit /b %RC%
