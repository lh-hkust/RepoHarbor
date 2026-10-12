========================================
  RepoHarbor
  Git Repository Mirror & Sync Tool
  Git 仓库镜像与同步工具
========================================

GETTING STARTED / 快速开始
---------------------------

1. Use the Start Menu shortcut or Desktop shortcut to launch RepoHarbor.
   (Or run: repoharbor-server.exe)
   使用开始菜单快捷方式或桌面快捷方式启动 RepoHarbor。
   （或运行：repoharbor-server.exe）

2. Open http://localhost:8427 in your browser.
   在浏览器中打开 http://localhost:8427。

3. Click "Add Dock" to create a local dock for mirroring.
   点击"添加渡口"创建用于镜像的本地渡口。

4. Click "Add Repository" and paste Git repository URLs.
   点击"添加仓库"并粘贴 Git 仓库 URL。

5. Click "Sync" on an item, review the preview, and confirm.
   点击项目的"同步"，预览变更后确认。

SYSTEM REQUIREMENTS / 系统要求
------------------------------
- Windows 10 or later (64-bit) / Windows 10 或更高版本（64 位）
- Git must be installed (https://git-scm.com/)
  必须安装 Git（https://git-scm.com/）
  Private repositories require existing Git authentication.
  私有仓库需要现有的 Git 身份验证。

DATA LOCATION / 数据位置
-----------------------
- Database: %APPDATA%\repoharbor\repoharbor.db
  数据库：%APPDATA%\repoharbor\repoharbor.db
- Cache:    %APPDATA%\repoharbor\cache\
  缓存：   %APPDATA%\repoharbor\cache\

PORT CONFIGURATION / 端口配置
-----------------------------
The default port is 8427. To change the port:
默认端口为 8427。要更改端口：
1. Open RepoHarbor in your browser.
   在浏览器中打开 RepoHarbor。
2. Go to Settings and modify the Listen Port.
   进入设置并修改监听端口。
3. Restart RepoHarbor for the change to take effect.
   重启 RepoHarbor 使更改生效。

UNINSTALL / 卸载
----------------
- Use "Uninstall RepoHarbor" from Start Menu or Settings > Apps.
  从开始菜单或"设置 > 应用"中使用"卸载 RepoHarbor"。
- You will be asked whether to delete user data (database and cache).
  系统会询问是否删除用户数据（数据库和缓存）。

SUPPORT / 支持
--------------
- Documentation: https://github.com/nichuanfang/RepoHarbor
  文档：https://github.com/nichuanfang/RepoHarbor
- License: MIT
  许可证：MIT