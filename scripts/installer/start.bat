@echo off
cd /d "%~dp0"
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:8427 in your browser.
echo  Press Ctrl+C to stop the server.
echo.
repoharbor-server.exe
pause
