# Task 2 Report: classify_asset 函数实现与单元测试

## 实现内容

### 1. 新增 `classify_asset` 函数

在 `crates/core/src/releases/classifier.rs` 中，于规则表（`EXTENSION_MAP`、`OS_KEYWORDS`、`ARCH_ALIASES`）之后、`is_separator` 函数之前，添加了 `classify_asset` 公开函数。

函数逻辑：
1. 将资产名称转为小写
2. **OS 检测**：优先通过 `EXTENSION_MAP` 匹配文件扩展名（如 `.exe` → Windows），若无匹配则通过 `OS_KEYWORDS` + `contains_keyword` 进行词边界关键词匹配
3. **Arch 检测**：通过 `ARCH_ALIASES` + `contains_keyword` 进行架构别名匹配（如 `x86_64`、`amd64`、`aarch64` 等）
4. 返回 `AssetClassification { os, arch }`

### 2. 新增集成测试文件

创建 `crates/core/tests/classifier_test.rs`，包含 22 个测试用例，覆盖：
- 扩展名 + 关键词 + 架构组合匹配
- 词边界防误匹配（`twin-viewer` 不匹配 `win`，`windmill` 不匹配 `win` 但匹配 `linux`）
- 架构别名（`amd64`→X64、`i386`→X86、`i686`→X86、`aarch64`→Arm64、`arm-64`→Arm64）
- OS 关键词（`gnu-linux`、`win64`、`apple`、`darwin`、`macos`）
- 扩展名优先级高于关键词（`linux-tool.exe` → Windows）
- 边界情况（空字符串、无匹配的通用 zip）

## TDD 证据

### RED 阶段

**命令**: `cargo test -p repoharbor-core --test classifier_test`

**结果**: 编译失败，错误为：
```
error[E0432]: unresolved import `repoharbor_core::releases::classifier::classify_asset`
  |     ^^^^^^^^^^^^^^ no `classify_asset` in `releases::classifier`
```

**失败原因**: `classify_asset` 函数尚未实现，导入无法解析。这是预期的 RED 状态——测试因功能缺失而失败，而非因拼写错误或其他无关原因。

> 注：首次运行还发现测试文件中使用了 `Os::MacOs`，而实际枚举变体名为 `Os::MacOS`。修正为 `Os::MacOS` 后再次运行，确认唯一失败原因为 `classify_asset` 不存在。

### GREEN 阶段

**命令**: `cargo test -p repoharbor-core --test classifier_test`

**结果**: 全部通过
```
running 22 tests
test test_amd64_alias ... ok
test test_darwin_apple_silicon ... ok
test test_extension_and_keyword_and_arch ... ok
...（共 22 项）
test result: ok. 22 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

### 回归测试

**命令**: `cargo test -p repoharbor-core`

**结果**: 全量通过，无回归
- 单元测试（lib）: 31 passed
- classifier_test: 22 passed
- 其他集成测试: 106 passed
- **总计: 159 passed, 0 failed**

## 变更文件

| 文件 | 操作 | 变更行数 |
|------|------|----------|
| `crates/core/src/releases/classifier.rs` | 修改 | +16 行（新增 `classify_asset` 函数） |
| `crates/core/tests/classifier_test.rs` | 新建 | +162 行（22 个测试用例） |

**总计**: 2 文件，+178 行

## 自审发现

1. **枚举命名差异**：任务描述中使用 `Os::MacOs`，但实际代码中枚举变体为 `Os::MacOS`（大写 OS）。已按实际代码修正测试文件。这是任务描述与代码的微小不一致，不影响功能。
2. **未使用的导入**：初始测试文件导入了 `AssetClassification` 但未直接使用，产生编译器警告。已移除该导入，消除警告。
3. **函数实现与任务描述完全一致**：`classify_asset` 函数体与任务描述中的代码完全相同，未做任何额外修改。
4. **测试覆盖全面**：22 个测试覆盖了扩展名匹配、关键词匹配、架构别名、词边界、优先级、边界情况等所有关键路径。

## 风险信号自报告

- [x] 跨模块变更？**否** — 仅修改 `classifier.rs` 一个文件，新增一个测试文件
- [x] 安全敏感？**否** — 纯分类逻辑，无 I/O、无网络、无用户输入处理
- [x] 并发？**否** — 无共享状态、无锁、无异步
- [x] 数据迁移？**否** — 无数据库操作
- [x] 公共 API 变更？**是（轻微）** — 新增 `pub fn classify_asset`，为纯新增，不破坏现有 API
- [x] diff > 200 行？**否** — 总变更 178 行
- [x] DONE_WITH_CONCERNS？**否**

**风险等级: 低**
