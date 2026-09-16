# 同步 GitHub Releases

本指南介绍如何下载和管理 GitHub Release 制品。

## 创建 Release 同步项

通过 API 创建：

```bash
curl -X POST http://localhost:8427/api/sync-items \
  -H "Content-Type: application/json" \
  -d '{"repo_id": "...", "dock_id": "...", "item_type": "release"}'
```

## 配置制品过滤

通过 API 更新 `release_filter`，支持：
- **平台过滤：** win / linux / macos
- **格式过滤：** exe / msi / dmg / zip / tar.gz / rpm / deb
- **版本保留：** 控制保留的版本数量

```bash
curl -X PATCH http://localhost:8427/api/sync-items/:id \
  -H "Content-Type: application/json" \
  -d '{"release_filter": {"platforms": ["win"], "formats": ["exe", "msi"]}}'
```

## 校验和保护

Release 资产启用 SHA256 校验和验证：
- 检测同步间的文件内容变化
- 不匹配时弹出决策模态框（覆盖 / 保留本地 / 跳过）
- `scheduled_checksum_action` 设置项控制定时同步的默认行为（默认 `skip_mismatched`）
- 每个 release filter 的 `checksum_protection` 开关（默认：启用）

## 清理确认

两阶段同步流程（预览 → 确认 → 执行）：
- 文件级 diff 显示待下载、待删除、未变更文件
- 删除 >50 个文件或 >1GB 需二次确认
- 校验和保护模式下删除列表为上限估计
- `.repoharbor-manifest.json` 排除删除
- 文件大小比较检测内容变化，避免重复下载
- 校验和不匹配重同步旁路预览流程

## 相关 API

| 方法 | 路径 | 说明 |
|------|------|------|
| `GET` | `/api/releases/list?owner=...&repo=...` | 列出 GitHub 仓库的最近 Release |
| `POST` | `/api/releases/preview` | 预览 Release 同步变更 |
| `POST` | `/api/releases/sync` | 执行 Release 同步 |
| `POST` | `/api/releases/classify` | 按平台/架构分类资产 |
