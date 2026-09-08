# Brainstorm Summary

- Change: storage-stats
- Date: 2026-09-05

## 确认的技术方案

采用方案 A（无截断遍历）：

- **文件数 + 大小**: 对 dock `root_path` 使用 `spawn_blocking` + `count_files_and_size_unbounded`（去掉 10K 上限的版本）
- **同步项数**: DB 查询 `SELECT COUNT(*) FROM sync_items WHERE dock_id = ?`
- **最近同步时间**: DB 查询 `SELECT MAX(finished_at) FROM sync_tasks WHERE dock_id = ? AND status = 'completed'`
- **cache 大小**: `spawn_blocking` + `count_files_and_size_unbounded` 对 `cache_dir` 执行
- **API**: `GET /api/stats/storage`（全局）和 `GET /api/stats/storage?dock_id=<id>`（单 dock）
- **前端**: 新增 `StorageStatsView.tsx`，Sidebar 添加导航项

## 关键取舍与风险

- O(N) 遍历 → `spawn_blocking` 不阻塞异步运行时；首版接受首次加载延迟
- 方案 A 使用实际遍历，不依赖 DB 聚合文件数，避免 DB 数据漂移问题
- cache 目录通常为 shallow clone，较小

## 测试策略

- `count_files_and_size_unbounded` 单元测试：空目录、小目录、符号链接
- API 集成测试：全局统计（空/有数据）、单 dock（存在/不存在）
- 前端组件渲染验证

## Spec Patch

需修正 `specs/storage-stats-dashboard/spec.md` 的 "文件数与大小从 DB 聚合" requirement：
- 原文：文件数与大小从 DB 聚合（sync_tasks 表 files_added/modified/deleted）
- 修正为：文件数与大小从无截断文件系统遍历获取（count_files_and_size_unbounded）；同步项数和最近同步时间从 DB 查询
