@echo off
setlocal
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  echo Python was not found. Install Python 3.9 or newer and try again.
  pause
  exit /b 1
)
python --version
python server.py
if errorlevel 1 (
  echo.
  echo VOXEL could not start. Check the message above.
  pause
)
endlocal
