@echo off
rem Builds the installer and the portable EXE in desktop\release.
rem Needs Node.js and Python 3.11. Set AI_BRIDGE_PYTHON to the full path of python.exe to choose one.
setlocal
cd /d "%~dp0desktop" || exit /b 1

where node >nul 2>nul || (echo Node.js was not found. Install it from https://nodejs.org/ & goto failed)
if not defined AI_BRIDGE_PYTHON for /f "delims=" %%P in ('py -3.11 -c "import sys; print(sys.executable)" 2^>nul') do set "AI_BRIDGE_PYTHON=%%P"
if not defined AI_BRIDGE_PYTHON set "AI_BRIDGE_PYTHON=python"
"%AI_BRIDGE_PYTHON%" -c "import sys; sys.exit(sys.version_info[:2] != (3, 11))" 2>nul || (echo Python 3.11 was not found. Install it, or set AI_BRIDGE_PYTHON. & goto failed)

if not exist node_modules (
  call npm ci || goto failed
)
call npm run build:win || goto failed
echo.
echo Done: %CD%\release
if not defined AI_BRIDGE_NO_PAUSE pause
exit /b 0

:failed
echo.
echo The build failed.
if not defined AI_BRIDGE_NO_PAUSE pause
exit /b 1
