@echo off
chcp 65001 >nul 2>&1
cd /d "%~dp0"
echo.
echo  RepoHarbor is starting... / RepoHarbor 正在启动...
echo  Open http://localhost:8427 in your browser (or your custom port).
echo  请在浏览器中打开 http://localhost:8427（或您的自定义端口）。
echo  Closing this window will NOT stop the service.
echo  关闭此窗口不会停止服务。
echo  Use the tray icon to quit or press Ctrl+C in this window.
echo  使用系统托盘图标退出，或在此窗口中按 Ctrl+C。
echo.
start "" repoharbor-server.exe