========================================
  RepoHarbor
  Git Repository Mirror & Sync Tool
========================================

GETTING STARTED
---------------

1. Use the Start Menu shortcut or Desktop shortcut to launch RepoHarbor.
   (Or run: repoharbor-server.exe)

2. Open http://localhost:8427 in your browser.

3. Click "Add Dock" to select a local folder for mirroring.

4. Click "Add Repository" and paste Git repository URLs.

5. Click "Sync" on an item, review the preview, and confirm.

SYSTEM REQUIREMENTS
-------------------
- Windows 10 or later (64-bit)
- Git must be installed (https://git-scm.com/)
  Private repositories require existing Git authentication.

DATA LOCATION
-------------
- Database: %APPDATA%\repoharbor\repoharbor.db
- Cache:    %APPDATA%\repoharbor\cache\

PORT CONFIGURATION
------------------
The default port is 8427. To change the port:
1. Open RepoHarbor in your browser.
2. Go to Settings and modify the Listen Port.
3. Restart RepoHarbor for the change to take effect.

UNINSTALL
---------
- Use "Uninstall RepoHarbor" from Start Menu or Settings > Apps.
- You will be asked whether to delete user data (database and cache).

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
