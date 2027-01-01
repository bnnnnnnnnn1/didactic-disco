@echo off
setlocal
cd /d "%~dp0"
node -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
if errorlevel 1 (
  echo Install Node.js 24 or newer from https://nodejs.org and open this launcher again.
  pause
  exit /b 1
)
if not exist "node_modules\ws\package.json" (
  call npm ci
  if errorlevel 1 (
    echo Could not install the WebSocket dependency. Check your connection and try again.
    pause
    exit /b 1
  )
)
if not defined PORT set PORT=3000
echo Keep this window open while playing. Open http://localhost:%PORT% in your browser.
node server.js
if errorlevel 1 pause
