@echo off
cd /d "%~dp0"
if not exist .venv\Scripts\python.exe (
    echo Install the Silica project environment first or download the runner from Hardware.
    pause
    exit /b 1
)
.venv\Scripts\python.exe -m backend.runner
if errorlevel 1 pause
