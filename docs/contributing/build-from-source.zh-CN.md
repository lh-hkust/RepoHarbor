# 从源码构建

## 前置条件

- **Rust** 1.75+（含 `cargo`）
- **Node.js** 18+（含 `npm`）
- **Git** — 已安装并在 `PATH` 中

## 手动构建

```bash
# 1. 构建前端（输出到 frontend/dist/）
cd frontend
npm install
npm run build
cd ..

# 2. 构建服务器（通过 rust-embed 内嵌前端）
cargo build --release -p repoharbor-server

# 3. 运行服务器（默认端口 8427）
cargo run --release -p repoharbor-server

# 或指定自定义端口：
cargo run --release -p repoharbor-server -- --port 3000
```

## 构建发行包

使用构建脚本创建面向终端用户的可分发制品：

```bash
# Windows (PowerShell) — 产出 3 个制品：
#   1. 便携版 exe（重命名的二进制）
#   2. 便携版 ZIP（二进制 + start.bat + README.txt）
#   3. 安装向导 exe（Inno Setup，需 ISCC.exe）
.\scripts\build-release.ps1

# Linux (Bash) — 产出 2 个制品：
#   1. .tar.gz 压缩包（二进制 + start.sh + .desktop + README.txt）
#   2. 便携版 ZIP（二进制 + start.sh + README.txt）
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# 自定义版本号和端口：
.\scripts\build-release.ps1 -Version "0.4.0" -Port 3000
./scripts/build-release.sh --version 0.4.0 --port 3000

# 跳过 Inno Setup 安装向导（Windows）：
.\scripts\build-release.ps1 -SkipInstaller
```

制品输出到 `dist/` 目录，命名规范：`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

### Windows 前置条件

- [Inno Setup 6](https://jrsoftware.org/isdl.php) — 生成 `setup.exe` 所需（可选，脚本检测不到时自动跳过）

### Linux 前置条件

- `zip` 命令或 Python 3（两者之一即可）

## 开发模式

前端开发支持热更新：

```bash
# 终端 1：启动 Rust API 服务器
cargo run -p repoharbor-server

# 终端 2：启动 Vite 开发服务器（API 请求代理到 :8427）
cd frontend
npm run dev
```

打开 Vite 开发地址（通常为 `http://localhost:5173`）即可实时编辑界面。

## 运行测试

```bash
# 所有 Rust 单元测试
cargo test

# 前端类型检查
cd frontend && npx tsc --noEmit
```

## 贡献规范

详见 [贡献者指南](contributing.zh-CN.md)。
