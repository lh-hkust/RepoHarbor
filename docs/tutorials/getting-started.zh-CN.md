# 快速开始

## 系统要求

| 要求 | 详情 |
|------|------|
| **操作系统** | Windows 10+（64 位）、Linux（x64/arm64）、或 macOS（x64/arm64） |
| **Git** | 必须已安装并在 `PATH` 中可用 |
| **网络** | 能访问 `github.com` |
| **磁盘** | 应用约 20MB + 镜像仓库所需空间 |

## 下载安装

前往 [Releases 页面](../../releases) 下载（或运行 `scripts/build-release.ps1` / `scripts/build-release.sh` 本地构建）。

### Windows

三种制品选择：

- `repoharbor-v0.3.0-windows-x64-setup.exe` — 安装向导，含快捷方式、协议关联、开机自启动
- `repoharbor-v0.3.0-windows-x64-portable.exe` — 单文件可执行，双击即用
- `repoharbor-v0.3.0-windows-x64-portable.zip` — ZIP 压缩包，含启动脚本

**安装版：** 运行 setup.exe 按向导安装。安装器自动检测全新/升级模式，升级时复用上次路径。安装前检测 8427 端口冲突，完成后可选"立即运行"和"查看说明"。无需管理员权限。
**便携版：** 解压 ZIP 运行 `start.bat`，或直接运行便携版 `.exe`。

### Linux

两种制品选择：

- `repoharbor-v0.3.0-linux-x64.tar.gz` — 压缩包，含二进制、启动脚本和 .desktop 桌面文件
- `repoharbor-v0.3.0-linux-x64-portable.zip` — ZIP 压缩包，含二进制和启动脚本

解压后运行 `./start.sh`。

## 启动

在浏览器中打开 `http://localhost:8427`。

## 私有仓库配置

确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储任何 token。

## 下一步

- [基本使用](basic-usage.zh-CN.md) — 学习创建渡口、添加仓库、同步的完整流程
