@echo off
cd /d "%~dp0"
start "" /b powershell.exe -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0windows_tray\svitlo_tray.ps1"
