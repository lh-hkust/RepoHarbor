@echo off
cd /d "%~dp0"
start "" powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe --port 8080"
