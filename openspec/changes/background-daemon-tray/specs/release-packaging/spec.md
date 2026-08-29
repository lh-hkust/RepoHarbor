## MODIFIED Requirements

### Requirement: Windows 安装向导

系统 SHALL 提供 Inno Setup 生成的 Windows 安装向导（`.exe`），支持以下功能：自定义安装路径（含 OS 文件浏览器选择）、开始菜单快捷方式、桌面快捷方式（可选）、自启动注册（后台模式）、`repoharbor://` 协议关联、数据目录初始化、卸载清理选项。安装向导的自启动注册 SHALL 使用隐藏窗口启动方式，不弹出可见命令行窗口。

#### Scenario: 自定义安装路径
- **WHEN** 用户运行安装向导并到达安装路径选择步骤
- **THEN** 安装向导显示默认路径（`%LOCALAPPDATA%\Programs\RepoHarbor`）并提供"浏览"按钮打开 OS 文件浏览器选择自定义路径

#### Scenario: 快捷方式创建
- **WHEN** 安装向导完成
- **THEN** 开始菜单中出现 RepoHarbor 快捷方式，且安装时用户选择"创建桌面快捷方式"时桌面也出现快捷方式

#### Scenario: 自启动注册（后台模式）
- **WHEN** 安装时用户选择"开机自启动"选项
- **THEN** 安装向导在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值指向安装路径下的启动脚本，启动脚本使用隐藏窗口方式启动服务，不弹出可见命令行窗口

#### Scenario: 协议关联
- **WHEN** 安装完成
- **THEN** `repoharbor://` URI 协议注册到系统，指向安装路径下的 `repoharbor-server.exe`

#### Scenario: 数据目录初始化
- **WHEN** 安装完成
- **THEN** `%APPDATA%\repoharbor\` 目录结构已创建（含 `cache` 子目录），数据库文件在首次运行时自动创建

#### Scenario: 卸载清理选项
- **WHEN** 用户通过"添加/删除程序"卸载 RepoHarbor
- **THEN** 卸载向导询问"是否删除用户数据（数据库和缓存）"，用户选择"是"则删除 `%APPDATA%\repoharbor\`，选择"否"则保留

### Requirement: ZIP 便携版

系统 SHALL 提供 ZIP 格式便携版制品，解压后包含可执行文件、启动脚本和用户文档，所有文件位于同一目录层级。ZIP 便携版 SHALL 不依赖安装过程，解压即可运行。启动脚本 SHALL 使用隐藏窗口方式启动服务。

#### Scenario: ZIP 解压即用
- **WHEN** 用户下载 ZIP 便携版并解压到任意目录
- **THEN** 解压目录包含 `repoharbor-server.exe`、`start.bat`（Windows）或 `start.sh`（Linux）和 `README.txt`，双击启动脚本即以后台模式运行服务

#### Scenario: ZIP 多文件支持
- **WHEN** 未来构建产物包含额外的静态资源、DLL 或初始化文件
- **THEN** ZIP 便携版自动包含这些文件，所有文件位于同一目录层级或合理的子目录结构
