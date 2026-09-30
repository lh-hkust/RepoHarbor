@echo off
cd /d "%~dp0"
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:8427 in your browser (or your custom port).
echo  Close this window will NOT stop the service.
echo  Use the tray icon to quit or press Ctrl+C in this window.
echo.
start "" repoharbor-server.exe
