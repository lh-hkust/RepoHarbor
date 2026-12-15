# 依赖治理政策

本政策定义 RepoHarbor 的依赖升级护栏与分析流程：每次依赖变更必须通过的规则、
驱动升级决策的「分析 → 决策 → 执行」闭环，以及为两者供数的报告工具。它的
定位刻意是「分析器 + 护栏」而非门禁——依赖健康不进入 `./scripts/check.sh`，
也不作为任何任务的验收门禁。

## 1. 目的与范围

本政策覆盖仓库内全部依赖声明：

- Rust workspace——根 `Cargo.toml` 的 `[workspace.dependencies]` 共享表与
  成员 crate（`crates/core`、`crates/server`、`scripts`）的独有声明，连同
  它们在 `Cargo.lock` 中的解析状态；
- npm 前端——`frontend/package.json`（dependencies 与 devDependencies，
  含 `overrides`）与 `frontend/package-lock.json`。

不在范围内：为某功能挑选哪个库（那是设计决策），以及把代码 vendor 进仓库。

既有自动化维持原状：Dependabot（`.github/dependabot.yml`）每周为 cargo、
npm、github-actions 三个生态开升级 PR；CI 的 `security-scan` 任务在
push/PR 到 main 时运行 `cargo audit` 与 `npm audit`。本政策补上它们没有提
供的东西：周期性的分析视图、升级节奏护栏与成文的合并纪律。

## 2. 升级护栏

### 2.1 一次一依赖

每个升级改动只动一个依赖：声明修改（`Cargo.toml` 或
`frontend/package.json`）与对应的 lockfile 变更（`Cargo.lock` 或
`frontend/package-lock.json`）落在同一提交。commit scope 用 `deps`，例如
`chore(deps): bump chrono to the latest 0.4 patch`。禁止把两个依赖捆进
一次改动——回归将无法归因；也禁止把升级夹带进无关改动。

### 2.2 跨主版本独立评审

主版本跳跃——包括行为等同主版本的 0.x minor 跳跃（如 axum
`0.7 → 0.8`、`@mui/material` `6 → 9`）——必须独立成 PR，附简短迁移说明
（破坏性 API 变化、feature 开关变化、行为变化）。patch 与 minor 升级禁止
混装进同一个 PR。

### 2.3 每次升级后全量检查

每次升级本地跑 `./scripts/check.sh` 七步全量，等 CI 绿了才可合并。
Windows 上本机 `CARGO_BUILD_JOBS=4` 上限已由 `check.sh` 自动处理。

### 2.4 yanked 版本当天处理

lockfile 中出现 yanked 版本——`cargo build` 或 `cargo audit` 告警会暴
露——视为 P1：当天替换为最近的未受影响版本，过程中照走 §2.1–§2.3 护栏。

### 2.5 deprecation 警告趋势归零

`cargo check` 的 `use of deprecated` 警告与 npm 安装期的
`npm warn deprecated` 计数只许降不许升，趋势目标为零。数据来源是
deps-report 输出与 `check.sh` 日志；引入新 deprecation 警告的升级，在消
除该 deprecated 用法之前不算完成。

### 2.6 精确 pin 与 override 季度复核

精确 pin（当前为 `driver.js`）与 npm `overrides`（当前为 `react-is`）每
个季度复核一次，防止「钉死」悄悄变成「遗忘」：每次复核确认 pin 或
override 是否仍然必要，并记录上游自那之后的变化。

## 3. 分析、决策、执行

### 3.1 分析（scripts/deps-report.sh）

跑 `bash scripts/deps-report.sh` 得人读报告，或
`bash scripts/deps-report.sh --json` 得机读输出。离线主体永远完整：Rust 声
明、死声明、Cargo.lock 多版本漂移、带精确 pin 检测的 npm 锁定表。在线段
（crates.io 最新版、`npm audit`）尽力而为，网络不可用时带说明降级——降级
的报告仍是完整的报告。完整工具参考见 §5。

### 3.2 决策（分诊）

按以下顺序分诊：

1. 安全漏洞，按严重度——critical 先于 high，high 先于 moderate；
2. 跨主版本漂移——实锁 major 远落后于最新稳定版；
3. semver 兼容漂移——实锁落后，但与声明 range 兼容。

当前零升级阶段，发现项登记进遗留池（§4）排队，而不是立即升级。

### 3.3 执行（dependabot PR 或手工升级）

执行走 Dependabot PR 或手工改动——无论哪种，一律通过 §2 护栏。
Dependabot 已是升级执行器，本政策不另造第二个。

## 4. 当前已知状态

活状态一律以 `scripts/deps-report.sh` 输出为准——本文档刻意不写死当前版
本号。下方登记是一次性冻结的遗留池快照，取自 2026-12-15 依赖审计（同步反
馈治理波次的依赖审计 A3）；它不随本文档更新而刷新，升级决策必须用
deps-report 实时输出，而不是这份清单。

遗留池（冻结快照，2026-12-15）：

- npm audit：17 个漏洞——critical 3、high 4、moderate 10——全部有可用修
  复；代表项：vitest（critical）、vite（high）、react-router-dom
  （moderate）；
- 过时 Top5：thiserror 1→2、@mui/material 6→9、vitest 2→5、vite 5→8、
  jsdom 25→31；
- 精确 pin：driver.js 钉在 1.4.0。

消化该遗留池是本政策波次之外的后续独立项目：每一项各自排成一个改动，启动
后照走 §2。

## 5. 工具参考（scripts/deps-report.sh）

用法：`bash scripts/deps-report.sh [--offline] [--json] [--help]`。

- `--offline` 完全跳过在线段；四个离线小节无论在线与否永远执行。
- `--json` 输出单一机读 JSON 对象（顶层键：`generated_at`、`mode`、
  `git`、`rust`、`npm`、`online`、`warnings`），替代人读报告。
- 退出码——分析器不是门禁：`0` = 报告生成，发现过时依赖、漏洞或死声明
  明确不算失败（依赖健康不进任务验收；发现项就退非零的报告会训练使用者
  忽略它）；`1` = 脚本自身错误（仓库文件缺失、内部异常）；`2` = 用法错
  误。
- 在线段降级：crates.io 查询逐依赖执行，连续三次失败即跳过剩余探测并打
  印说明，在线总预算 120 秒；`npm audit` 发现漏洞时其自身退出码非零属预
  期设计，报告解析 JSON 载荷、绝不把发现项当失败；`npm outdated` 永不调
  用（其逐包 packument 端点在代理环境下不可行）——需要在联网机器上交互
  执行 `npm view <pkg> version`。
- Windows Git Bash：只依赖 bash、coreutils、curl 与 node；JSON 解析只用
  node（零 jq 依赖）；脚本不调用 cargo、不触发构建、不写仓库文件。
- 每周 CI 任务（`.github/workflows/deps-report-weekly.yml`，UTC 周一
  03:00 + 手动触发）把人读与 JSON 双报告归档为保留 90 天的 artifact；该
  任务永不参与 push/PR 门禁。
