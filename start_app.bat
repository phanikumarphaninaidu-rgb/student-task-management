@echo off
title Smart Student Task Manager - Flask Server
cd /d "%~dp0backend"

if not exist ".venv\Scripts\python.exe" (
    echo Creating Python virtual environment...
    python -m venv .venv
    ".venv\Scripts\pip.exe" install -r requirements.txt
)

echo Starting Smart Student Task Manager at http://127.0.0.1:5000 ...
start "" http://127.0.0.1:5000
".venv\Scripts\python.exe" -c "from app import app; app.run(host='127.0.0.1', port=5000, debug=False)"
pause
