@echo off
title SAARTHI demo server - keep this window open
cd /d "%~dp0"
echo Starting SAARTHI on http://localhost:8766 ...
echo Keep this window open during the demo. Close it to stop.
rem after 3 seconds, open the login page in three tabs: controller, police, citizen
start "" /min powershell -NoProfile -Command "Start-Sleep 3; 1..3 | ForEach-Object { Start-Process 'http://localhost:8766/' }"
python tools\serve.py 8766
pause
