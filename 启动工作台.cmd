@echo off
setlocal
cd /d "%~dp0"
set "WORKBENCH_TOOLS_DIR=%CD%\.local\bin"
if exist "release\win-unpacked\Agent Workbench.exe" (
  start "" "release\win-unpacked\Agent Workbench.exe"
  exit /b 0
)
echo Build the application first with pnpm package:win.
pause
