# 变更日志

本文档记录 RepoHarbor 的所有重要变更。

格式基于 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
本项目遵循 [语义化版本](https://semver.org/lang/zh-CN/spec/v2.0.0.html)。

## [Unreleased]

### 新增

- 按仓库的每日存储快照：新增 `repo_storage_snapshots` 表，在 RepoHarbor 运行的每个 UTC 日为每个「仓库 × 渡口」组合记录一行，取该组合同步项 `storage_size` 之和（与仓库排行显示的数字同口径），并分列源码与制品两部分；统计缓存任务的每一轮（启动 5 秒后的首轮，之后每 30 分钟）和每次磁盘快照（「扫描磁盘」按钮、UTC 零点的采集）都会整体替换当天的行，因此每个组合恰好保留一行最新数据，同步项全部被删除或移走的组合会从当天消失，超过 90 天的行自动删除；写入失败只记录一条警告，当天保留上一次的行。该表为 `GET /api/stats/storage-top-repos` 的 `with_growth` 参数（按仓库的增量排行）提供数据
- 仓库排行按增量查看：存储统计页的「仓库排行」卡片在标题行新增三态切换（「总量」为默认且显示不变；「近 7 天增量」；「近 30 天增量」），按每个「仓库 × 渡口」组合相对 N 天前快照的同步项占用变化排名——数据来自 `GET /api/stats/storage-top-repos` 新增的可选查询参数 `with_growth`，它为每一行追加 `growth` 对象（`7d` 与 `30d`，各含带符号的 `delta`、`rate_pct`、`from_date`、`to_date`、`calendar_days`，数据不足时为 `null`），排行仍是一次请求，不带该参数时响应不变；增量口径下行按增量从大到小排列，缩小的仓库以同色斜纹条表示（方向由带符号的数字表达），每行显示带符号的增量与增长率而不再显示占比，「查看全部」表格的列变为仓库、增量、增长率、总占用，按渡口下钻面板增加「增量」列，窗口不足 N 天的行标注「（{days} 天）」，合计行为「合计 {size} · {count} 个仓库有数据 · 数据截至 {date}」，图例弹层增加增量排行的说明；按仓库的快照不足 2 天时，卡片显示说明「按仓库的每日快照在 RepoHarbor 运行期间记录，累计 2 天后可显示增量。」且所有行标为「数据不足」。平台筛选仍只隐藏行；扫描磁盘或刷新数据时增量与总量一起更新

### 变更

- 测试基础设施：Windows 上 vitest 默认限制为最多 4 个 worker（`frontend/vitest.config.ts` 中的 `maxWorkers`，可用 `VITEST_MAX_WORKERS` 覆盖），避免重型 UI 测试文件在机器有负载时撞上 5000 ms 用例超时；服务端异步任务管理端到端测试（`test_manual_source_sync_e2e`）等待 `TaskCompleted` 的上限由 10 秒放宽到 30 秒；Linux 与 CI 行为及所有运行时行为均不变

### 修复

- 存储统计页：点击「扫描磁盘」后，按钮不再一直停在「扫描进行中...」、进度条不再毫无动静——页面此前从事件流消息的顶层读取扫描的进度与完成字段，而服务端把它们放在事件的 `data` 对象里，导致任何扫描事件都匹配不上、按钮始终不恢复、扫描结束后数据也不刷新；现在页面从事件信封中读取这两类事件（进度条逐个渡口推进，完成事件释放按钮并重新拉取数据），事件流订阅也不再因每次重渲染而重连。设置页的恢复出厂设置对话框存在同样的缺陷，并已用同样的方式修复：现在会跟随重置步骤推进，重置完成时启动重连倒计时，重置失败时报出错误并保持对话框可用
- 存储快照：渡口占用统计失败不再被记成 0 字节——后台统计某渡口目录的线程 panic 或被取消时，扫描此前会继续执行，为该渡口与全局汇总写入 0 个文件、0 字节，在近 30 天趋势图上画出并不存在的「占用归零」；现在该失败会连同渡口 id 记录 error 日志，并在写入任何快照行之前中止本轮采集（先完成全部渡口的统计），上一份快照保持原样；中止时会通知页面——扫描按钮恢复可用并提示失败，而不是停留在「扫描进行中...」直到刷新页面；统计缓存中的程序数据与缓存目录大小采用同样的防护，统计失败时保留上一次的数值
- 每日磁盘快照：RepoHarbor 在 UTC 零点没有运行时，当天也会得到 `storage_snapshots` 的行——启动 30 秒后，只要库中最新快照早于当天，快照任务就补采一次；此前只在表为空时才在启动后采集，只在上班时间开机的安装因此永远得不到按天的趋势点。启动补采之后，任务在下一个 UTC 零点继续并每 24 小时一次（此前全新安装从启动采集时刻起算 24 小时）

## [1.4.0] - 2026-12-16

### 变更

- sysinfo：workspace 声明自 "0.32" 升至 "0.38"（实锁 0.32.1 → 0.38.4），一步顺补 6 个 minor——按依赖政策，0.x 跨 minor 以主版本变更规格评审；0.33–0.38 各版本 changelog 的每一条破坏性候选均已对照本仓仅有的两处调用点，无一命中：负载监控使用的 `System::new` / `refresh_cpu_usage` / `refresh_memory` / `global_cpu_usage` / `total_memory` / `used_memory` 与驱动器列表使用的 `Disks::new_with_refreshed_list` / `list` / `mount_point` / `name` / `available_space` 全部原样存活（0.33 改名的是 `Disks::refresh_list` 成员方法而非构造器，`Disks::list` 要到 0.40 才移除），因此升级以零源码改动落地；锁定文件收敛 9 个包（rayon、crossbeam-deque、crossbeam-epoch 与 windows 0.57 系因 sysinfo 自 0.34 起 `multithread` feature 默认关闭而移出依赖图；objc2-io-kit 为 macOS 目标新入），sysinfo 自 0.37 起要求的 MSRV 1.88 远低于 pin 的 1.97.0 工具链，且 0.38.4 下 workspace 构建零错误、负载监控测试全部通过
- 新手引导：driver.js 依赖自 1.4.0 精确重 pin 至 1.14.0（仍为精确 pin，不带插入符）。1.14.0 中本仓使用的全部 10 个 `driver()` 选项、`paintPopover` 涉及的 9 个 `PopoverDOM` 字段以及箭头与页脚按钮 CSS 覆盖所指向的 popover DOM 类名（`driver-popover-prev-btn`、`driver-popover-next-btn`、`driver-popover-arrow-side-*`）均未变化，因此引导产品代码零改动：唯一编辑在引导测试——`onPopoverRender` 调用补传 1.14.0 hook 选项必填的 `index` 字段。针对 1.14.0 的运行时冒烟证实：popover 仍被覆盖规则命中（新 `driver-popover-footer-btn` 类与旧按钮类并存），箭头经 popover 背景自定义属性仍呈三角，且 popover 现聚焦 Next 按钮，按 Enter 前进引导而非关闭
- 文档整理：`docs/internal/analysis/` 下的十份内部分析文档提炼为一份英文产品决策摘要（`docs/analysis/product-decisions-summary.md`——产品定位、D1–D5 价值评估框架、渡口/Release/同步项 UX 决策日志、交叉分析后的 change 拆分、三份 VOC 裁决（含运行时功能开关方案与架构调整计划）、进度感知分析、Release 同步收尾）并出库，逐字节副本归档于仓库体外；原本指向过程稿的十二处活链（settings、design-philosophy、architecture、roadmap overview 与 value-assessment、contributing，均双语）改指摘要或其节锚点，`versioning.md`、`versioning.zh-CN.md` 与 `RELEASING.md` 的 CI 条款由「平台未确认、条件适用」改写为「CI 运行于 GitHub Actions、无条件适用」
- 存储统计概览页：回应「页面只有三张卡片且大量文字」的反馈，概览标签页改为指标卡 + 图表优先的布局——首屏是 8 张指标卡（数据盘剩余，超过磁盘空间阈值时显示为警示色；RepoHarbor 占用；近 7 天增量；预计写满；可回收缓存，附清理缓存入口；同步项占用；程序数据；仓库 · 同步项），其下是三张图（每个渡口所在盘一个使用率环形图，缓存所在盘不同时另加一个较小的环形图；RepoHarbor 占用构成环形图；近 30 天趋势迷你面积图，无快照的日期连线不断开），再往下一行是仓库排行（占用最大的 10 个仓库以横向条形展示，「查看全部」切换为完整列表）、平台分布环形图（图例可筛选仓库排行）与渡口列表（点击「查看各仓库」进入按渡口下钻）；解释性文字移入提示与图例弹层，「数据采集于」移到标签页行右侧，引导锚点与 `dock_repository` 下钻保持不变，并删除不再使用的磁盘行、次要行、仓库排行表格组件及仅被它们引用的 21 个存储文案键
- 存储趋势面板：「每日明细」默认收起，通过「展开」/「收起」按钮切换；展开后只列出有快照的日期（不再出现「无快照」行），并精简为 4 列——日期、存储大小、相对前一快照的带符号增长（首日显示「—」）、文件数；去掉「增长率」「文件增长」「状态」三列，异常日已在图上标出，点击图下方的异常提示会自动展开明细并定位到对应行
- 存储趋势面板：存储大小与数量两张趋势图的折线（及面积）在没有快照的日期不再断开——通过 recharts 的 `connectNulls` 直接连到下一个有数据的日期，横轴上标记这些日期的空心刻度随之去掉（两张图下方仅显示一次的「区间内有 N 天没有快照」仍是唯一的缺口提示），图下方的异常提示最多显示 3 条，超过时提供「查看全部」/「收起」切换
- 前端测试工具链：强耦合三件套一次性升级——vitest `^2.1.0` → `^5.1.0`（实锁 5.1.2）、vite `^5.4.11` → `^8.4.0`（实锁 8.4.4）与 jsdom `^25.0.0` → `^31.0.0`（实锁 31.3.0），配套 @vitejs/plugin-react `^4.3.4` → `^6.3.0`（实锁 6.3.1），并把 `engines.node` 下限从 `>=20` 提升至 `>=22.12`（vitest 5 要求 Node ≥22.12 且 peer 依赖 Vite ≥6.4）；vite 8 已移除的 `manualChunks` 对象形式迁移为等义的 `build.rolldownOptions.output.codeSplitting` 分组，三个 vendor 分块（vendor-mui、vendor-recharts、vendor-react）保持原有拆分；共享测试 setup 改为导入 `@testing-library/jest-dom/vitest`，因为 vitest 5 删除了根入口匹配器类型所依赖的全局 jest 类型桥；StatCard 网格轨道断言改读 `minmax(0px, 1fr)`，因为 jsdom 31 重写的 CSS 引擎会为零长度轨道序列化出单位

- 工具链：Rust 工具链 pin 自 1.94.0 抬升至 1.97.0（`rust-toolchain.toml` 及 `ci.yml`、`build-release.yml` 中五处 `dtolnay/rust-toolchain@` 步骤），CI/发布工作流的 Node 运行时自 20 抬升至 22（四处 `setup-node` 的 `node-version` 步骤——`frontend/package.json` 的 engines 归前端任务处理）：本地 rustup、CI 与发布构建自此用同一编译器编译，CI Node 运行时落在满足 vitest 5 Node >= 22.12 下限的 LTS 上，为前端测试运行器升级铺路；`Cargo.lock` 逐字节不变（工具链 pin 不移动依赖图），edition 保持 2021、rustfmt 1.97 无任何重排版，且 1.97.0 下 fmt、clippy 与整个 workspace 测试套件全部通过——五处最小改写（core 平台检测一处 `clippy::question_mark`、服务端事件桥一处 `clippy::collapsible_match`、三处 `clippy::unnecessary_sort_by` 排序键改写）让新 clippy 在 `-D warnings` 下零警告
- 存储统计页收尾：存储页引导再弹出一次（版本由 2 升为 3），因为引导第 2、3 步的文案已改为描述「指标卡 + 图表」的概览页；趋势面板改版后不再被任何代码引用的 5 个存储趋势文案键（`storageTrendGrowthRate`、`storageTrendStatus`、`storageTrendNoSnapshot`、`storageTrendAnomaly`、`storageTrendNormal`）从中英两段一并删除
- 文档：存储统计页 E2E 用例文档（`docs/integration-tests/storage-dashboard-redesign/e2e-test-cases.md`）按当前页面更新——8 张指标卡、三张图、带「查看全部」列表的仓库排行条形图、图例可筛选的平台分布环形图、渡口列表、默认收起的 4 列每日明细以及版本 3 的引导——不再描述此前的磁盘行、次级行与前 5 行排行表格

- Rust 依赖：`cargo update` 在全部声明范围内刷新锁定文件——164 项更新、46 项新增、56 项移除（包数 530→520），不改动任何 Cargo.toml 声明，16 项跨版本保持项（axum、tower-http、reqwest、dirs、keyring、sysinfo、sha2 0.10、socket2、tray-icon、winreg、rand 0.8、toml 三件套、thiserror 1.0、windows-sys 0.61）依旧不动；四组传递主位跳变随上游 semver 兼容发版进入，并逐一溯源到声明链——arrow 58→60（sea-orm 2.0.4 引入 sea-orm-arrow 2.0.0-rc.5，其声明 arrow ^60）、zbus 5→6（notify-rust 4.19 声明 zbus ^6）、r-efi 6→7（getrandom 0.4.4 声明 r-efi ^7）与 idna 0.5→1.1（url 2.5.9）——其中 Linux/Unix target 的移动（zbus 6、nix 0.32）由 CI 多 OS 矩阵而非本机 Windows 门禁覆盖；1.97.0 工具链下刷新后的依赖图构建与检查零警告、零弃用，core 测试套件通过，`cargo audit` 报告零漏洞
- thiserror：workspace 声明自 "1" 升至 "2"——crates/core 是唯一直接使用方，4 个 derive 点（ConfigError、SyncError、DbError 与 TaskError，含 `#[error(transparent)]` 变体与 struct 变体 ApiRateLimit 的显式尾参形态）零改动编译通过，thiserror 2.0 官方四条破坏面事先逐条核验均不命中本仓；锁定文件将 workspace 绑定到 thiserror 2.0.21（repoharbor-core 的依赖边为 `thiserror 2.0.21`），残留的 1.0.69 节点仅服务仍声明 ^1 的 Linux/Redox target 传递依赖（tray-icon 链上的 glib 与 cairo-rs、redox_users 0.4）——抬升它们不在本波已批准范围内，依赖报告跟踪的多版本共存数维持 43

### 修复

- 存储概览页：趋势接口失败时，近 30 天趋势迷你图显示「加载趋势数据失败」；此前会显示「暂无趋势数据」，该文案现在只用于接口成功但没有快照的情况
- 存储趋势面板：连点同一条异常提示时，每次都会滚动到每日明细的对应行——此前第二次点击没有反应，并且残留的待滚动日期会在之后收起再展开明细时意外触发滚动
- 存储趋势面板：异常提示的「查看全部 / 收起」按钮与每日明细的「展开 / 收起」按钮带有 `aria-controls`，指向各自控制的区域
### 安全

- 前端 `npm audit`：工具链升级加上锁内传递依赖刷新（`@typescript-eslint` 至 8.76.0、`cross-spawn` 至 7.1.2、`minimatch` 至 11.0.13、`semver` 至 6.3.2）把 devDependencies 告警数从 17 项（critical 3 / high 4 / moderate 10，2026-12-15 实测）收敛到已知残留 2 项——react-router（high，传递依赖）与 react-router-dom（moderate，直接依赖）——其修复版 react-router-dom@7.18.7 属 6→7 跨主版本升级，不在本波已批准范围内；CI 的 `npm audit --audit-level=high` 步骤因此在后续波次裁决该升级前保持红

## [1.3.0] - 2026-12-15

### 新增

- 依赖治理：新增双语升级护栏政策（`docs/contributing/dependency-policy.md` + `.zh-CN.md`）与 `scripts/deps-report.sh` 离线优先依赖分析器——Rust workspace 与成员声明、死声明检测、Cargo.lock 多版本漂移、带精确 pin 检测的 npm 锁定表，外加尽力而为的只读在线探测（crates.io 最新版、npm audit），带 120 秒总预算、三连失败熔断与自动降级；只要产出报告退出码恒为 0——分析器是不设门禁的报告，不是 CI 门禁——并新增每周 CI 任务（`.github/workflows/deps-report-weekly.yml`，UTC 周一 03:00 + 手动触发）把人读与 JSON 双报告归档为保留 90 天的 artifact
- Agent 自主发布的发布与版本协议（T4）：`docs/contributing/versioning.md`（含 `.zh-CN.md`）把原先「编码代理不得升级版本」的绝对禁令改造为协议门控授权——六条禁发红线按廉价在前顺序核验、`check.sh` 门禁发布时点重跑、MAJOR/MINOR/PATCH 推导基于双语 `[Unreleased]` 条目（Removed 非自动 MAJOR）、15 处显性版本承载位加反向 grep 隐性位扫描、发布后两级验证（本地机械验证无条件、CI 平台验证为条件条款）；`RELEASING.md` 与 contributing 双语指南中的三处冲突条款随之改写，`RELEASING.md` 对齐 v1.2.0 发布实操（发布前门禁、双语变更日志、八文件提交清单、`chore(releases):` 提交主题、带注释 tag、分步推送）；`scripts/release-bump.mjs` 把 15 处版本位 bump 落地为仓库工具——fail-fast once 语义、`Cargo.lock` 3 个 workspace 条目、`--dry-run` 预览与 jq-free `--verify`（隐性兜底位报 warning）

### 变更

- `scripts/check.sh` 拒绝无效调用——多于一个参数、`--frontend-only` 与 `--rust-only` 同时传入或未知参数——把用法打印到 stderr 并退出 2（此前多余参数会被静默忽略）；步骤顺序、命令与输出格式不变。新增 `.gitattributes`，保证所有 `*.sh` 脚本在任何换行设置的克隆中都保持 LF

### 移除

- 渡口根路径变更后不再回写渡口的 `path_size`/`path_files_count`：存储统计自 v1.2.0 起取自磁盘扫描快照，这次写入已无任何读取方；随之删除不再使用的 `DockRepository::update_path_size` 方法，数据库列本身保留
- 存储统计页文案收尾（存储统计页改版审查）：中文界面里仍称榜单为「仓库排名」的四处文案——平台标签下方的提示、存储页引导第 2 步、榜单的加载失败提示与空态说明——统一为卡片标题所用的「仓库排行」，英文文案不变；同时从中英两段删除 17 个早已无任何代码引用的文案键：14 个存储 / 磁盘使用键（旧的平台标签页、关键统计与磁盘占用卡标签、旧的仓库排行列表控件、旧的平台图表提示与两个趋势面板标签，如 `storageTabPlatform`、`diskUsageTitle`）与 `sourceCount`、`releaseCount`、`scannedAt` 三个标签

- 存储趋势面板：「区间内有 N 天没有快照」的提示改为在两张趋势图所在行的下方显示一次（横跨整行），不再在每张图下方各重复一次（两张图的快照缺口相同）
- 移除根 `Cargo.toml` 的 `cron = "0.12"` workspace 依赖死声明：三个成员（`crates/core`、`crates/server`、`scripts`）均无 `cron = { workspace = true }` 引用，且该声明从未解析进 `Cargo.lock`，纯属死声明；各处 `pub cron: String` 模型字段保存的是 cron 表达式字符串，与 cron crate 无关
### 修复

- 设置中的未知 `language` 值（例如 `zh-CN`）不再导致整页崩溃：`getTranslator` 对不认识的语言回退到英文，配置上下文把设置或本地持久化的语言值归一到应用认识的三种取值——以 `zh` / `en` 开头的值按对应语言处理，其余按系统语言处理（`auto`）；`en` / `zh` / `auto` 三个合法值行为不变
- 错误兜底页不再依赖路由器与配置上下文：此前兜底页调用 `useNavigate()`，在 `<Router>` 之外会抛错，因此被 `main.tsx` 根边界（包裹各 provider 的那一层）接住的任何错误都会变成白屏而不是兜底页；现在兜底页可以独立渲染（没有配置上下文时使用英文文案），「返回首页」通过把 hash 设为 `#/` 回到根路由（与此前一致，由 `RootRedirect` 按 `default_landing_page` 设置决定落地页），并在未挂载路由器或当前已在根路由时由边界自行重新渲染应用；路由器内部的边界在路由变化时照旧重置，路由级边界行为不变
- 手动触发同步现在提供即时行内反馈：点击「立即同步」的瞬间即写入乐观「同步中」状态与预览相位——先于预览 POST 往返返回——按钮随即禁用、切换文案（预览窗口期显示「预览中」，确认执行后显示「同步中…」）并显示 MUI 原生加载指示器，不再在响应到达前保持可点且行内毫无变化；渡口中心页（其本地列表此前从未被乐观通道写入）与同步项管理页、仓库页的行一样把活动相位视为 busy，状态徽章在首个任务事件到达前把预览窗口标注为「预览中」，预览 POST 被拒绝或未返回任务 id 时行回滚到点击时的状态，相位在一切终态路径上清除（SSE 终态、REST 轮询兜底、release 预览弹窗取消与任务取消），相位驱动的 busy 状态不再超出其流程生命周期
- 预览弹窗现在显示自己属于哪个仓库：Release 与源码同步预览弹窗的标题携带被预览条目的 DbItemNamer 形态名称（`owner/repo (branch)` / `owner/repo`，逐级回退到分支与条目 id，分支像后端一样先 trim），由三个调用方视图经共享的 `formatSyncItemName` 工具统一解析，弹窗标题与 `sync_completed` 事件的 `item_name` 一字不差；源码确认弹窗原有的弱归属副标题上移进弹窗标题（同一归属信息、层级上移、不再两处渲染）；同时，已有预览弹窗待处理时再发起单行手动同步会在入口被直接拒绝——handleSync 入口与 SSE 交接两道守卫均读取弹窗槽位的 ref 镜像，陈旧闭包无法绕过——给出诚实的「已有预览待处理」提示与失败终态，而不是静默覆盖丢弃先到预览的数据；被拒预览的 preview_id 留在后端缓存供手动重新触发，其行状态释放回 idle，autoExecute 批量流（不经单槽弹窗）不受影响
- 同步成功提示现在报出是哪个条目完成，且不再成堆叠放：全部 8 处完成调用点（`useSyncItemOperations` 的 7 条 SSE 路径加 `useTaskSubscription` 的 REST 轮询兜底）经共享 helper 归属其 toast——先查调用方视图的条目名，再退 `source_path` 尾段+分支的条目回退名或确认槽位停放的名称，最后退匿名「同步完成」键，绝不臆造名称——并统一携带 `sync-completed` 聚合组；应用的 toast 队列提取为 `useToastQueue` hook，同组 success 在固定 2000ms 短窗内并入首条（条目 id 与自动消失计时不变——条目不重挂即计时器不重置），自第 2 条起消息改写为「N 个同步项已完成」，聚合态（N≥2）挂「查看通知」入口直达通知中心；error / warning / 无组 success（如移动成功）与异组永不聚合，既有 5 条上限与 error 置顶作用于聚合后的条目流

## [1.2.0] - 2026-12-15

### 新增

- 冲突 409 全站呈现为友好双语提示（Wave O）：前端消费 Wave N 铺就的全站 `error_code` 词汇表——全部十个冲突码（`migration_failed` / `migrating` / `migration_in_progress` / `migration_state` / `not_migration_failed` / `sync_running` / `path_conflict` / `path_exists` / `cross_dock` / `snapshot_in_progress`）在通用 `toastError` 兜底（一切非拖放流共用的路径：条目创建/编辑/删除、渡口编辑、发起同步、清理缓存、存储操作）中以 code 优先各自映射为可行动的本地化文案——同步运行中提示稍后再试、渡口迁移失败指明先到渡口页面恢复、路径冲突建议更换路径、快照采集提示等待；原始后端消息保留为括号内的详情后缀，友好标题与原始技术文本双呈现——此前这些冲突 409 落入通用冲突文案，原始英文串（"sync_in_progress"、"Dock is in {} state…"）作为唯一可辨识信息直抵中文界面用户；未知 code 与无 code 的旧版 409 保持既有 category 驱动映射零变化，拖放移动流保留其 ER-24 专用分诊文案
- 同步异常域打磨（Wave L）：大量删除阈值成为可配置项——`mass_deletion_threshold_percent`（百分比，1-100，默认 50）经设置 API 范围校验、DB 设置仓库与配置导入导出全链贯通（与 `anomaly_threshold_percent` 完全同链），预览异常检测与全量同步守卫两条检测路径解析同一设置值，确认面与守卫因此永不失配：删除占比严格高于配置阈值即挂起（默认 50 保持既有行为），介于配置值与旧的硬编码 50% 之间的占比现在按配置如实放行或挂起；预览检出的许可证类型变更同时补上细节渲染——「旧 → 新」许可证类型迁移连同受影响文件——出现在一切格式化同步异常的表面（单行确认对话框、批量失败 reason 及其 toast），不再只是一行无从检查的「许可证类型变更」标签
- 存储：新增磁盘行组件，逐盘显示已用 / 总量、剩余空间、RepoHarbor 占用、预计满盘天数与近 7 天增量，并带渡口子行
- `GET /api/stats/storage-overview` 新增 `snapshot_taken_at`（T1）：最近一次完成的磁盘扫描快照的写入时刻（`YYYY-MM-DD HH:MM:SS`，UTC；没有快照时为 `null`），客户端可据此显示「数据采集于 …」——此前被当作「最近快照」展示的时间实际是统计缓存的刷新时间（`last_snapshot_at`，含义未变）
- 存储：新增前端存储指标推导模块（盘占用、预计满盘、按日历天数的日均、占比、新鲜度）并补充可选字段 `snapshot_taken_at`
- 一键仓库检查脚本：`./scripts/check.sh` 按固定顺序运行格式化、前端构建/测试/lint、clippy 与 Rust 测试，任一失败即停止；Windows 上若未设置 `CARGO_BUILD_JOBS`，脚本会把 cargo 并行度限制为 4
- 列表筛选同步到 URL（H22，Wave K）：同步项管理页、仓库页的同步项列表与任务历史的筛选现在经此前零调用的 `useUrlState` 钩子写入 URL search params——筛选视图可分享、可收藏，后退/前进或经分享链接进入即恢复，不再因刷新丢失（三处页面此前均为本地 state，任务历史更仅在挂载时读一次 `filter` 参数、变更从不回写）；同步项管理页将搜索/状态/类型同步为短键 `q`/`status`/`type`，并把既有深链键 `repo_id`/`dock_id` 升级为双向筛选（深链进入照常生效并照旧驱动全局选中仓库，而在页面筛选中改选仓库只回写 URL、不触碰全局选中——T18 语义与从前一致）；仓库页同步项列表采用同组 `q`/`status`/`type` 键，与该路由既有的 `search`/`filter`/`open` 参数共存互不冲突；任务历史的状态沿用旧键名 `filter`（既有 `/tasks?filter=…` 深链继续生效）并新增 `repo`/`dock` 键；「全部」选项会删除对应参数、URL 保持精简；task_id 定位 Chip（H17a）不受影响，清除时保留已同步的筛选；搜索框键入采用 replace 导航语义（`useUrlState` 的 update 新增可选 `{ replace }` 导航参数）——一次查询不再逐键留下历史记录，而筛选下拉仍为 push、状态切换可后退回溯；排序按范围纪律保持本地 state、不入 URL
- 引导机制新增锚点就绪重评估（T21b 审查 FAIL-2 的正式修复）：`data-tour` 锚点要等数据落地才存在的页面、以及自行上屏的元素（如渡口栏），现在会派发新的 `repoharbor-tour-anchors-ready` 窗口事件——存储统计页在初始加载成功后派发（此前该页先整页转圈、失败则为错误提示，锚点均不在），渡口栏则在栏自身挂载时派发——引导 provider 随即对当前路由重跑与路由变更完全同一条链的到期检查，待触发引导在锚点上屏的瞬间启动，不再等待下一次导航（此前用户停留在 `/docks` 且栏可见时，渡口栏引导只能待触发）；已看过的引导、已关闭的引导与「每次会话至多自动启动一次」的语义原样保留；事件幂等，重复派发只是重跑一次不会自行启动任何内容的检查
- 存储统计专项引导（T21b 重新接入）：`/storage-stats` 上的四步版本化一次性引导——这一页覆盖什么（缓存、程序数据及其增长趋势）、「按平台统计」分布（点击平台即可筛选下方的「仓库排名」）、「仓库排名」榜单，以及「概览」/「趋势」页签（趋势视图可用范围按钮 7 天 / 30 天 / 90 天 / 全部缩小窗口）——四步全部携带目标锚点，因此在页面初始数据加载期间保持待触发且不记已看，页面通知锚点就绪后完整启动，而不是让一个居中步骤在加载转圈页上烧掉唯一一次展示；每个版本至多自动出现一次，且在设置 → 常规的「重新查看新手引导」重置已看版本后会再次自动出现
- 渡口栏专项引导（T21b）：底部渡口栏的三步版本化一次性专项引导，在 `/docks` 触发——渡口栏是什么（悬停图标可查看体积与调度状态、点击进入该渡口）、把仓库拖到渡口图标上即迁移其同步项、通过栏上的「常驻显示」按钮或「显示底部渡口栏」设置让它常驻；三步全部锚定渡口栏本身且以「至少存在一个渡口」为门槛，因此栏未上屏时引导保持待触发且不记已看，而不是对着空处开讲；每个版本至多自动出现一次，且在设置 → 常规的「重新查看新手引导」重置已看版本后会再次自动出现
- 首次使用引导（Wave C）：仪表盘上的六步基线引导用一句话为新用户串起四个核心概念——渡口（同步文件在本机的存放位置）、仓库（要镜像的 Git 仓库）、同步项（决定同步什么、多久同步一次）与任务历史（记录每一次同步的结果）——并通过侧边栏导航项上的 `data-tour` 定位锚点逐一高亮对应入口；引导只在新功能或重要更新上线时自动出现一次，设置 → 常规页新增「帮助与引导」分区，提供「自动显示引导」开关与「重新查看新手引导」按钮；引导机制自带版本号（版本提升后对已看过的用户再次出现）、居中兜底步骤与目标元素不在当前页面时的自动跳过（窄屏上侧边栏收起时，指向侧边栏的步骤因此被跳过）
- 任务历史列表三能力收口（H17a，Wave E）：运行中的任务行新增一键「取消」操作（停止圆图标按钮，调用既有的 `POST /api/tasks/:id/cancel`——此前取消必须离开任务历史页；渲染与点击之间任务已结束的 404 竞态以警告提示并刷新列表，取消请求在途期间按钮禁用防双击）；来自通知、仓库抽屉或仪表盘的 `/tasks?task_id=` 深链现在把查询精确过滤到该任务（`GET /api/sync-tasks` 新增 `task_id` 参数），页面显示「任务 <id>」定位 Chip，其 ✕ 清除参数并恢复全量列表——此前仅当前页恰好命中时该行加底色，任务不在当前页或当前筛选下时用户看到普通列表、无定位无提示；CSV 导出改为按当前全部筛选分页循环拉取（limit 20、offset 递增），安全上限 250 页 / 5000 行——完成提示报实际导出行数，达上限如实提示截断，任一页失败即中止导出、不写半量 CSV（此前按钮只导出当前页 20 条且无任何提示）
- 任务历史失败行内重试（H17b，Wave E）：失败与中断任务行新增一键「重试」操作（重播图标按钮，取回在途期间禁用防双击），先取回该任务对应的同步项（`GET /api/sync-items/:id`）再交给既有同步机械——预览后自动执行、沿用标准进度提示，新任务终态后经同一 hook 刷新任务列表；恢复一次失败同步此前要三跳（找到仓库 → 打开抽屉 → 找到条目 → 手动触发同步），现在从历史行一键直达；重试时同步项已删除（404）的行内显示「条目已删除」提示并禁用其重试按钮，不再留下死端（仓库链接单独指向无果页面，且此前该行无任何提示）；其他取回失败以错误提示反馈
- 任务历史仓库名深链直达仓库抽屉（ER-30 残余）：点击任务行的仓库名现在跳转到 `/repositories?search=<名称>&open=drawer`，搜索恰好唯一命中一个仓库时，仓库页直接打开该仓库的抽屉（选中经由与行点击相同的全局共享状态生效，打开后随即从 URL 移除 `open` 参数，防止前进/后退导航再次触发）——此前用户到达后只看到搜索结果列表，仍需自行找到行、再开抽屉（三跳残余）；命中为零或多个时保持现状、显示筛选列表由用户自选；同步项已删除的行（H17b「条目已删除」死端）仓库名改为弱化纯文本而非链接——该深链对找回已不存在的条目无意义
- 全局仓库页批量移出渡口（T14）：在 `/repositories` 勾选仓库并点击「移出渡口」现在会打开提案对话框——仓库可属于多个渡口，因此每个选中仓库按其所属渡口列出复选框（默认全选），并在执行前展示按渡口分组的影响面汇总（「渡口X: repoA, repoB」）；未关联任何渡口的仓库被排除并明确标注；移出会删除该渡口下此仓库的全部同步项（本地文件保留），同名渡口或渡口列表中查不到的渡口名对应复选框禁用以防误删；有同步任务运行中的条目按既有机制落入批量失败清单、可重试——此前移出渡口仅在渡口详情页可用（那里渡口已知）
- `migration_failed` 渡口恢复：`POST /api/docks/:id/recover` 清除此前将渡口锁死为不可编辑/不可删除/不可加仓库的迁移失败终态（ER-20）——恢复保持已存储的路径/命名配置与当前文件布局，且不重试失败的迁移；渡口列表行与渡口中心视图在失败徽标旁提供「恢复」操作，确认弹窗如实说明上述语义；迁移中或非失败状态的渡口返回 `409`；API 参考文档（中/英）已同步记录该端点
- 同步项创建/编辑弹窗重组为四步向导（基本信息 → 同步内容 → 执行策略 → 存储目标），字段按关联性归组、步骤标签可点击直达、Enter 推进、脏检测取消确认；创建时新增「手动」频率档（提交 `sync_frequency: null`）并预填所属渡口的默认频率
- 未读失败通知全局横幅（FB-38）：调度器触发的失败与手动失败此前共用一条静默路径——都只进通知中心，无 toast、无任何主动暴露，夜间调度失败后次日打开应用毫无提示，直到用户主动翻通知中心才知道；存在未读的 error 级通知（sync_failed / auth_failed / disk_warning / quota_exceeded）时，连接横幅与启动横幅旁现在会挂一条一次性错误横幅，如实报告未读失败通知条数，并提供「查看通知」按钮一键直达通知中心；关闭只隐藏当前这一批——新的失败通知 id 到达后横幅重新出现，全部已读后自然消失。该横幅与启动失败横幅（T12/ER-12）刻意分离：后者报告启动数据加载失败，本条聚合通知未读——语义独立、并列挂载
- 存储：为重设计后的存储看板区块（磁盘行、仓库排名、次级行、缓存清理、趋势面板）补充中英文界面文案
- 存储趋势：新增趋势面板，工具条分组，汇总行上移（日均按日历天数计算），「全部」返回全部历史，异常提示移入图表卡并写明日期与指标，标注快照缺口，每日明细限高且表头吸顶
- 存储：在磁盘行之下新增次级行——缓存与程序数据所在盘（仅当其与渡口盘不同时以单行文字展示，行标签带程序数据说明提示，程序数据位于另一块盘时附注说明）、可回收行（同步缓存占用及其说明提示、上次清理时间及缓存保留天数提示，以及复用设置页 `api.clearCache()` 接口及其运行中/失败分支的带确认的清理缓存入口），以及平台行（overline 小标签；单平台为一行文字，多平台为可筛选的紧凑 Chip——选中平台可筛选仓库排名）
- 存储：新增仓库排名组件，默认显示前 5 行的大小与占比，支持按渡口筛选与「查看全部」原地展开，按渡口下钻改用 `dock_repository` 分组
- 存储：存储统计页改为由区块组件组装——概览标签页用单个两栏网格承载磁盘行与次级行（缓存与程序数据所在盘、可回收空间、平台行）居左、仓库排名居右，`md` 以下退化为单栏；页头只保留「扫描磁盘」一个主操作，「刷新数据」与数据来源标识移入旁边的次级菜单，并移除页头下方与标题重复的面包屑行；按渡口下钻的入口移到磁盘行的渡口子行，旧的、恒为空态的下钻面板已删除；趋势标签页接入新的趋势面板组件；进入页面时不再重复请求平台拆分、仓库排名与全局趋势数据——共享数据（统计概览、附加概览、磁盘用量、设置）、平台分布与每个渡口的 30 天趋势在每个刷新周期内各请求一次并传给各区块。

### 变更

- 关机守卫 409 纳入错误码体系、迁移失败文案升级为可行动（Wave P）：`POST /api/server/pause` / `resume` 的关机守卫——API 中最后一处纯文本 409——现在返回标准冲突 `ErrorResponse`，携带 `error_code: "server_shutting_down"`（状态码、消息与类别不变；该码同步进入错误参考的冲突词汇表与前端友好文案词汇表，按警示级瞬态守卫档映射）；通用冲突码文案中 `migration_failed` 由警示级提示升级为错误级，并附带「查看渡口」动作直达渡口中心页——与拖放移动流的分诊同为恢复优先导向，但因通用路径无渡口 id 而不带具体渡口深链（其余十个冲突码保持警示级、无动作的映射；move 流本身未改动）
- 全部冲突 409 响应现在携带机器可读的 `error_code`（按成因的语义分类），把 move 端点（ER-24）的机制铺到全站：渡口迁移守卫标注 `migration_failed` / `migrating` / `migration_in_progress` / `migration_state` / `not_migration_failed`，同步运行守卫（条目状态、任务管理器拒绝、编辑/删除/取消/清缓存/重置守卫）标注 `sync_running`，其余守卫标注 `path_conflict`、`cross_dock`、`snapshot_in_progress`——前端与工具可按成因精确分诊任意 409；响应其余字段（含消息）零变化，无 code 的旧版 `Conflict` 响应字节级不变，既有消费者零影响（完全向后兼容）
- 搜索输入 300ms 防抖回写（M2）：同步项管理页与仓库页同步项列表的搜索框在键入期间由本地值受控——输入即时回显，`q` 参数（仍为筛选唯一真源）经新的 `useDebouncedSearchValue` 钩子在键入停顿 300ms 后一次写入，大列表不再逐键重渲染、逐键重过滤；清空搜索框（值变为空）立即回写、不等防抖窗口；外部 URL 变化（后退/前进、深链）照常回同步输入框并丢弃未决写入，卸载视图时未决写入随之丢弃——`useUrlState` 钩子本体与下拉类筛选（状态/类型/渡口，保持即时回写）均未改动
- 存储统计页新手引导随页面改版更新（存储统计页改版 T6）：`/storage-stats` 的四步引导保留原有步骤与锚点（Tab 行、平台行、仓库排名、再次回到 Tab 行），文案改为描述页面现在真正展示的内容——渡口所在磁盘有多满、哪些仓库占用最大以及可以回收多少空间（第 1 步）；平台行只有一个平台时显示为一行说明、平台不少于两个时显示为可筛选仓库排名的标签（第 2 步，取代已随改版移除的「按平台统计」图表的旧文案）；仓库排名默认显示前 5 个及其体积与占比、「查看全部」在原位展开、点击仓库打开其同步项（第 3 步）——引导版本号由 1 升为 2，看过旧版引导的用户会再看到一次更新后的引导；引导同时以「至少存在一个渡口」为前提：没有渡口时页面显示整页空态，平台行与仓库排名两个锚点不会挂载，否则引导会只带着 Tab 行锚点启动并以这种截断形式被记为已看；改版后不再被引用的 33 个文案键（旧的关键统计、源码/制品、缓存目录、程序数据与平台图表标签）已从中英两段一并删除

### 修复

- 向导字段按心智模型重组（H21）：分支字段从「基本信息」步移入「同步内容」步——「同步什么」的两项选择（分支与子目录）同处一步配置，不再拆在两步（字段状态、分支列表加载与错误提示随字段迁移；步数、顺序与校验不变，编辑模式向导在新位置照常拾取该字段）；第 0 步渡口提示现在说明该选择的路径后果——存储路径由此渡口与命名策略决定、后续步骤有预览——并复用既有路径解析逻辑在渡口字段下方内联展示解析出的主路径轻量预览；执行策略步的代理字段归入新增「网络访问」分组标注（代理是网络配置而非调度策略——同步超时移至分组上方，分组内仅代理）；两个同步类型选项各在类型下拉下方配一行内容差异说明（源码同步所选分支的全部文件、发布仅同步 Release 附件），让不可逆的类型选择讲清各类型实际同步什么，而不再只讲不可更改
- 存储统计与磁盘用量如实汇报（T1）：`GET /api/stats/storage` 的渡口占用与文件数现在取自该渡口最近一次磁盘扫描快照——没有快照的渡口回退为本次请求遍历一次渡口目录——不再取自最近一次源码同步的目录大小（一个渡口有多个同步项时被少报、且随每次同步跳变），源码同步也不再把同步项目录写进渡口的 `path_size`/`path_files_count`；制品同步在下载成功后测量制品目录并记为同步项的 `storage_size`（此前从不测量，「制品占用」恒为 0 B），测量失败时保留原值、也不影响同步结果；`days_until_full` 现在用接口所报告的那块盘的剩余空间，除以同一块盘上各渡口目录最近 30 天的日增速（至少 3 个快照点）——另一块盘上的渡口不再把第二块盘混入公式，数据不足或增速不为正时返回空值；`GET /api/disk-usage` 不再按完成顺序把测量结果与渡口错位配对——并发测量携带所属渡口 id 并按 id 配对，不同磁盘上的渡口其容量/已用/可用记到正确的渡口下，测量失败的渡口以默认值 0 呈现
- 导入的同步项现在即时链接到仓库（FB-27）：配置导入插入同步项时 `repo_id` 写 NULL 而仅存 `repo_url`，仓库抽屉任务页又按 `sync_items.repo_id` 联查——导入配置产生的条目对一切按仓库过滤的任务查询永远不可见；导入流程现在把每个新插入的条目按 repo_url 与 git_repositories 的 url 精确匹配并即时回填 repo_id（url 形式差异——尾斜杠或 .git 后缀——不链接；该匹配键与运行时仓库查重及导出侧一致——导出本就把仓库的规范 url 写入 repo_url；仓库未随配置导入的条目保持 `repo_id` NULL 且不阻断导入，全量导入仍先清空 git_repositories 再链接，其条目如实保持未链接），遗留 NULL 行由 m20261214 迁移以同一匹配补链——导入配置后，仓库抽屉的任务历史现在能看到这些条目
- 重建仓库时即时补链其孤儿同步项（FB-27 收尾）：全量导入清空 git_repositories 后条目如实保持 `repo_id` NULL，用户之后重建同 URL 仓库时，这些行要等下一次导入或迁移才被补链——期间仓库抽屉按仓库过滤的任务查询始终看不到它们；`POST /api/repositories` 现在在新仓库行插入后，立即把 repo_url 与该仓库 url 精确相等的全部未链接条目补上 repo_id（精确匹配——与导入侧链接、m20261214 迁移及导出侧同用一把钥匙，尾斜杠或 .git 后缀的形式差异仍不链接），且补链尽力而为——失败仅告警、绝不让创建本身失败；URL 已存在时仍直接返回既有仓库、不做补链
- 同步异常改走确认对话框（U4a）：大量删除等预览阶段检出的同步异常此前只以一条 6 秒的错误 toast 闪现——无仓库归属、无删除计数、无从干预，且预览（连同 preview_id）被直接丢弃，绕过了普通预览本已使用的 IN-08 确认对话框；单发手动同步现在把这些异常连同条目归属、删除计数（已删除/总数及比例百分比）、完整变更清单与风险说明一起送入该确认对话框，确认后按停放的 preview_id 真实执行同步，且该执行经 `POST /api/sync/execute` 的 `force` 标志放行——否则 mass-deletion 守卫会再次拦截确认后的执行并再次挂起条目，而不是应用用户已确认的变更；批量路径（全部同步、批量同步）保持以批量进度对话框为唯一确认面并结算为失败，但失败 reason 现在以条目名开头并携带计数；toast 文案不再宣称「同步已暂停」——从未有任何调度被暂停，被中止的只是那一次预览——改为「本次同步已中止」（无消费者的 `syncPaused` 死键已删除）
- 仅迁配置可指向已占用路径且 `migration_failed` 拖放全流一种说法（H2，ER-24 审查池收尾）：move 端点的存在性门此前拒绝一切目标路径已存在的迁移，仅迁配置（`move_files: false`）也不例外——后者完全不触碰文件系统（无重命名、无复制、也没有被覆盖对象），目标已占用恰是冲突对话框「仅迁配置」模式对应的「文件已预置」合法场景；存在性门现在只在迁移确实会向已占路径放置文件（`move_files: true`）且未获显式 `overwrite` 同意时拒绝，条目间跨渡口检查保持无条件守卫，冲突对话框三种模式（跳过 / 仅迁配置 / 覆盖）对 `path_exists` 409 由此全部成为诚实解法——跳过维持原位、仅迁配置重新指向预置文件、覆盖替换目标文件；拖放流程的 `migration_failed` 两处表面——T18 拖放前置检查与 ER-24 在途分诊（拖放直落、模式确认与行级「⋮」菜单共用同一分诊）——此前文案分裂（一条点名渡口并带「去恢复」操作，一条泛泛而谈不带渡口名），现统一为带渡口名的同一条文案、同一「去恢复」操作直达 `/docks/:id`，孤立的泛化键已从双语中删除
- 拖放迁移的 409 按成因四类分诊，不再一律误弹文件冲突三选一（ER-24）：move 端点的 5 处 409 实为四类语义，但拖放流程此前把任何 conflict 409 都当文件冲突处理——包括渡口迁移失败、同步运行中、跨渡口路径重叠，这些都不是三选一对话框能解决的（T18 的拖放前置检查留下的 TOCTOU 残余）；move 端点现在为 409 附带机器可读的 `error_code`（`migration_failed`/`sync_running`/`path_exists`/`cross_dock`，加仓库入渡口的同源 409 一并对齐），前端据此分诊——只有 `path_exists`（及无 code 的旧版冲突，向后兼容）才打开冲突对话框，需要恢复的渡口给出直达渡口页的错误提示，同步运行中与跨渡口重叠给出各自的如实警告；同一分诊覆盖拖放模式确认与行级「⋮」菜单两条路径。冲突对话框的「覆盖」模式同时落到实处：此前对话框重发的是同一请求，而服务端的存在性检查无条件先行，覆盖/仅迁配置重试必然复现同一 409（唯一诚实选项只有跳过）——move 端点现在接受 `overwrite: true`，放行任务以覆盖方式真实替换目标文件（复制覆盖 + 移除源目录；目标中源不存在的文件会保留），跨渡口冲突仍无豁免、一律拒绝
- 常驻任务在 panic 后自动重启（T19c）：把任务事件转换为同步通知的事件桥、通知持久化与托盘语言中继此前由普通的 `tokio::spawn` 启动——panic 虽被捕获，但之后再没有代码查看这个任务，于是一次 panic 就让任务一直停在那里、对应的功能随之停止，直到服务重启才恢复，而服务其余部分仍在运行，也没有任何日志指明是哪个常驻任务死了；这三个任务现在经 panic 监督器启动：每次 panic 都记为一条结构化 `error` 日志，带上任务名、第几次尝试与重启延迟，panic 消息中的凭据已被脱敏，随后在一秒后重新启动任务（因此每次运行都 panic 的任务最多每秒失败一次，不会空转）；任务因事件通道关闭而自行结束的不会被重启，每次重启都会重新订阅事件流
- 拖拽迁移在涉及本地文件时询问迁移方式（T13）：把仓库拖到渡口会迁移其同步项，但拖拽流程此前硬编码为仅迁配置——带本地文件的项的文件永远留在源渡口，而行级「⋮」菜单早已提供「仅迁同步项 / 连同文件迁移」两档选择；当待迁移项中有带本地路径的项时，拖放现在先弹出预览对话框（逐项列出仓库、类型、分支与本地路径），以与行级菜单一致的两档单选在发出任何请求前询问迁移方式，对话框期间渡口栏驻留在目标渡口上，「确认」按所选模式执行迁移并沿用既有成功提示与「查看同步项」操作，「取消」只弹 info 提示、不发出任何请求（渡口栏随后下沉——用户已明确放弃本次迁移）；待迁移项均无本地路径的仓库拖放仍为直接仅迁配置（零回归），确认迁移途中遇到 409 文件冲突仍转入既有冲突对话框的「跳过 / 仅迁配置 / 覆盖」流程（不变）
- 限流 toast 活体倒计时且启动失败持续可见（T12）：被限流的操作此前把解析出的重置窗口显示为一串写死的秒数、从不跳动（且 toast 早在窗口到期前就自动消失——warning 默认超时只有五秒）；toast 现在把解析出的重置秒数贯通到渲染层，附上逐秒递减的活体倒计时，归零时自动收口，并把 toast 生命周期拉伸到整个等待期——用户看到的数字始终是真实的剩余时间（无限流窗口的 toast 渲染零变化，也不会自动重发同步）；启动数据加载失败此前接线的是一条永远无法触发的瞬态 toast（错误路径不可达，界面实际只会静默停在空数据）——现在改为在连接横幅旁挂持久错误横幅，带失败摘要与重试按钮（重跑启动加载期间按钮呈忙碌态，成功后横幅消失），关闭横幅只隐藏当前这次失败：再次失败时横幅重新出现
- 同步结果事件与任务记录保持一致（T19）：用户取消的同步不再计入失败、也不再以失败上报——改用独立的 `sync_cancelled` 事件通知，不再产生错误通知；Release 同步因校验和冲突进入 `awaiting_confirmation` 待确认状态时发送 `sync_awaiting`，用户做出决定或关闭待确认任务后，随后发送与任务最终状态一致的事件（保留现有/跳过不匹配且确有保留本地文件 → 携带待确认任务 `task_id`/`item_id` 的条目级 `sync_partial`；覆盖 → 按执行该决定的这次同步的实际结果上报；关闭 → `sync_cancelled`）；渡口批次通知只统计真正的成功与失败——待确认、部分完成、取消、中断均不计入——所报成功数与失败数与事实一致；worker 发生 panic 时任务以通用原因标记为失败、同步项状态被复位，可立即再次同步，并发送使任务结算的终态事件
- 渡口拖放落点反馈闭环（T18）：把仓库拖到渡口栏上松手后，先确认落点——目标渡口图标保持高亮并完整播放 300 毫秒的落定动效（迁移请求更快返回时也不会被打断），仅在迁移请求进行期间渡口栏显示「正在迁移到 <渡口>...」，渡口栏保持可见直到迁移结束、结果提示出现后才下沉，不再在松手瞬间消失；未命中、失败或取消的拖放会让渡口栏再停留 5 秒以便重试，在图标之间的空白处松手会提示「请对准渡口图标」（拖拽经过空白处时渡口栏有轻微的底色提示），迁移失败的提示带「前往渡口」按钮，拖到因迁移失败而被锁定的渡口时会在发起请求前直接给出带「去恢复」按钮的提示，不再弹出文件冲突对话框；成功提示的「查看同步项」按钮通过新增的 `dock_id` URL 参数打开按该渡口筛选的同步项页面（只作用于本页的渡口筛选，不改动全局选中的仓库）；渡口栏仅因拖拽而浮出时，栏上提供可将其设为常驻的图钉按钮，一次性提示补充了「可以常驻显示、可在设置中开关」的说明，按钮文案由「试试」改为「常驻显示」；仓库行拖拽把手的提示改为「迁移同步项」语义（不再是「拖拽排序」）；渡口图标放大时与相邻图标保持至少 4 像素的间距（计入放大图标的描边与落定圆环）
- 轮询兜底不再呈现与事实不符的状态（T19）：同时失去事件流的任务数超过轮询槽位时，超出槽位的任务此前会弹出「连接数已达上限 — 使用轮询回退」的提示，实际却没有任何轮询在运行，于是对应的同步项一直显示「同步中」直到手动刷新页面——现在这类任务会排队等待槽位（每 3 秒重试一次，最多等待 1 分钟），等到槽位后开始轮询；等待超时则停止跟踪该任务：清理其活动任务与进度状态、复位同步项状态并从服务重新读取列表，同时以警告如实提示「已停止跟踪此任务，请到任务历史查看进度」，并提供跳转到任务历史的操作按钮；取消排队中的任务（或全部停止）会立即将其移出队列。轮询达到次数上限仍未读到终态、以及服务端已不存在该任务这两个分支，现在同样会刷新列表并复位同步项状态（此前同步项停留在旧状态）；任务不存在改为依据 HTTP 状态码 404 判定，不再匹配错误消息中的「404」字样，因此引用了 404 的 5xx 或网络错误会被重试而不是误判。页面刷新后的恢复轮询遇到网络错误会继续跟踪任务，连续 3 次读取失败后才放弃（此前一次失败即把任务移出跟踪）；任务不存在（404）时仍立即停止并移出跟踪，且由于这并非轮询故障，不再显示「任务状态轮询失败」横幅（此前任何错误包括 404 都可能触发该横幅）
- 同步任务终态后的全局状态刷新（T17）：同步终态事件（`sync_completed` / `sync_failed` / `sync_partial` / `sync_awaiting` / `sync_cancelled`）统一汇入节流刷新总线——同一时间窗内的多个终态事件合并为一次尾部刷新，统一刷新仓库列表、同步项与侧边栏运行任务角标；此前在同步项页触发同步成功后，仓库页仍显示「未同步」，需手动刷新页面才更新，现在仓库页挂载时也会重新拉取仓库列表；仓库抽屉：任务列表随任务终态自动重拉，历史加载失败时显示可重试的「加载失败」错误态（区别于「暂无同步任务」空状态），状态以本地化、带规范状态色的徽章显示而不再直显英文枚举值（`not_synced` 补充显式颜色映射），「最近同步」取各同步项最近完成时间，无记录时显示「未同步」（此前取最新任务的开始时间，且无任务时直接隐藏），为含多个同步项的仓库保存计划时会对频率不一致给出警示并要求确认、明示将应用到全部 N 个同步项（此前静默批量覆盖）；用户取消的同步在通知中心显示为 info 级「已取消」，不再记为失败（实时通知与重新加载后的记录一致），且不再抬高未读角标；通知的「查看详情」等操作按钮现在真正跳转到目标页面（此前仅关闭抽屉），任务类通知链接携带 `task_id` 定位到 `/tasks` 上对应的任务；页面恢复轮询的终态集合补齐 `awaiting_confirmation` 与 `partial`（与任务订阅共用同一终态表），存在待确认任务时轮询一次即停
- 渡口栏成为渡口操作主入口（T15）：默认常驻屏幕底部，拖拽仓库时无论设置开关与否始终浮出（此前拖拽面被设置项门控）；侧边栏纯导航化——移除内嵌渡口列表、渡口右键菜单与删除确认弹窗，渡口管理集中于 `/docks` 页面与底部渡口栏（仅侧边栏渡口列表使用的 i18n 键已清理）；设置开关文案改为「显示底部渡口栏」并在帮助文案中如实描述新行为；触屏设备支持长按 250ms（5px 位移容差）激活拖拽
- 渡口默认频率写入侧校验：`POST`/`PATCH /api/docks` 对非空且无法解析的 `default_sync_frequency` 现在返回 `400`，不再静默接受（此前非法默认值会让所有新建同步项静默变为手动，T2 Note-3）；`null` 与空字符串仍表示清除默认（=无默认），合法格式与同步项侧一致
- 任务历史「类型」筛选真实生效：`GET /api/sync-tasks` 新增 `task_type` 参数（读取任务运行时快照——`sync` 覆盖非 release 项含遗留快照、`migrate` 覆盖 release 项、未知取值返回空列表），前端既有筛选早已在发送该参数；手动 Release 同步的 e2e 测试改为对 GitHub API 的本地 mock 运行而非真实网络——离线/代理环境下稳定通过且断言更强（字节级校验）
- 导航术语统一（T16）：同步项页面在所有 chrome 同名——侧边栏、面包屑与起始页选择器统一改用 `navSyncItems` 键（「同步项」/「Sync Items」，此前侧边栏与面包屑显示「同步配置」）；`/tasks` 页面四处 chrome 一律「任务历史」/「Task History」（侧边栏图标由回环同步箭头换为可辨的 `HistoryOutlined` 时钟箭头使相邻导航图标可区分、起始页选择器标签、快捷键帮助改说「跳转到任务历史」/「Go to Task History」、仓库状态弹层标题改用 `taskHistory` 键而非「同步任务历史」）；起始页选择器补上缺失的 `sync-items` 与 `docks` 两个选项、完整覆盖全部六条合法路由，设置保存与配置导入接口同样接受全部六个取值（后端白名单此前对 sync-items/docks 返回 400）；快捷键帮助改说「跳转到概览」/「Go to Dashboard」与侧边栏「概览」同名同句式；仓库抽屉「任务」tab 保留简称并新增「任务历史」tooltip；死键 `navSyncConfigurations`/`navTasks` 双语删除并以测试断言防回潮
- 批量同步中的 release 项真实执行（FB-29）：此前批量勾选含 release 项时，每个完成的 release 预览都写入同一个预览确认弹窗槽位——勾选 N 项时 N-1 个预览被静默覆盖（只有最后一项真正执行），而批量进度对话框早已把每项计为完成；批量模式下 release 预览完成现在直接在批量内执行（与 source 项既有的自动执行路径一致），进度计数与真实终态一致；预览或执行失败的项进入批量失败列表可重试；执行遇校验和不匹配的项以「待确认」计入失败列表并照常打开既有冲突对话框；单项手动 release 同步仍走两步预览确认弹窗（零回归）
- 校验和冲突任务不再记为成功：以未决校验和不匹配结束的 Release 同步现在停留在持久的 `awaiting_confirmation` 待确认状态（任务历史以橙色「待确认」徽章展示、可按该状态筛选、冲突原因随任务详情带出），由用户后续的三选一动作按实际结果落定（覆盖 → 成功；保留现有/跳过不匹配且确有保留文件 → `partial` 部分同步），冲突对话框的显式取消现在会通过 `POST /api/tasks/:id/cancel` 真正取消持久化任务而非仅弹提示；待确认任务不阻塞同一同步项的新同步、重启后不被孤儿任务回收触碰，`GET /api/tasks/:id/status` 响应新增 `error_message`/`error_category` 字段，REST 轮询兜底可解释任务结束原因
- 编辑模式锁定同步项类型（及仓库/渡口）并附解释提示——类型/仓库/渡口切换确认此前是静默假动作（`PATCH /api/sync-items` 从不应用这些字段）；创建模式的类型切换确认现在如实列出将重置的字段；目标路径表单在创建完成后立即可达（弹窗保持打开并显示完成横幅，而非直接关闭）
- 批量操作汇报真实结果并支持重试：批量进度对话框的「重试失败项」现在只重跑失败项（此前仅关闭对话框）；批量移出渡口/冲突移动汇报真实成功数并展示失败清单（此前 allSettled 后无条件弹成功）；批量同步仅在任务终态结算（此前提交即计为完成）；批量删除仓库提供显式「同时删除本地文件」复选框（此前硬编码总是删除文件，并修复了 DockCenterView 确认路径的双重删除缺陷）；存储/配额通知链接修正为既有的 `/storage-stats` 路由（原指向不存在的 `/storage`）
- 仓库页与同步项管理页接入批量工具栏（同步/暂停/恢复/删除、批量编辑与移动），此前仅在渡口中心视图可用；抽取共享 `useBatchOperations` hook 消除约 300 行重复 handler；同步项行新增一键暂停/恢复操作，批量暂停/恢复不再弹二次确认
- 失败 toast 按后端错误分类本地化：此前零引用的 `errorMapping` 工具被接活，将 HTTP 与 SSE 双通道错误分类（网络/认证/限流/配额/校验等）映射为双语文案并保留英文原文详情，限流 toast 展示解析出的重置窗口，认证失败提供跳转令牌设置的按钮（由既有 toast 组件渲染）；同步操作、设置保存、仓库/渡口弹窗、启动加载等 44 处高频 catch 统一改走 `toastError`，不再直拼英文错误串
- 同步通知可读化：事件桥此前把 `item_id` 当 `item_name` 传入导致通知标题显示 UUID、持久化正文存原始 JSON；通知现在携带解析出的 `owner/repo (分支)` 名称与可读摘要（持久化标题/正文与实时流一致），SSE 协议变更仅为字段增量
- 状态可见性：渡口栏拖拽提示如实描述「迁移同步项」语义（迁移 0 项不再报成功）；source 同步在预览后与 release 一致地请求确认（批量路径自动执行保持单一进度面，渡口中心视图同时补渲染了 release 预览弹窗）；刷新后暂停状态显示徽章；「待清理」dirty 状态在行与侧边栏统一词汇并带 tooltip；`migration_failed` 渡口显示错误横幅并锁定编辑与调度；校验和冲突对话框不可再被静默关闭——显式取消会如实提示未下载任何文件；取消其他会话发起的同步现在会反查并真正取消运行中的任务，而非无反应
- 视觉一致性收敛：状态色统一走唯一映射表（`theme/statusColor.ts`——运行中/同步中=info 蓝、成功=success 绿、失败/错误/中断=error 红、待处理/排队=warning 橙、暂停/取消/空闲=中性灰），StatusDot、StatusCell、StatusPopover、Dashboard 近期任务点与侧栏运行任务徽章全部接入（此前运行中在三个组件分别呈蓝/橙/红，中断态在任务历史为灰而在 Dashboard 为红）；红色从 P1 优先级标签释放（改用 accent 主色），仅保留给失败与破坏性操作；删除入口统一为 error 色图标按钮 + 确认弹窗（卡片行此前是与「立即同步」主操作并列的红色实心按钮，表格行则藏于溢出菜单），破坏性确认按钮全站统一 error 实心，表格行移动 Popover 补齐「取消」按钮；深色主题可读性：表头颜色/字号/字重提升至 WCAG AA（约 2.9:1 → 两主题均 ≥4.5:1），侧栏/通知/overline 分组标签不再使用 text.disabled；token 收敛：页面标题统一为 h1 token 经 PageHeader 渲染（存储统计页对齐），fontMono token 增加默认字号并替换手写 'monospace' 字面量，移除约 10 处手写字号覆盖，CheckCircle/Close/Error/Info/Sync/Stop/Warning 图标统一为 outlined 系

- 同步频率语义：`POST /api/sync-items` 在请求省略 `sync_frequency`（缺失或空字符串）时回退使用所属 dock 的 `default_sync_frequency`，使已配置的渡口默认频率真正作用于新建项，而显式发送 `"sync_frequency": null` 将直接创建为手动项、不参与回退；`PATCH /api/sync-items/:id` 显式发送 `"sync_frequency": null`（或 `""`）现在会将频率清除为手动（此前与字段缺失无法区分、被静默忽略），且不会回退到 dock 默认值；支持的频率格式与 null=手动（不参与调度）语义已在 API 参考文档（中/英）中如实记录
- 同步项类型词汇统一为 `source`/`release`：`POST /api/sync-items` 现在拒绝遗留的 `repo`（以及从未支持的 `wiki`/`gist`）取值，`add_repo_to_dock` 自动创建的默认项改为 `source`，配置导入将遗留 `repo` 项归一化为 `source`，幂等迁移 `m20261209_sync_item_type_source` 将存量 `repo` 行改写为 `source`——此前自动创建的项在编辑弹窗中类型显示为空，且手动创建 `source` 项返回 400
- 前端读取时将遗留 `repo` 项类型映射为 `source`（防未迁移数据库）；Size/Status 弹出层中的类型标签不再把遗留源码项误标为 Releases
- DockCenterView：4 处 useCallback 依赖数组改为包含整个 `ops` 对象（替代拆分成员）——消除 4 个 ESLint exhaustive-deps 警告且不改变重渲染行为
- repoharbor.iss 与 README（中/英）版本号对齐到 1.1.0（原遗留为 1.0.1）
- 同步项搜索现可匹配仓库名（owner/repo，不区分大小写）、渡口名与归一化后的类型（共享 `syncItemFilter` 工具层）；管理表格的「名称」列头改为按仓库全名排序（此前实际按分支排序）、分支列按展示值排序（release 占位项并列保持相对顺序）；任务历史新增仓库/渡口筛选（后端参数此前已支持，仅前端未暴露）
- 存储统计页与 Dashboard 共用卡片范式（T20）：两页顶部统计卡统一经共享 `StatCard` 渲染，并改为按断点固定列数的网格——存储页 6 张卡在超小屏 / 小屏 / 中屏为 1 / 2 / 3 列（大屏保持 3 列，1536px 起为 6 列），Dashboard 4 张卡在超小屏 / 小屏 / 中屏 / 大屏为 1 / 2 / 2 / 4 列，同一行与跨行的卡片因此等宽，不再因自动换行出现参差排列；卡片最小高度统一为 92px、图标 20px、数值与标签统一字号且数字等宽（Dashboard 卡片保留点击跳转）；区块标题统一经共享 `SectionHeader` 以同一字号渲染；`formatSize` 支持负值并保留符号与量级（不足 1 字节的量级显示为 `0 B`，不会出现 `-0 B`），趋势表与汇总中存储缩减的日期显示为 `-12.5 MB` 而非 `0 B`；每张卡只展示一个保留一位小数的占用百分比（圆环中心数值同样如此），原两处同为「磁盘占用」的读数分别改标为「缓存分区占用」与「磁盘使用率（占总盘）」——缓存卡原先在同一标签下并排显示两个口径不同的读数（缓存大小占整盘的比例、缓存分区的使用率），现在只保留缓存分区使用率；源码/发行版双卡饰条改用图表系列色并与图例点同色；缓存磁盘数据缺失时渲染等宽占位卡，两列保持对称；平台分布 / 仓库排名 / 渡口下钻在无数据时渲染带成因说明的「暂无数据」占位卡而非整块消失，加载失败时则只显示错误提示与重试；渡口列表为空时提供「创建渡口」按钮；「同步缓存 / 程序数据」说明改为常显的纯文本，不再依赖悬停；存储页的说明图标与 Dashboard「全部」卡的图标改用次要文字色（前者原为 disabled 色，后者原沿用主要文字色）；圆环与统计区的宽度比例由 2:3 调整为 1:2，圆环中心数值改用较小的 h6 字号；趋势页的时间范围切换与「全局 / 按渡口」范围切换改为切换按钮组，两张图等高；渡口卡片顶部装饰条移除，平台伪表格表头字重与真表格对齐
- 定时/自动同步补上大量删除守卫（U4b）：大量删除检测此前只跑在预览路径——手动同步会被那条 6 秒的 toast 拦下，而下一个调度周期会静默应用全部删除且毫无提示，「看起来暂停了」的用户实际没有任何保护；现在每一条全量同步路径（定时调度、手动执行、重试）都会在应用前跑同一套检测，待应用变更中删除占比过半时任务以 `awaiting_confirmation` 落库（计数与比例写入 `error_message`，`error_category` 为 `mass_deletion`），不应用任何变更（磁盘文件原样保留），在条目上记录决策点并让调度器退避一个周期，同时发出带条目归属与计数的 error 级 `sync_failed` 通知——持久落在通知中心并进入未读失败横幅（FB-38），不再 6 秒即逝；检测到异常的预览也不再记为 `success`——它同样以决策点落库并附异常摘要，原本那条「同步完成」通知改为决策点通知（此前被中止的预览被记为成功并播报完成，而异常本身既无记录也不持久）；确认继续有明确的 API 通道：`POST /api/sync/execute` 接受 `force: true`，仅此类执行会应用删除——同时落定该条目挂起的决策点（条目后续完成的同步会自行落定，`POST /api/tasks/:id/cancel` 则是放弃该决策点）；API 参考文档（中英）已同步该字段与挂起语义
- 大量删除守卫挂起语义收口（U4b 收尾）：取消挂起任务现在只在条目确实带着 `awaiting_confirmation` 标记时才清除它——异常预览挂起任务但从不动条目，放弃这类决策点不再把条目诚实的 `last_status`（例如上一次的 success）覆写成 `cancelled`；条目完成的源同步会落定其挂起的大量删除决策点，但不再顺带关闭同条目上 `checksum_mismatch` 的挂起——该决策保持开放、等待 T9 自己的落定路径（显式动作或取消），而非被一次无关的干净同步关闭；守卫现在只对 mirror 条目生效——删除仅在 mirror 模式下传播到渡口，非 mirror 条目无删除可应用，其同步不再被误报打断而正常完成；挂起期间调度器跳过该条目——调度触发的守卫挂起与检出大量删除的异常预览挂起（两者都带 `mass_deletion` 类别）同样适用——首个挂起任务行因此是唯一决策点——不再每周期堆积新的挂起行、error 级失败通知只发一次——直到用户经确认通道（`force`）或取消落定后调度自动恢复；校验和挂起保持不阻塞调度（T9 语义不变），挂起时的 `last_synced_at` 前移保留为第二重保险

## [1.1.0] - 2026-10-14

### 新增

- 实时同步进度感知：基于 SSE 的 `TaskStarted`、`PhaseChange`、`CloneProgress`、`TaskCompleted` 事件从后端流式推送到前端
- `ProgressContext` 提供集中式进度状态管理，封装 `EventSource` 引用和轮询间隔生命周期
- `SyncProgressBar` 组件，带动画步进器，显示每项同步阶段（排队 → 克隆 → 处理 → 完成）
- 两阶段同步流程（`subscribeToTaskEventsTwoPhase`）：预览阶段发出 `CloneProgress`，执行阶段复用同一订阅，失败时自动清理状态
- `apply_multi_destination` 中的 `ProgressCallback` 签名，带节流调用（每 100 个文件或 500ms）和通过 `count_files` 预计算的总数
- 异步 API 转换：dock 迁移和文件操作返回 `202 Accepted` 并附带 `task_id`，配合 SSE 事件流
- 存储快照和恢复出厂设置操作现在通过同一 SSE 机制报告进度
- `useSyncItemOperations` hook 整合 SSE 订阅、REST 轮询回退和轮询槽守卫为单一可复用接口

### 修复

- RepositoryView：停止处理器现在清理轮询间隔并释放轮询槽——防止重复停止操作时的资源泄漏
- useTaskSubscription：`subscribeToTaskEventsTwoPhase` 的 `.catch()` 现在在执行失败时执行完整状态清理——防止项目卡在"同步中"状态
- ProgressContext：`pollIntervalRef` 完全封装为 `setPollInterval`/`removePollInterval`/`getPollInterval` 方法——与 `eventSourceRefs` 模式一致
- useSyncItemOperations/useTaskSubscription：所有 `useCallback` 依赖数组补全——消除 8 个 ESLint exhaustive-deps 警告
- sync.rs：`apply_multi_destination` 进度回调现在传递预计算的文件总数而非 0
- sync.rs：`count_files` 使用不跟随符号链接的 `file_type()` 以匹配 `copy_dir_recursive_with_progress` 行为
- sync.rs：`count_files` 通过 `tracing::warn!` 记录错误而非静默忽略
- useTaskSubscription：错误路径中的 fire-and-forget `refreshAll()` 调用现在有 `.catch()` 日志——防止未处理的 Promise 拒绝
- useSyncItemOperations：`setSyncPhase`/`clearSyncPhase` 辅助函数消除 12 处冗余的 `new Map(prev)` 内联克隆
- RepositoryView 测试：添加缺失的 `onOperationProgress`/`onOperationCompleted` mock，防止未来同步测试中的 TypeError

## [1.0.1] - 2026-10-13

### 修复

- DockCenterView：`handleAction`、`getExceptionMessage`、`startRestPolling` 包裹 `useCallback` 并补全依赖数组——消除 6 个 ESLint exhaustive-deps 警告与冗余重渲染
- FolderPickerModal：`loadDir`/`loadDrives` 包裹 `useCallback` 并注明挂载一次意图——消除 ESLint 警告且不改变行为
- SettingsView：恢复出厂设置输入框 placeholder 改用 `t('factoryResetPlaceholder')`，移除硬编码 `RESET`
- Breadcrumbs：列表 key 从索引改为稳定的 `href ?? label`
- AddSyncItemModal：列表 key 从索引改为稳定的 pattern/资产名
- RepositoryView：停止处理器现在清理轮询间隔并释放轮询槽——防止重复停止操作时的资源泄漏
- useTaskSubscription：`subscribeToTaskEventsTwoPhase` 的 `.catch()` 现在在执行失败时执行完整状态清理——防止项目卡在"同步中"状态
- ProgressContext：`pollIntervalRef` 完全封装为 `setPollInterval`/`removePollInterval`/`getPollInterval` 方法——与 `eventSourceRefs` 模式一致
- useSyncItemOperations/useTaskSubscription：所有 `useCallback` 依赖数组补全——消除 8 个 ESLint exhaustive-deps 警告
- sync.rs：`apply_multi_destination` 进度回调现在传递预计算的文件总数而非 0
- sync.rs：`count_files` 使用不跟随符号链接的 `file_type()` 以匹配 `copy_dir_recursive_with_progress` 行为
- RepositoryView 测试：添加缺失的 `onOperationProgress`/`onOperationCompleted` mock，防止未来同步测试中的 TypeError

### 移除

- 从未被应用引用的死代码组件：`AdvancedFilterPanel`、`AnomalyDetailPanel`、`BatchSyncSummary`、`DiskUsageBar`

### 变更

- `.gitignore`：忽略 `.monsoon/`（Monsoon 飞轮 agent 状态目录）

## [1.0.0] - 2026-10-12

### 新增

- LICENSE 文件（MIT）
- `.npmrc` 加入 `.gitignore`

### 修复

- 安装器 CHANGELOG.zh-CN.md 源路径从 `docs/roadmap/changelog.zh-CN.md` 修正为根目录 `CHANGELOG.zh-CN.md`
- CHANGELOG 比较链接：`[Unreleased]` 指向 `v1.0.0...HEAD`，新增 `[1.0.0]` 链接
- GitHub URL 统一为 `lh-hkust/RepoHarbor`（安装器、构建脚本、README.txt、SetupWizard）

### 变更

- 版本从 0.11.1 升级至 1.0.0 — 首个稳定版

## [0.11.1] - 2026-10-12

### 修复

- `AddSyncItemModal` 中 OS 名称和架构标签改用 i18n（`osWindows`、`osLinux`、`osMacos`、`archX86`、`archX64`、`archArm64`）
- `SyncItemListView` 展开/折叠按钮现已可用，具备正确的状态管理
- `StatusDot` 包装组件现在向底层组件转发 `size` 属性
- `SyncItemTableRow` 向 `RepoLabel` 传递 `platform` 属性
- `clone` i18n 键英文值大小写修正
- `RepositoryView` 通过 `t()` 本地化 `item_type` 值，不再直接展示原始值
- `DockList` 传递 `allNames` 属性，确保拖拽排序时图标文本一致
- `DockCenterView` 存储统计获取失败时增加重试机制（2 次重试，1 秒间隔）
- `DockCenterView` 仓库列表为空时增加内联 `EmptyState` 提示
- 冲突解决中 skip 操作增加 Toast 反馈
- `BatchDeleteConfirmModal` 和 `BatchEditPropertiesModal` 使用 `AbortController` 在取消时中断进行中的请求
- 批量操作中 `isDone` 竞态条件通过 `doneRef` 修复
- Dock 单元格 overflow 策略统一（`ellipsis` + `nowrap` + `hidden`）
- `build-release.ps1` 和 `build-release.sh` 便携版 README 改为中英双语
- 构建脚本中 "GitHub" 术语修正为 "Git"
- 后端 `settings.rs` 中 `notif_email_digest` 死代码已清理
- `main.rs` 和 `scheduler_loop.rs` 中 `tracing` 格式化字符串改为结构化字段

### 变更

- `build-release.ps1` 和 `build-release.sh` 在使用 `--frozen-lockfile` 前检查 `pnpm-lock.yaml` 是否存在
- `.npmrc` 中 pnpm 专属配置（`node-linker`、`verify-deps-before-run`）已移除，消除 npm 警告

## [0.11.0] - 2026-10-12

### 新增

- `EmptyState` 组件在 `SyncItemListView` 中支持操作按钮，提供空状态引导
- `SyncItemListView` 搜索框始终可见（无需切换显示）
- `StatusPopover` 支持 ≥100 项列表的搜索和滚动
- `DockBar` 多层可见性系统（Snackbar + Pulse 动画 + 设置开关）
- `RepoLabel` 平台感知图标（GitHub、GitLab、Bitbucket、通用）基于共享 `detectPlatform` 工具
- `ErrorBoundary` 重试计数显示，达到上限后禁用重试按钮
- `SettingsView` 脏数据追踪，支持 Save All 按钮、标签页切换拦截和 `beforeunload` 守卫
- `FolderPicker` 搜索过滤和最近路径记录（持久化到 `localStorage`）
- 配置导入结构化表格预览，敏感字段脱敏（`llm_api_key`、`webhook_url`、`notif_email_digest`）
- Toast 队列 `MAX_VISIBLE=5`，错误优先排序
- 侧边栏收起状态持久化到 `localStorage`，支持调度器 Badge 计数
- 统一 `Breadcrumbs` 面包屑组件，覆盖 5 个页面（DockCenterView、RepositoryView、SyncItemListView、TaskHistoryView、SettingsView）
- `SetupWizard` 路径输入支持错误分类和可折叠详情面板
- Linux 自启动 `.desktop` 文件实现
- `ChineseSimplified.isl` 394 行完整中文翻译（Inno Setup 安装程序）

### 变更

- 侧边栏收起状态持久化到 `localStorage`（此前仅会话级别）
- `ErrorBoundary` 重试计数达到上限后禁用重试按钮
- `PageHeader` 组件使用 `component="h1"` 实现语义化 HTML 层级
- `SettingsView` 标签页支持滚动（`ScrollableTabs`），适配窄视口
- 托盘轮询间隔从 10ms 降至 50ms，降低 CPU 占用

### 修复

- 50/58 项 v0.11.0 深度审计 P2/P3 UX 问题
- NC1 严重缺陷：`ChineseSimplified.isl` 全英文（现已提供 394 行完整中文翻译）
- D7：`SettingsView` 卸载时防抖刷新
- `keepVersions` NaN 守卫，防止无效配置值
- 批量确认对话框显示项目计数
- `RepoLabel` 平台图标渲染一致性
- `ErrorCell` 智能 Tooltip + Dialog 处理长错误信息
- `DockFormModal` 名称唯一性检查不区分大小写
- `DockList` 拖拽排序视觉反馈
- `BatchAddReposModal` 列宽与省略号截断
- 配置导入结构化预览与敏感字段脱敏
- Toast 队列溢出处理，错误优先
- `SortableHeader` `aria-sort` 属性无障碍支持
- `DockBar` 颜色对比度和侧边栏间距
- 硬编码像素值替换为主题间距

## [0.10.0] - 2026-10-10

### 新增

- `RepoLabel` 组件，支持平台感知图标（GitHub、GitLab、Bitbucket、通用），基于共享 `detectPlatform` 工具
- `StatusDot` 共享组件，用于跨视图一致的状态指示
- `NotificationList` 组件，支持日期分组、类型过滤和分页（"加载更多"）
- `urlValidation.ts` 工具，提供 `validateGitUrl`、`detectPlatform`、`isKnownPlatformHost` 用于一致的 URL 验证
- `dockIcon.ts` 工具，用于渡口图标文本提取和消歧
- 清除所有通知对话框，支持已读/未读保护和警告
- 15 个 HTML 原型文件，用于 M1-M6 UI 设计参考
- `max_concurrent_release_syncs` 配置项，支持 API
- Inno Setup 脚本中安装程序语言选择
- i18n 键：`notificationSourceSystem`、`notificationUnreadLabel`、`notificationClearUnreadWarning`

### 变更

- `App.tsx` 从 `conflictItems.source_path` 填充 `conflictFiles`
- `SettingsView.tsx` 卸载时刷新防抖定时器；改进已配置 API 密钥和 Webhook URL 的占位文本
- `NotificationContext.tsx` 使用 i18n 替代硬编码字符串显示 'System' 来源标签
- `NotificationList.tsx` 使用主题调色板颜色、专用未读标签和清除未读警告
- `AnomalyDetailPanel.tsx` 使用共享 `formatRelativeTime` 工具替代本地实现
- `BatchAddReposModal.tsx` 使用 `validateGitUrl` 提供具体错误信息
- `DockIcon.tsx` 重构为共享组件，支持对比度感知文本颜色
- `StatusDot.tsx` 从 `shared/StatusDot.tsx` 重新导出，消除重复
- `RepoLabel.tsx` 从 `urlValidation.ts` 导入 `detectPlatform`
- `TaskHistoryView.tsx` 移除不可达的 `verify` 分支
- `tray.rs` 新增 `TrayCommand::UpdateAutostart(bool)` 变体用于菜单状态同步
- `main.rs` 在从托盘切换自启动后发送 `TrayCommand::UpdateAutostart`
- i18n 更新：改进占位文本、新增通知键、移除无用键
- `SortableDockList.tsx` 移除（合并到 `DockListView`）
- 所有 15 个原型 HTML 文件统一 D22 调色板策略
- 版本号升至 0.10.0

### 修复

- v0.10.0 交付审查的 16 项审计缺陷：托盘自启动复选框同步 (D6)、冲突文件填充 (M2-P1-3)、硬编码通知来源 (D4)、无用 i18n 键、不可达 verify 分支 (D8)、卸载防抖刷新 (D7)、通知主题颜色 (D5)、StatusDot 重复 (D2)、RepoLabel 平台检测 (D3)、BatchAddReposModal URL 验证 (D10)、通知清除未读警告 (D11)、通知未读标签 (D12)、i18n 占位改进 (M1-P1-7, M6-P1-1, M6-P1-2, M6-P1-3)
- 原型颜色合规 D22 调色板：6 项严重、4 项高、8 项中、3 项低

## [0.9.0] - 2026-10-09

### 新增

- 前端缓存设置面板，支持缓存目录配置和自动清理周期（每日/每周/每月）
- `POST /api/settings/cache/clear` API 端点，仅限本地访问的手动缓存清理
- `scheduler_loop` 中的自动缓存清理调度器
- `FileChangesCell` 共享组件，用于一致的文件变更渲染
- `DockIcon` 共享组件，支持对比度感知文本颜色
- `InteractiveUrl` 组件，支持 maxWidth、省略号截断和完整 URL 工具提示
- `StatusCell` 未知状态回退 (RemoveCircleIcon)
- `PageContainer` 响应式 maxWidth 包装器
- `BatchAddReposModal` 异步预览通过 `api.previewRepoIdentity()` API 调用
- i18n 键：`defaultDockName`、`unitMB`、`parseFailed`、`fileChanges`、`unknown`、`browse`

### 变更

- `DockBar` 使用共享 `DockIcon` 组件
- `DockCenterView` maxWidth 从 `100%` 改为响应式断点
- `RepositoryView` 文件变更列使用共享 `FileChangesCell` 组件
- `SetupWizard` 初始渡口名使用 `t('defaultDockName')`
- `SetupWizard` 浏览按钮使用 `t('browse')`
- `AdvancedFilterPanel` 大小单位使用 `t('unitMB')`
- 版本号升至 0.9.0

### 修复

- v0.9.0 审计的 19 项 P0 UX 问题：拖拽覆盖层鼠标偏移、渡口图标不一致、渡口删除模态框、短名称解析、无效 URL 布局溢出、表格列宽溢出、页面布局不一致、颜色选择器、向导语言选择、CMD 黑控制台窗口、自启动指向 start.bat、托盘硬编码中文、默认语言英文、缓存目录不可配置、缓存清理策略未实现
- `clear_cache` 错误映射：`TaskError::Internal` 映射为 `ApiError::Internal` (HTTP 500)
- i18n 插值 `cacheCleared` toast 使用 `replace('{size}', value)` 模式
- Webhook URL 数据库双重写入修复

## [0.8.0] - 2026-10-08

### 新增

- 同步与发布操作的独立信号量，支持独立并发控制
- `LoadMonitor` 系统负载感知，支持动态并发调整
- 手动同步操作预留槽位
- 基于 mtime 的文件比较快速路径
- `GitBackend` trait 抽象，支持可插拔 git 后端
- Linux 低优先级 git 执行（ionice/nice）
- 通过 SSE `clone_progress` 事件的实时 git 进度流
- 可配置 `max_concurrent_release_syncs` 的并行发布下载
- 前端活动追踪，支持用户交互感知并发缩放
- 路径去重，支持同仓库路径并行同步

### 修复

- 并发计算使用 `min(load_factor, activity_factor)` 替代顺序乘法
- 同步操作中的文件 mtime 保留
- Linux 进程优先级 ionice/nice 和 OnceLock 回退
- 阻塞 I/O 包装在 `spawn_blocking` 中
- 前端 DockCenterView 中的克隆进度 SSE 事件处理
- 动态预留槽位边界保护
- `LoadMonitor` 过期数据处理
- 发布信号量获取错误处理
- Webhook URL 数据库双重写入修复

## [0.7.1] - 2026-09-30

### 修复

- `SyncItemTableRow` moveAnchor 设置为 e.currentTarget，修正 Popover 定位
- `NotificationPage` clearAll 按钮带确认对话框
- i18n 渡口列中文翻译 "渡口"
- 测试代码规范：内存 SQLite、临时目录泄漏修复、mock 清理
- 测试代码规范：轮询超时减少、缺失断言、硬编码路径替换
- Clippy lint 修复

### 变更

- 测试基础设施：`thread_local!` 替换为 `static Mutex<Vec<TempDir>>`
- 测试基础设施：前端 `test-setup.ts` 全局 afterEach 清理
- 测试基础设施：`stats_test.rs` 和 `list_endpoints_test.rs` 返回 TempDir 守卫

## [0.7.0] - 2026-09-28

### 新增

- `PageContainer` 共享组件，响应式 maxWidth 和统一间距
- `DockFormModal` 内联创建渡口模态框
- `EmptyState` 组件增强，支持可选插图、maxWidth 和优化间距
- 渡口创建入口点（DockListView、侧边栏 DockList、SyncItemManagementView）
- `AddSyncItemModal` 仓库 Autocomplete 选择器
- 每项代理、排除模式（chip 输入）、镜像模式和本地路径覆盖
- 同步频率预设下拉框（每小时/每6小时/每日/每周 + 自定义 cron）
- 优先级统一为 0-3（Normal/High/Medium/Low）
- 后端 `GET /api/fs/drives` 端点返回实际可用驱动器
- `FolderPickerModal` 使用 API 驱动器列表替代硬编码 A-Z
- 侧边栏收起切换，支持 localStorage 持久化
- 收起侧边栏调度器状态点（绿色=启用，灰色=禁用）
- 跨实体导航：TaskHistoryView 仓库名可点击、RepositoryView 渡口名可点击等
- 渡口管理架构统一
- 调度器切换统一
- 批量添加仓库模态框
- 仓库 URL 输入验证（拒绝换行和无效格式）
- DashboardView Getting Started 清单持久化到 localStorage
- SettingsView TabPanel 淡入淡出过渡
- 20+ 新 i18n 键（中英文）

### 变更

- SettingsView 使用 PageContainer 替代 maxWidth 800
- SettingsView 双重间距优化为单层间距
- SettingsView 搜索字段和标签栏统一在 PageContainer 内
- 渡口名称排版从 h5 改为 h6
- AddSyncItemModal 始终显示渡口选择器
- 编辑模式允许更改项目类型（带确认对话框）
- system-browse API 允许浏览设置/向导上下文中的任何路径
- SetupWizard 路径分隔符使用 `navigator.userAgentData?.platform` 检测
- DockCenterView 返回按钮使用确定性 Link
- DockBar 从 fixed 改为 sticky，移入主内容区域
- 侧边栏调度器切换始终渲染（50% 透明度当未加载时）
- SyncItemTableRow 仓库单元格 maxWidth 200 带省略号
- 多项间距和样式优化

### 修复

- 导出测试失败：缺失 serde 默认值
- AddSyncItemModal 编辑模式未发送 item_type diff
- 调度器切换无确认（有运行任务时）
- "Stop All" 按钮无确认对话框
- 批量删除/移动操作无确认对话框
- DashboardView 和 StorageStatsView 使用错误的 i18n 键
- RepoRow dock_names 不可点击
- ESLint 错误从 3 错误 + 56 警告减少到 0 错误 + 6 警告
- 多项布局、间距、对比度、溢出修复

### 移除

- `FolderPickerModal` 中的原生 `showDirectoryPicker()` 调用
- `FolderPickerModal` 中硬编码的 A-Z 驱动器列表
- `create_dock` 中的根路径唯一性检查循环
- 过时的 `docs/comet/changes/ux-sprint2/` 目录

## [0.6.2] - 2026-09-24

### 新增

- 每项可配置的发布同步超时（`sync_timeout_seconds` 字段）
- 数据库迁移 `m20260924_sync_item_timeout`
- `AddSyncItemModal` 中的超时输入字段（分钟）
- `GitPlatform` trait 方法支持可选 `timeout_seconds` 参数

### 变更

- `sync_releases()` 传递 `item.sync_timeout_seconds` 到调用链
- `CreateItemRequest` API 架构扩展可选 `sync_timeout_seconds` 字段
- `ItemPatch` 支持通过 PATCH 端点更新 `sync_timeout_seconds`

## [0.6.1] - 2026-09-23

### 修复

- 拖放碰撞检测在非渡口放置时触发 422 错误（从 `closestCenter` 切换到 `pointerWithin`）
- 状态/大小 Popover 外部点击不消失（从 MUI Popover 迁移到 Popper + ClickAwayListener）
- 存储仪表盘图表显示原始 `{count}` 占位符而非计算值
- 文件系统浏览 API 对系统级路径返回 403
- 仓库抽屉中重复的复制按钮
- 发布同步超时太短（30s → 30s 连接 + 600s 总体，现可配置）
- 通知 404 读取端点 ID 不匹配
- DragOverlay z-index 低于 DockBar
- 重连横幅覆盖页面内容而非推低布局
- 仓库列表页面加载时自动打开第一个仓库抽屉
- 复制按钮工具提示显示错误文本
- 仓库 URL 工具提示定位不正确

## [0.6.0] - 2026-09-22

### 新增

- 运行时设置系统（日志级别、日志文件路径、日志轮转、Webhook URL、Webhook 载荷模板）
- 配置导入/导出（JSON 和 TOML 格式，选择性组过滤，预览-应用工作流）
- 基于 Keyring 的凭据管理
- Webhook 通知系统
- 通知持久层（SQLite 支持的通知历史）
- 事件广播器和事件桥接（实时 SSE 通知）
- 通过 `@dnd-kit/sortable` 的拖放渡口排序
- Error Boundary 组件（路由级错误隔离和重试）
- 网络错误重试 Snackbar
- `require_localhost` 中间件
- SSRF 防护
- `sort_order` 字段和数据库迁移
- `notifications` 数据库迁移
- 批量保存刷新
- 设置 API 验证
- 综合测试套件
- 双语 i18n 键

### 变更

- 设置 UI 重新设计为 4 个标签页
- 设置 API 重构为 `batch_set` 事务模式
- `ConfigSettings` 扩展多个字段
- 工厂重置现在清理 Keyring 凭据
- 前端错误处理改进
- 前端日志：用 `logger.error` 替代 `console.error`

### 修复

- 通知路由中的 SQL 注入漏洞
- `require_localhost` 中间件中的 Host 头绕过
- `anomaly_threshold_percent` 缺失
- `scheduler_interval_secs` 最小验证不一致
- `include_groups` 静默忽略无效组名
- 工厂重置定时器内存泄漏
- 前端测试修复
- 未使用的 `Snackbar` 导入

### 安全

- 参数化 SQL 查询防止注入攻击
- 严格的 localhost 验证防止 Host 头绕过
- SSRF 防护覆盖所有私有 IP 地址范围
- 工厂重置时清理 Keyring 凭据防止令牌泄漏

## [0.5.0] - 2026-09-21

### 新增

- 仪表盘概览页面（系统健康指示器、存储使用甜甜圈图、调度器切换、最近任务列表）
- 存储统计视图（数据源显示、趋势图、平台分解）
- 共享前端层（统一 `formatSize` 工具、`useChartTheme` hook、`ErrorBoundary` 组件）
- SSE 重连系统（自动重试、轮询回退、连接横幅、会话存储持久化）
- REST 轮询回退
- 任务状态 API 端点
- 渡口管理 API 集成测试套件（43 项测试）
- SSE 重连测试套件

### 变更

- 仪表盘空状态基于仓库数量
- 仪表盘导航按钮修正
- 统一加载/错误/空状态
- 标准化结构化日志
- 合并仪表盘优化分支系列

### 修复

- 格式化大小边界情况
- 平台显示错误
- Error boundary 覆盖异步错误
- 元组大小不匹配
- 仪表盘空状态误显示
- 仪表盘按钮导航到错误路由
- 27 项白盒审查缺陷
- 交叉审查问题
- Root 级 Comet 运行时工件错误跟踪

## [0.4.0] - 2026-09-21

### 新增

- 渡口管理系统（多渡口支持、路径验证、原子迁移）
- 9 步路径遍历防护
- 路径规范化
- 原子 4 阶段渡口迁移
- 全局迁移锁
- 跨渡口路径冲突检测
- 设置验证
- 配置导入预览和应用端点
- 两个数据库迁移
- DockCenterView（加载骨架、空状态、紧凑信息栏）
- 乐观 UI
- 进度芯片本地化
- 两阶段同步中间反馈
- 异常 Toast
- 两步添加同步项流程
- MUI Breadcrumbs 导航
- TableSortLabel 列排序
- 大小区间过滤
- 复选框选择和批量上下文工具栏
- Stop All 按钮
- 从渡口移除 vs 删除
- 批量添加仓库模态框
- 批量删除确认模态框
- 批量进度对话框
- 批量编辑属性模态框
- 批量暂停/恢复
- 侧边栏 DockBar 拖放排序
- 轮询失败横幅
- i18n Toast 系统
- 冲突对话框
- 调度器切换
- 拖放提示文本
- InteractivePath/InteractiveUrl
- MUI RadioGroup 和 Popover
- 行点击展开内联详情
- 94 项新 i18n 翻译键

### 变更

- SettingsView 加载自定义颜色和性能设置
- NotificationContext 持久化通知偏好
- RepositoryView 获取并显示仓库详情
- SyncItemListView 增强搜索和过滤
- DashboardView 重新设计
- SettingsView 重新分标签页
- RepositoryView 合并 Storage 标签页
- 统一加载/错误/空状态
- 替换 24+ 硬编码英文字符串
- Dashboard 最近任务去重
- 主题编辑器颜色选择器始终可见

### 修复

- 侧边栏 useMemo hook 违规导致白屏
- 仓库详情端点返回持久化数据
- SettingsView 移除不安全类型转换
- 调度器间隔持久化到设置 API
- 数据生命周期 "Never" 选项不再被拒绝
- 合并双日志设置 UI
- 设置字段可清除
- 自定义主题颜色通过 CSS 变量注入
- 设置导入更新所有派生 UI 状态
- 主题颜色重置持久化
- 27 项白盒审查缺陷
- ESLint 错误修复

## [0.3.0] - 2026-09-17

### 新增

- 核心同步引擎（多目标支持）
- 异步任务管理器（实时进度跟踪和取消）
- 发布过滤器（校验和保护）
- 调度器引擎（每渡口切换和可配置间隔）
- 存储仪表盘
- 容器化部署支持
- 后台守护进程/托盘模式
- Inno Setup 安装程序
- CI/CD 流水线（多 OS 测试）
- 双语文档（Diátaxis 框架）
- 运行时配置快照系统
- 基于规则的错误分类
- 磁盘空间保护
- Git 平台抽象层
- 平台配额跟踪
- URL 驱动路由
- 交互式 URL/路径组件
- 删除预览端点
- 设置 API

### 变更

- 前端 UI 从 Radix UI 迁移到 Material UI (MUI) v6
- 替换 CSS 变量主题系统为 MUIThemeProvider
- 统一所有矩形元素为一致圆角
- 替换 recharts ResponsiveContainer 为自定义 hook
- 重构多个视图为 MUI 组件
- 合并 4 标签页布局为 2 标签页
- 配置架构从 v3 迁移到 v4

### 修复

- Windows 上的 sparse-checkout 路径规范化
- SQLite 多 alter 迁移兼容性
- 统计路由在空缓存上返回零
- formatSize 负值崩溃
- Emotion insertionPoint NotFoundError 白屏
- react-is v19 与 React 18 不兼容
- Inno Setup PChar 类型错误
- CSRF 源验证和 URL 方案守卫
- `Path::starts_with` 安全验证

### 安全

- 从 git stderr 输出中脱敏凭据
- POST /api/fs/open 端点添加路径验证和 CSRF 保护
- 参数化 sea-orm 查询防止 SQL 注入

## [0.2.0] - 2026-08-20

### 新增

- 存储空间分析功能
- 存储统计页面
- 源/发布分解
- 大小排序和过滤
- 磁盘空间阈值设置
- 存储快照收集
- 前端交互基础
- 仓库列表 UX 重新设计
- 悬停操作按钮
- 级联删除与文件级影响预览
- SyncItem `paused` 字段和调度器跳过逻辑
- TaskHistoryView
- StatusCell、FileChangesCell、ErrorCell、SortableHeader 组件
- POST /api/fs/open 端点
- GET /api/dashboard/summary 端点
- URL 查询参数支持

### 变更

- 用 Routes 和 HashRouter 替换条件渲染
- 侧边栏重构为 NavLink
- RepositoryView 分解为聚焦子组件
- 移除应用层排序，使用 SQL ORDER BY

### 修复

- 渡口编辑和文件迁移路径重叠检测
- 渡口级调度器切换和任务取消
- 发布清理确认
- 同步项修改/删除引导
- 命名策略验证

## [0.1.0] - 2026-08-14

### 新增

- 三 crate Rust 工作空间（core、server、desktop）和 Vite 前端
- 错误类型和领域模型
- 路径解析和许可证类型识别
- 配置模型（v3 到 v4 迁移和验证）
- SQLite 架构和仓库 trait
- SqliteRepository 完整 CRUD 操作
- Git CLI 包装器（浅克隆和稀疏检出）
- 同步引擎（compare_trees、apply_sync、异常检测）
- Axum HTTP 服务器
- 仓库设计文档和 Git 约定指南
- OpenSpec 变更工作流

[Unreleased]: https://github.com/lh-hkust/RepoHarbor/compare/v1.4.0...HEAD
[1.4.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/lh-hkust/RepoHarbor/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.11.1...v1.0.0
[0.11.1]: https://github.com/lh-hkust/RepoHarbor/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/lh-hkust/RepoHarbor/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/lh-hkust/RepoHarbor/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/lh-hkust/RepoHarbor/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/lh-hkust/RepoHarbor/releases/tag/v0.1.0
