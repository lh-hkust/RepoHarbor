## Context

当前 Release 同步流程中，`checksum_protection` 标志控制是否在清理旧文件时验证 checksum，但无法检测远端制品内容变化。`sync_releases` 函数在下载后直接覆盖本地文件，不比较新旧 checksum。manifest 文件（`.repoharbor-manifest.json`）已存储每个文件的 sha256，但仅用于清理时的验证。

异步任务管理器（async-task-manager）已将同步流程改为 preview→execute 两步式，SSE 推送进度。checksum mismatch 检测应嵌入此流程。

## Goals / Non-Goals

**Goals:**
- 在 preview 阶段检测 checksum mismatch（本地 manifest 与新下载文件对比）
- 在 preview 结果中返回 mismatch 信息（文件名、旧/新 checksum）
- 在 execute 阶段提供用户决策参数（覆盖/保留/跳过）
- `checksum_protection` 默认值改为 `true`
- 前端展示 mismatch 警告并提供决策选项

**Non-Goals:**
- 区分"重新上传"与"删除+重建"（无法从客户端可靠判断意图）
- Checksum 导入导出（已否决）
- 回收站机制（已否决）
- 修改 Release 存储目录结构（已使用 `{tag_name}/` 子目录）

## Decisions

### D1: Mismatch 检测时机——preview 阶段下载临时文件后对比

**选择**: 在 preview 阶段下载到临时目录后，计算 checksum 与 manifest 对比。

**替代方案**: 在 execute 阶段检测（太晚，用户已确认执行）。

**理由**: preview 阶段已有下载逻辑（clone + compare），在此阶段检测 mismatch 可让用户在确认前看到警告。临时文件复用 preview cache 机制。

### D2: Mismatch 信息通过 SSE 推送

**选择**: preview 任务完成时，SSE `task_completed` 事件包含 `checksum_mismatches` 数组。

**替代方案**: 新增 API 端点查询 mismatch。

**理由**: 复用现有 SSE 通道，无需新增端点。前端已在监听 SSE 事件。

### D3: 用户决策通过 execute 请求参数传递（必填）

**选择**: `POST /api/sync/execute` 新增 `checksum_action` 参数。当 preview 检测到 mismatch 时，此参数为**必填**，值为 `overwrite` | `keep_existing` | `skip_mismatched`。未提供时返回 400 错误，要求用户明确选择。

**替代方案 A**: 默认 `overwrite`（放弃保护，不合理）。
**替代方案 B**: 逐文件决策（过于复杂，对镜像工具不必要）。

**理由**: 该功能的核心目的是保护已同步文件。静默覆盖等于放弃保护，必须要求用户明确确认。前端展示 mismatch 警告后，用户必须选择一个操作才能继续。

### D4: 定时调度场景——默认 skip_mismatched + 日志记录

**选择**: 定时调度触发同步时，checksum_action 默认为 `skip_mismatched`，保留本地文件不被覆盖，始终记录 mismatch 日志（warn 级别）。用户可通过全局设置 `scheduled_checksum_action` 覆盖默认行为。

**替代方案 A**: 定时调度默认 `overwrite`（放弃保护，不合理）。
**替代方案 B**: 定时调度遇到 mismatch 暂停等待手动确认（会阻塞调度器）。

**理由**: 该功能的核心目的是防止恶意攻击或作者单方面清空仓库导致已同步文件丢失。定时调度无人值守，默认 `skip_mismatched` 保留本地文件更安全。用户可手动 review 后选择 overwrite。

### D4b: 跳过文件与保留策略的交互

**选择**: 当 `checksum_action=skip_mismatched` 时，跳过的 mismatch 文件路径加入 `keep` 集合，防止被 `clean_old_releases` 误删。

**理由**: 当前 `clean_old_releases` 删除不在 `downloaded` 集合中的文件。跳过的 mismatch 文件不在 `downloaded` 中，但应保留。加入 `keep` 集合可确保它们不被清理。

### D5: checksum_protection 默认值改为 true

**选择**: 修改 `ReleaseFilter::default()` 中 `checksum_protection` 为 `true`。

**理由**: 安全功能应默认开启，用户可选择关闭。现有用户升级时 manifest 已存在，无破坏性影响。

## Risks / Trade-offs

- [Preview 耗时增加] → checksum 计算使用 `spawn_blocking`，不阻塞异步运行时；仅对 `checksum_protection` 开启的项计算
- [临时文件占用空间] → 复用 preview cache 目录，execute 后自动清理
- [全局决策可能不够精细] → 对镜像工具场景足够；如需逐文件决策可后续迭代
- [默认开启可能影响现有用户] → 升级后首次同步仅多计算 checksum，不改变文件内容；manifest 已存在则无额外开销