@echo off
rem Phone Dock companion launcher (Windows). Needs Node.js 18+.
cd /d "%~dp0desktop"
if not exist node_modules (
  echo Installing dependencies...
  call npm install --no-fund --no-audit || goto :err
)
node bin\phonedock.js %*
goto :eof
:err
echo.
echo Could not install dependencies. Is Node.js installed? https://nodejs.org
pause
