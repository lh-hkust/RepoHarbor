# E2E Manual Test Cases — filesystem-path-guard

**Date:** 2026-09-05
**Branch:** `comet/filesystem-path-guard`
**Prerequisite:** Server running at http://localhost:8080

## 功能范围说明

### 已实现功能（本次变更）
1. **Dock 边界路径验证**：browse/validate/mkdir/canonical 四个端点强制路径必须在 dock root 内
2. **System 文件系统端点**：system-browse/system-validate/system-canonical/system-mkdir 四个端点无需 dock 验证
3. **FolderPickerModal**：使用 system 端点浏览任意目录，支持创建不存在的文件夹
4. **Windows 路径兼容**：canonicalize 结果正确去除 `\\?\` 和 `\\?\UNC\` 前缀

### 已验证通过（自动化测试）
- API 层：28/28 测试通过（dock-scoped 12 + system 9 + regression 7）
- 浏览器层：8/8 测试通过（FolderPickerModal 核心功能）

### 需人工验证的场景

---

## Manual Test 1: Enter 键导航

**功能**: FolderPickerModal 输入框按 Enter 键自动导航到输入路径

**步骤**:
1. 打开 http://localhost:8080 → Settings → Docks
2. 点击 "Add Dock" 或编辑已有 Dock
3. 点击 root_path 旁边的文件夹按钮打开 FolderPickerModal
4. 在输入框中输入 `C:\Windows`
5. 按 Enter 键

**预期结果**: 目录列表更新为 C:\Windows 的子目录列表，输入框路径变为 `C:\Windows`

---

## Manual Test 2: 双击目录导航

**功能**: 双击目录名进入子目录

**步骤**:
1. 打开 FolderPickerModal
2. 在 C:\ 列表中双击 "Windows" 目录

**预期结果**: 导航到 C:\Windows，显示子目录列表

---

## Manual Test 3: 通过 FolderPicker 创建 Dock

**功能**: 使用 FolderPickerModal 选择路径创建新 Dock

**步骤**:
1. Settings → Docks → 点击 "Add Dock"
2. 输入 Dock 名称: "test-dock"
3. 点击 root_path 旁边的文件夹按钮
4. 导航到一个目录（如 C:\tmp）
5. 点击 "Select Folder"
6. 点击 "Create" 按钮

**预期结果**: 新 Dock 出现在列表中，root_path 为所选路径

---

## Manual Test 4: 编辑 Dock root_path

**功能**: 通过 FolderPickerModal 修改 Dock 的 root_path

**步骤**:
1. 点击已有 Dock 的 "Edit" 按钮
2. 点击 root_path 旁边的文件夹按钮
3. 导航到另一个目录
4. 点击 "Select Folder"
5. 保存更改

**预期结果**: Dock 的 root_path 更新为新路径

---

## Manual Test 5: 删除 Dock

**功能**: 删除 Dock 并确认

**步骤**:
1. 点击测试 Dock 的 "Delete" 按钮
2. 确认删除

**预期结果**: Dock 从列表中移除

---

## Manual Test 6: Repositories 标签页回归

**功能**: 验证仓库列表页面正常工作

**步骤**:
1. 导航到 Repositories 标签页
2. 验证仓库列表加载
3. 测试搜索功能
4. 测试 "Add Repository" 按钮

**预期结果**: 仓库列表正常加载，搜索和添加功能可用

---

## Manual Test 7: Sync Tasks 标签页回归

**功能**: 验证同步任务列表页面正常工作

**步骤**:
1. 导航到 Sync Tasks 标签页
2. 验证同步项列表加载

**预期结果**: 同步项列表正常显示

---

## Manual Test 8: UNC 路径处理（高级）

**功能**: 验证网络共享路径（UNC）在 FolderPicker 中正常工作

**前提**: 有可访问的网络共享路径（如 `\\server\share`）

**步骤**:
1. 打开 FolderPickerModal
2. 输入 UNC 路径（如 `\\server\share`）
3. 按 Enter 或点击 "Select Folder"

**预期结果**: 能正常浏览和选择网络共享路径，canonicalize 结果不包含 `\\?\UNC\` 前缀