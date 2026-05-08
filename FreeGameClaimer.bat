@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or is not in PATH.
  echo Install Node.js, then run this file again.
  pause
  exit /b 1
)

if not exist "node_modules\playwright\package.json" (
  echo Installing npm dependencies...
  call npm.cmd install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

node free-game-claimer.mjs --menu
node free-game-claimer.mjs --close-remote-chrome >nul 2>nul
echo.
pause
endlocal
