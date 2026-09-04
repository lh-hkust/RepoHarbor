========================================
  RepoHarbor
  GitHub Repository Mirror Tool
========================================

GETTING STARTED
---------------

1. Use the Start Menu shortcut or Desktop shortcut to launch RepoHarbor.
   (Or run: repoharbor-server.exe)

2. Open http://localhost:8080 in your browser.

3. Click "Add Root" to select a local folder for mirroring.

4. Click "Add Sources" and paste GitHub repository URLs.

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
-----------------
- Default Listen Port: 8080 (configured in %APPDATA%\repoharbor\config.toml)
- To change the port, edit the config.toml file and modify the port value.
- Restart RepoHarbor for the new port to take effect.

UNINSTALL
---------
- Use "Uninstall RepoHarbor" from Start Menu or Settings > Apps.
- You will be asked whether to delete user data (database and cache).

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
