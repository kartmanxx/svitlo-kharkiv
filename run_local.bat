@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo [1/2] Обновление графиков и аварийных оповещений...
python scripts\update_schedule.py
echo [2/2] Запуск локального сервера на http://localhost:8765 ...
start "" "http://localhost:8765"
python -m http.server 8765
