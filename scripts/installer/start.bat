@echo off
cd /d "%~dp0"
start /b powershell -WindowStyle Hidden -Command ".\repoharbor-server.exe --port 8080"
