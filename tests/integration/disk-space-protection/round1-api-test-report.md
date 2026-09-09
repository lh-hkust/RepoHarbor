# 第1轮 API 集成测试报告

## 测试概要
- 测试时间：2026-09-08 14:17
- 服务器地址：http://localhost:8080
- 测试总数：28
- 通过：24
- 部分通过：2（错误消息编码乱码）
- 失败：2
- 已知缺陷：1

## 测试详情

### A. 新功能测试（disk-space-protection 变更引入）

### 测试 1: GET /api/disk-usage（无参数）
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "total_bytes": 214748360704,
    "used_bytes": 161109831680,
    "available_bytes": 53638529024,
    "docks": [],
    "cache": {
      "total_bytes": 214748360704,
      "used_bytes": 161109831680,
      "available_bytes": 53638529024
    }
  }
  ```
- **验证项**：
  - `total_bytes` 为 u64（Int64），值 214748360704 ✅
  - `used_bytes` 为 u64（Int64），值 161109831680 ✅
  - `available_bytes` 为 u64（Int64），值 53638529024 ✅
  - `docks` 为空数组（数据库为空）✅
  - `cache` 对象包含 `total_bytes`/`used_bytes`/`available_bytes` ✅
  - `cache` 字段有合理的非零值 ✅

### 测试 2: GET /api/disk-usage?dock_id=nonexistent-id
- **状态**：⚠️ 部分通过
- **HTTP 状态码**：404
- **响应摘要**：
  ```json
  {
    "error": "dock nonexistent-id ˛ť´ćÔÚ",
    "category": "not_found"
  }
  ```
- **验证项**：
  - 返回 404 Not Found ✅
  - 错误消息包含 "dock" ✅
  - 错误消息应包含 "不存在"，但中文编码乱码（`˛ť´ćÔÚ` 应为 "不存在"）❌
- **备注**：错误消息中的中文字符存在编码问题，疑似 GBK 编码被错误解码为 Latin-1

### 测试 3: GET /api/disk-usage?dock_id=（空字符串）
- **状态**：⚠️ 部分通过
- **HTTP 状态码**：404
- **响应摘要**：
  ```json
  {
    "error": "dock  ˛ť´ćÔÚ",
    "category": "not_found"
  }
  ```
- **验证项**：
  - 返回 404 Not Found（空字符串被视为不存在的 dock_id）✅
  - 同样存在中文编码乱码问题 ❌
- **备注**：空字符串 dock_id 被当作不存在的 dock 处理，返回 404 而非忽略参数

### B. 回归测试（现有 API 端点）

### 测试 4: GET /api/config
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "schemaVersion": 4,
    "settings": { "cacheTtlDays": 7, "theme": "light", ... },
    "rootDirectories": [],
    "folderGroups": [],
    "items": [],
    "llm": { "model": null, "endpoint": null, "apiFormat": null }
  }
  ```
- **验证项**：返回配置对象含 `settings`, `rootDirectories`, `folderGroups`, `items`, `llm` ✅

### 测试 5: GET /api/settings
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "default_proxy": null,
    "cache_ttl_days": 7,
    "db_path": "C:\\Users\\l00511986\\AppData\\Roaming\\repoharbor\\repoharbor.db",
    "pause_timeout_hours": 24,
    "git_path": null,
    "theme": "light",
    "llm_api_key": "",
    "llm_model": null,
    "llm_endpoint": null,
    "llm_api_format": null,
    "language": null,
    "font_size": null,
    "log_retention_days": 30,
    "log_retention_count": 1000,
    "log_auto_cleanup_interval": 300,
    "wizard_completed": null,
    "scheduled_checksum_action": "skip_mismatched",
    "listen_port": null,
    "auto_start": false,
    "api_quota_threshold": 5
  }
  ```
- **验证项**：返回设置对象 ✅
- **所有字段名**：default_proxy, cache_ttl_days, db_path, pause_timeout_hours, git_path, theme, llm_api_key, llm_model, llm_endpoint, llm_api_format, language, font_size, log_retention_days, log_retention_count, log_auto_cleanup_interval, wizard_completed, scheduled_checksum_action, listen_port, auto_start, api_quota_threshold

### 测试 6: GET /api/docks
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：`[]`
- **验证项**：返回空数组 ✅

### 测试 7: GET /api/repositories
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：`[]`
- **验证项**：返回空数组 ✅

### 测试 8: GET /api/sync-tasks
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "tasks": [],
    "total": 0,
    "limit": 20,
    "offset": 0
  }
  ```
- **验证项**：返回对象含 tasks 数组 ✅

### 测试 9: GET /api/logs/stats
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "total": 0,
    "by_status": {
      "success": 0,
      "failed": 0,
      "running": 0
    }
  }
  ```
- **验证项**：返回统计对象 ✅

### 测试 10: GET /api/stats/storage
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "total_docks": 0,
    "total_sync_items": 0,
    "total_files": 0,
    "total_size": 0,
    "cache_size": 0,
    "docks": []
  }
  ```
- **验证项**：返回存储统计对象 ✅

### 测试 11: GET /api/scheduler/status
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "enabled": true,
    "check_interval_secs": 60,
    "items_with_schedule": 0,
    "docks": []
  }
  ```
- **验证项**：返回调度器状态 ✅

### 测试 12: GET /api/github/quota
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "remaining": null,
    "limit": null,
    "reset_at": null,
    "reset_in_secs": null
  }
  ```
- **验证项**：返回配额对象（无 GitHub token 配置，所有字段为 null）✅

### 测试 13: GET /api/config/export
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：返回与 `/api/config` 相同结构的配置导出对象
- **验证项**：返回配置导出 ✅

### 测试 14: GET /api/fs/browse?path=C:\
- **状态**：❌ 失败
- **HTTP 状态码**：400
- **响应摘要**：`Failed to deserialize query string: missing field 'dock_id'`
- **验证项**：应返回文件系统浏览结果，但服务器错误地要求 `dock_id` 查询参数 ❌
- **备注**：尝试了多种 URL 编码方式（`path=C:\`、`path=C:`、`path=C%3A%5C`），均返回相同错误

### 测试 15: GET /api/fs/canonical?path=C:\
- **状态**：❌ 失败
- **HTTP 状态码**：400
- **响应摘要**：`Failed to deserialize query string: missing field 'dock_id'`
- **验证项**：应返回规范路径，但服务器错误地要求 `dock_id` 查询参数 ❌
- **备注**：与测试 14 相同的问题，fs 端点的查询参数解析存在问题

### C. CRUD 流程测试（创建→读取→更新→删除）

### 测试 16: POST /api/docks — 创建测试 dock
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **请求体**：
  ```json
  { "name": "Test Dock", "root_path": "C:\\temp\\test-dock", "type": "github" }
  ```
- **响应摘要**：
  ```json
  {
    "id": "0d772e68-74f2-4e7e-b607-7c5744c5fc61",
    "name": "Test Dock",
    "root_path": "C://temp//test-dock",
    "naming_strategy": "{owner}/{repo}/{type}",
    "default_proxy": null,
    "default_sync_frequency": null,
    "scheduler_enabled": true,
    "created_at": "2026-09-08T14:17:19Z"
  }
  ```
- **验证项**：返回 dock id `0d772e68-74f2-4e7e-b607-7c5744c5fc61` ✅
- **备注**：root_path 中的反斜杠被转换为正斜杠

### 测试 17: GET /api/docks/:id — 获取 dock 详情
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：返回与创建时一致的 dock 信息
- **验证项**：dock ID、名称、路径等字段正确 ✅

### 测试 18: GET /api/disk-usage — 获取磁盘使用（有 1 个 dock）
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "total_bytes": 214748360704,
    "used_bytes": 161051430912,
    "available_bytes": 53696929792,
    "docks": [
      {
        "dock_id": "0d772e68-74f2-4e7e-b607-7c5744c5fc61",
        "dock_name": "Test Dock",
        "root_path": "C://temp//test-dock",
        "total_bytes": 214748360704,
        "used_bytes": 161051430912,
        "available_bytes": 53696929792
      }
    ],
    "cache": {
      "total_bytes": 214748360704,
      "used_bytes": 161051430912,
      "available_bytes": 53696929792
    }
  }
  ```
- **验证项**：
  - docks 数组包含 1 个元素 ✅
  - dock 的 `dock_id`, `dock_name`, `root_path` 字段存在且正确 ✅

### 测试 19: GET /api/disk-usage?dock_id=<新创建的id> — 用有效 dock_id 查询
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "total_bytes": 214748360704,
    "used_bytes": 161051824128,
    "available_bytes": 53696536576,
    "docks": [
      {
        "dock_id": "0d772e68-74f2-4e7e-b607-7c5744c5fc61",
        "dock_name": "Test Dock",
        "root_path": "C://temp//test-dock",
        "total_bytes": 214748360704,
        "used_bytes": 161051824128,
        "available_bytes": 53696536576
      }
    ],
    "cache": {
      "total_bytes": 0,
      "used_bytes": 0,
      "available_bytes": 0
    }
  }
  ```
- **验证项**：
  - 返回单个 dock 的使用信息 ✅
  - cache 字段为默认值（全 0）✅
- **备注**：dock_id 查询时 cache 为全 0，因为 cache 是全局概念，按 dock_id 查询时不返回 cache 数据

### 测试 20: PATCH /api/docks/:id — 更新 dock 名称
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **请求体**：`{ "name": "Updated Test Dock" }`
- **响应摘要**：
  ```json
  {
    "dock": {
      "id": "0d772e68-74f2-4e7e-b607-7c5744c5fc61",
      "name": "Updated Test Dock",
      "root_path": "C://temp//test-dock",
      ...
    },
    "migration_summary": null
  }
  ```
- **验证项**：名称已更新为 "Updated Test Dock" ✅

### 测试 21: GET /api/docks/:id/deletion-preview — 删除预览
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "dock_id": "0d772e68-74f2-4e7e-b607-7c5744c5fc61",
    "dock_name": "Updated Test Dock",
    "root_path": "C://temp//test-dock",
    "sync_items_count": 0,
    "task_records_count": 0,
    "has_running_tasks": false,
    "running_item_ids": []
  }
  ```
- **验证项**：返回删除预览信息 ✅

### 测试 22: DELETE /api/docks/:id — 删除 dock
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "deleted_items": 0,
    "deleted_tasks": 0,
    "status": "ok"
  }
  ```
- **验证项**：返回成功 ✅

### 测试 23: GET /api/docks — 验证 dock 已被删除
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：`[]`
- **验证项**：返回空数组，dock 已被删除 ✅

### D. 设置端点测试

### 测试 24: PUT /api/settings — 更新设置
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **请求体**：`{ "theme": "dark", "cache_ttl_days": 14 }`
- **响应摘要**：`{ "status": "ok" }`
- **验证项**：返回 `{"status": "ok"}` ✅

### 测试 25: GET /api/settings — 验证设置已更新
- **状态**：✅ 通过
- **HTTP 状态码**：200
- **响应摘要**：
  ```json
  {
    "theme": "dark",
    "cache_ttl_days": 14,
    ...
  }
  ```
- **验证项**：
  - theme 为 "dark" ✅
  - cache_ttl_days 为 14 ✅

### E. 已知缺陷验证

### 测试 26: GET /api/settings — 检查 disk_space_threshold_gb 字段
- **状态**：✅ 通过（已知缺陷已确认）
- **HTTP 状态码**：200
- **验证项**：响应中不包含 `disk_space_threshold_gb` 字段 ✅（符合预期）
- **所有字段列表**：default_proxy, cache_ttl_days, db_path, pause_timeout_hours, git_path, theme, llm_api_key, llm_model, llm_endpoint, llm_api_format, language, font_size, log_retention_days, log_retention_count, log_auto_cleanup_interval, wizard_completed, scheduled_checksum_action, listen_port, auto_start, api_quota_threshold
- **备注**：确认 `disk_space_threshold_gb` 字段未在 settings API 中暴露，这是一个已知缺陷

### F. 错误处理测试

### 测试 27: GET /api/docks/nonexistent-id — 获取不存在的 dock
- **状态**：✅ 通过
- **HTTP 状态码**：404
- **响应摘要**：
  ```json
  {
    "error": "Dock nonexistent-id not found",
    "category": "not_found"
  }
  ```
- **验证项**：返回 404 错误响应 ✅
- **备注**：与测试 2 不同，docks 端点的错误消息使用英文，无编码问题

### 测试 28: POST /api/docks — 创建缺少必填字段的 dock
- **状态**：✅ 通过
- **HTTP 状态码**：422
- **请求体**：`{ "name": "Missing Path" }`
- **响应摘要**：`Failed to deserialize the JSON body into the target type: missing field 'root_path' at line 3 column 1`
- **验证项**：返回 422 错误响应，提示缺少 `root_path` 字段 ✅

## 发现的问题

### 问题 1: fs/browse 和 fs/canonical 端点错误要求 dock_id 查询参数
- **严重性**：高
- **描述**：`GET /api/fs/browse` 和 `GET /api/fs/canonical` 端点在解析查询参数时，错误地要求 `dock_id` 字段。无论是否提供 `path` 参数，服务器都返回 400 错误：`Failed to deserialize query string: missing field 'dock_id'`。
- **复现步骤**：
  1. 发送 `GET /api/fs/browse?path=C:\` 或 `GET /api/fs/browse?path=C%3A%5C`
  2. 服务器返回 400 错误：`Failed to deserialize query string: missing field 'dock_id'`
- **预期行为**：fs/browse 端点应接受 `path` 查询参数并返回文件系统浏览结果
- **实际行为**：服务器错误地要求 `dock_id` 查询参数，导致所有 fs 端点请求失败
- **可能原因**：查询参数反序列化结构体可能复用了包含 `dock_id` 字段的类型，或者路由配置错误导致 fs 端点使用了 disk-usage 端点的查询参数解析器

### 问题 2: disk-usage 端点错误消息中文编码乱码
- **严重性**：中
- **描述**：`GET /api/disk-usage?dock_id=nonexistent-id` 返回的 404 错误消息中，中文字符 "不存在" 显示为乱码 `˛ť´ćÔÚ`。这疑似 GBK/GB2312 编码的中文被错误地以 Latin-1 或 UTF-8 方式解码。
- **复现步骤**：
  1. 发送 `GET /api/disk-usage?dock_id=nonexistent-id`
  2. 响应体为 `{"error":"dock nonexistent-id ˛ť´ćÔÚ","category":"not_found"}`
- **预期行为**：错误消息应正确显示中文 "dock nonexistent-id 不存在"
- **实际行为**：中文字符编码乱码，显示为 `˛ť´ćÔÚ`
- **备注**：docks 端点（`/api/docks/nonexistent-id`）的错误消息使用英文 "not found"，无此问题。建议 disk-usage 端点也统一使用英文错误消息，或修复中文编码问题。

### 问题 3: settings API 未暴露 disk_space_threshold_gb 字段（已知缺陷）
- **严重性**：中
- **描述**：`GET /api/settings` 响应中不包含 `disk_space_threshold_gb` 字段。该字段是 disk-space-protection 变更引入的磁盘空间阈值配置，但未通过 settings API 暴露给前端。
- **复现步骤**：
  1. 发送 `GET /api/settings`
  2. 检查响应字段列表，不包含 `disk_space_threshold_gb`
- **预期行为**：settings API 应暴露 `disk_space_threshold_gb` 字段，允许前端读取和修改磁盘空间阈值
- **实际行为**：字段不存在于 settings API 响应中
- **备注**：这是一个已知缺陷，记录为待修复项

## 结论

### 测试结果总结

本轮集成测试共执行 28 个测试用例，覆盖了 disk-space-protection 变更引入的新功能（`/api/disk-usage` 端点）、现有 API 端点回归测试、dock CRUD 流程、设置端点测试和错误处理测试。

**通过情况**：
- 24 个测试完全通过
- 2 个测试部分通过（disk-usage 错误消息编码乱码，但 HTTP 状态码和基本逻辑正确）
- 2 个测试失败（fs/browse 和 fs/canonical 端点错误要求 dock_id）

**新功能验证**：
- `GET /api/disk-usage` 端点功能正常，响应结构符合预期
- 支持 `dock_id` 查询参数过滤，有效和无效 dock_id 均有正确处理
- dock 创建后磁盘使用信息正确包含 dock 级别数据
- cache 字段在全局查询时返回系统磁盘信息，在 dock_id 查询时返回全 0 默认值

**需要修复的问题**：
1. **高优先级**：修复 fs/browse 和 fs/canonical 端点的查询参数解析问题（问题 1）
2. **中优先级**：修复 disk-usage 端点错误消息的中文编码问题（问题 2）
3. **中优先级**：在 settings API 中暴露 disk_space_threshold_gb 字段（问题 3，已知缺陷）

**回归测试结论**：
- 所有现有 API 端点（除 fs/browse 和 fs/canonical 外）功能正常
- dock CRUD 流程完整可用
- 设置更新功能正常
- 错误处理机制正常（404、422 等状态码正确返回）
