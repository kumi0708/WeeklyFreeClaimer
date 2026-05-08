@echo off
setlocal
cd /d "%~dp0"

echo Weekly Free Claimer setup
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed or is not in PATH.
  echo.
  echo Please install Node.js LTS from:
  echo https://nodejs.org/
  echo.
  pause
  exit /b 1
)

where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo npm.cmd was not found. Reinstall Node.js LTS and enable npm.
  pause
  exit /b 1
)

echo Node version:
node --version
echo.

echo Installing npm dependencies...
call npm.cmd install
if errorlevel 1 (
  echo.
  echo npm install failed.
  pause
  exit /b 1
)

echo.
echo Installing Playwright Chromium...
call npx.cmd playwright install chromium
if errorlevel 1 (
  echo.
  echo Playwright browser install failed.
  pause
  exit /b 1
)

echo.
echo Setup completed.
echo Run FreeGameClaimer.bat to start the app.
echo.
pause
endlocal
