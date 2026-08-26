# Task 5 Report: 前端 — 类型定义与 API 适配

## 实现内容

按 task-5-brief 要求，为前端添加 checksum 保护相关的类型定义与 API 适配：

1. **`frontend/src/domain.ts`**:
   - 新增 `ChecksumMismatch` 接口（`path`、`old_checksum`、`new_checksum`）
   - 新增 `ChecksumAction` 类型（`'overwrite' | 'keep_existing' | 'skip_mismatched'`）
   - 在 `TaskEvent` 接口上新增可选字段 `checksum_mismatches?: ChecksumMismatch[]`

2. **`frontend/src/api.ts`**:
   - 导入 `ChecksumAction` 类型
   - `syncReleases` 方法签名增加可选参数 `checksumAction?: ChecksumAction`
   - 请求体增加 `checksum_action` 字段（`checksumAction || undefined`，避免发送空字符串）

## TDD 证据

### RED（构建失败 — 类型缺失）

创建临时探针文件 `frontend/src/_checksum_types_probe.ts`，引用尚未存在的类型与 API 签名，运行 `npm run build`：

```
src/_checksum_types_probe.ts(1,15): error TS2305: Module '"./domain"' has no exported member 'ChecksumMismatch'.
src/_checksum_types_probe.ts(1,33): error TS2305: Module '"./domain"' has no exported member 'ChecksumAction'.
src/_checksum_types_probe.ts(6,78): error TS2353: Object literal may only specify known properties, and 'checksum_mismatches' does not exist in type 'TaskEvent'.
src/_checksum_types_probe.ts(9,36): error TS2554: Expected 1 arguments, but got 2.
```

4 个错误均与待实现类型/签名缺失相关，符合预期。

### GREEN（构建成功 — 类型已添加）

添加类型定义与 API 签名后，删除探针文件，运行 `npm run build`：

```
> tsc && vite build
✓ 44 modules transformed.
✓ built in 530ms
```

构建通过，无类型错误、无警告。

## 变更文件

- `frontend/src/domain.ts`（+8 行：ChecksumMismatch、ChecksumAction、TaskEvent.checksum_mismatches）
- `frontend/src/api.ts`（+2 行：ChecksumAction 导入、syncReleases 签名与请求体）

## 自审发现

1. **偏离 brief 一处**：brief 的 api.ts 导入块同时列出 `ChecksumMismatch, ChecksumAction`，但 `ChecksumMismatch` 在 api.ts 中未被直接引用（仅作为 `TaskEvent` 字段类型在 domain.ts 内部使用）。由于 tsconfig 启用 `noUnusedLocals: true`，保留未使用导入会导致构建失败。因此仅导入 `ChecksumAction`。`ChecksumMismatch` 已从 domain.ts 导出，消费方可按需导入，不影响功能。

2. **向后兼容**：`checksumAction` 为可选参数，`checksum_mismatches` 为可选字段，现有调用方与事件消费者无需修改即可继续工作。

3. **请求体语义**：`checksum_action: checksumAction || undefined` 确保未传参时该字段不出现在 JSON 中（`undefined` 会被 `JSON.stringify` 省略），与后端 `Option<ChecksumAction>` 的 `None` 语义一致。

## 风险信号自报

- 无阻塞风险。
- 唯一偏离：api.ts 未导入 `ChecksumMismatch`（原因见自审第 1 点），属必要修正而非遗漏。
