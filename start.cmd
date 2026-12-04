@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ============================================
echo  Chuanshu local book workbench
echo  http://127.0.0.1:5180
echo  Close this window to stop the server.
echo ============================================
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo [!] Node.js not found. Install Node 22.13 or newer first.
  echo     https://nodejs.org
  pause
  exit /b 1
)
start "" http://127.0.0.1:5180
node server.mjs
pause
