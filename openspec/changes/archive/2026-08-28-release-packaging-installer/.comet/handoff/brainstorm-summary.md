# Brainstorm Summary

- Change: release-packaging-installer
- Date: 2026-08-27

## Confirmed Technical Approach

方案 A：单脚本多制品输出。每个平台一个构建脚本，单次执行产出全部制品。

三种分发制品：
1. **exe 便携版**: `repoharbor-server.exe` 直接重命名为规范名，用户下载后直接运行启动服务，无需解压
2. **ZIP 便携版**: ZIP 包含 exe + start.bat/start.sh + README.txt（未来可含更多文件）
3. **exe 安装向导**: Inno Setup 安装包，双模式安装（当前用户/所有用户）

安装向导默认路径：双模式 — 用户安装时选择"当前用户"（`%LOCALAPPDATA%\Programs\RepoHarbor`）或"所有用户"（`%ProgramFiles%\RepoHarbor`）。

Inno Setup 脚本结构：[Setup] + [Files] + [Icons] + [Registry] + [Run] + [UninstallRun] + Code 段（双模式选择、卸载数据清理弹窗）+ SignTool 段（注释预留）。

## Key Trade-offs and Risks

- **[Inno Setup 仅 Windows]** → Linux 使用 .tar.gz + .desktop 替代
- **[LTO 编译时间增加]** → `codegen-units=1` 和 `lto=true` 显著增加编译时间（2-3x），仅 release 构建启用
- **[ISCC.exe 依赖]** → 构建脚本需检测 Inno Setup 是否安装，未安装时跳过安装向导制品并提示
- **[双模式权限]** → Inno Setup 使用 `PrivilegesRequiredOverridesAllowed=dialog` 实现运行时选择
- **[`repoharbor://` 协议关联]** → 当前无消费者，仅预留注册

## Testing Strategy

- 体积优化：对比优化前后 release 二进制大小，预期减小 ≥ 40%
- 构建脚本：运行后检查产出制品数量和命名规范
- ZIP 便携版：解压验证文件完整性
- Inno Setup：手动验证安装/卸载流程（需 Windows + ISCC.exe）
- Linux .desktop：手动验证桌面集成

## Spec Patches

- 修正"exe 便携版"需求描述：从"7z 自解压格式"改为"直接运行的服务器二进制"
- 修正 spec 中的错别字"役出"→"弹出"
