# 发布与版本协议

本协议治理 RepoHarbor 的版本发布权限与流程。它把 `RELEASING.md` 原先对
coding agent 的绝对禁令改造为**协议门控授权**：满足下述全部门控的 agent
可以自主执行发布；任何不满足的情形都必须停下询问维护者。本文档是规范的
权威来源，[RELEASING.md](../../RELEASING.md) 是分步操作手册，
[AGENTS.md](../../AGENTS.md) 携带简短摘要；本双语对
（`versioning.md` / `versioning.zh-CN.md`）技术内容必须保持一致。

## 1. 适用者与授权模型

**适用者。** 任何为本仓库执行发布的 agent 或人类维护者。RepoHarbor 作为一个
整体发版：三个 workspace crate（`repoharbor-core`、`repoharbor-server`、
`generate-mock-trend`）与前端共享同一版本号，一同发布。

**授权模型（三分支）：**

1. **全部门控条件满足**（§2 六条红线）**且版本判据无歧义**（§3）→ agent 可
   **自主执行**完整发布序列（§6），无需人类确认。仓库所有者已明确把发布
   计划全权交给 AI agent；本协议就是该项授权的边界。
2. **任一门控条件不满足** → 不发布。修复原因或等待。维护者可以给出显式
   豁免；豁免必须记录在任务日志中。
3. **版本判据或发布范围存在歧义、或本协议与维护者显式指令冲突** → 停下、
   写清原因、询问维护者。不得自行假设一种解释继续推进（停止条件纪律）。

**权限边界。** 维护者的显式指令可以覆盖本协议，但覆盖必须留痕。本协议任何
条款都**不**授权 force-push、改写已发布的 tag、或编辑已发布的 GitHub
Release。

## 2. 禁发红线

六条全查，按序核验，首败即停。顺序为廉价检查在前——最贵的 `check.sh`
门禁殿后（§5）。

1. **双语两份 CHANGELOG 的 `[Unreleased]` 段均有实质条目。** 空壳或仅剩
   链接定义不算。`CHANGELOG.md` 与 `CHANGELOG.zh-CN.md` 分别检查。
2. **无进行中工作。** tracked 工作树干净（`git status --porcelain` 除既有
   untracked 垃圾外无输出）；无活跃 Comet change；无未收官的波次任务。
3. **本地 `main` 与 `origin/main` 一致。** `git fetch origin` 后，
   `git log main..origin/main` 与 `git log origin/main..main` 均为空。
4. **目标 tag `vX.Y.Z` 不存在。** `git tag -l vX.Y.Z` 为空**且**
   `git ls-remote --tags origin vX.Y.Z` 为空（本地与远端双查）。tag 将指向
   已推送的 `origin/main` HEAD——tag 永不指向 `main` 未包含的提交。
5. **版本判据明确。** §3 规则必须唯一确定 MAJOR / MINOR / PATCH 之一；
   无法唯一确定即视为本条不满足。
6. **`./scripts/check.sh` 七步全绿，且为发布时点重跑。** 早前某次的绿不算。
   输出留档要求见 §5。

## 3. 版本推导规则（MAJOR / MINOR / PATCH）

> 判据优先级——自上而下，首命中即定级：
>
> 1. **MAJOR**——任一条目为破坏性变更：公共 API、CLI、配置或数据库 schema
>    的不兼容变更，或移除用户可依赖的外部行为/兼容性。
> 2. **MINOR**——任一条目新增用户可见能力（Added），或对既有行为做出用户
>    可见的改进（Changed，且非内部实现细节）。
> 3. **PATCH**——其余一切：bug 修复（Fixed/Security）与纯内部变更
>    （Changed/Removed 中无用户可见影响者——内部清理、死代码/死键移除、
>    工具链调整）。

**决策程序。** 扫描双语两份 CHANGELOG `[Unreleased]` 下的全部类目 → 按优先
级定级 → 若两种语言得出不同级别，视为判据不明。判据不明（无法判定
「用户可见」影响，或两份文件不一致）触发红线 §2 第 5 条不满足，走 §1 第三
分支：停下询问维护者。

**Removed 不是自动 MAJOR。** 只有移除用户可依赖的外部行为、API 或配置才是
MAJOR。内部清理——已无读取方的写入路径、无代码引用的文案键——按 PATCH。

**实测示例**（本协议撰写时的仓库状态）：当前 `[Unreleased]` 含 `check.sh`
调用加固（Changed）、dock `path_size` 写入移除加死键移除（Removed）、两条
修复（Fixed）。无 MAJOR 触发、无 Added → **PATCH（v1.2.1）**。

## 4. 版本承载位（15 处显性 + 隐性位）

版本号出现在 8 个文件的 15 处显性位置。下表行号为 v1.2.0 基线示例——发布时
以实际为准（`release-bump.mjs` 工具按内容而非行号工作）。

| # | 文件 | 位置（v1.2.0 基线） | 形态 |
|---|------|---------------------|------|
| 1 | `Cargo.toml` | :6 | `[workspace.package] version = "1.2.0"`；workspace 成员（crates/core、crates/server、scripts）经 `version.workspace = true` 继承——成员文件不承载字面版本号 |
| 2 | `Cargo.lock` | :1555 | `generate-mock-trend` 条目（name 行在 :1554） |
| 3 | `Cargo.lock` | :3163 | `repoharbor-core` 条目（name 行在 :3162） |
| 4 | `Cargo.lock` | :3195 | `repoharbor-server` 条目（name 行在 :3194） |
| 5 | `frontend/package.json` | :4 | `"version": "1.2.0"` |
| 6 | `frontend/package-lock.json` | :3 | 根项目 version |
| 7 | `frontend/package-lock.json` | :9 | `packages.""` 的 version（仅前两处是根项目版本，其余 ~35 处 1.2.0 为第三方依赖巧合） |
| 8 | `README.md` | :10 | badge `version-1.2.0-green` |
| 9 | `README.md` | :14 | `**v1.2.0** · MIT License …` |
| 10 | `README.zh-CN.md` | :10 | badge |
| 11 | `README.zh-CN.md` | :14 | `**v1.2.0** · MIT 许可证 …` |
| 12 | `CHANGELOG.md` | :25（发布时新建） | `## [X.Y.Z] - YYYY-MM-DD` 标题 |
| 13 | `CHANGELOG.md` | :784-785（发布时改写） | 链接区：`[Unreleased]` 前移 + 新增 `[X.Y.Z]` 行 |
| 14 | `CHANGELOG.zh-CN.md` | :25（发布时新建） | 同 #12 |
| 15 | `CHANGELOG.zh-CN.md` | :704-705（发布时改写） | 同 #13 |

`Cargo.lock` 实为 **3 个** workspace 条目（`generate-mock-trend`、
`repoharbor-core`、`repoharbor-server`）——上会话内部记录为两处是错的；只改
两处就提交 lockfile 会造成不一致。

**隐性位——反向 grep（repoharbor.iss:11 教训）。** 正向 grep（查新版本号）
永远查不到早前发布遗留的陈旧兜底。bump 完成、打 tag 之前——此时
`git describe --tags --abbrev=0` 仍返回上一 tag——执行：

```bash
git grep -n "$(git describe --tags --abbrev=0 | sed 's/v//')"
```

命中分诊：CHANGELOG 历史段与链接区 = 预期；lockfile 第三方巧合版本 = 预期；
UI mockup 假数据（`docs/comet/changes/**/mockups/*.html`）= 预期；**其余
命中 = 逐个调查。** 陈旧兜底可能落后多个版本（`.iss:6` Usage 注释仍停留在
0.7.1），强化变体对最近几个 tag 循环 grep：

```bash
for t in $(git tag --sort=-creatordate | head -5); do git grep -n "${t#v}" || true; done
```

**已知隐性位登记**（由 `release-bump.mjs --verify` 报为 warning，供人工
核对）：`scripts/installer/repoharbor.iss:11`（`#define Version "1.1.0"`
兜底）、`scripts/build-release.ps1:57`（兜底 `0.6.2`）、
`scripts/build-release.sh:35`（兜底 `0.6.0`）、以及 `.iss:6` Usage 注释
（0.7.1）。它们仅在非 CI 路径生效（CI 路径由 `build-release.ps1` 的
`/DVersion` 覆盖版本），且自 v0.6/v0.7 时代起就没跟随过任何发布——修正它们
属于独立的后续清理任务，不是发布门禁。

**可选卫生项（非门禁）：** README 测试计数徽章（`596 + 266`）已陈旧，发布
时顺带核对。

**工具。** `node scripts/release-bump.mjs` 以 fail-fast once 语义覆盖 15 处
显性位（每个替换目标必须恰好出现一次）。`--dry-run` 预览计划；
`--verify` 核对全部 15 处及隐性位（隐性位不一致报 warning 而非失败——理由
见脚本头注释）。

## 5. 发布前门禁

- 在发布 worktree 于**发布时点**重跑 `./scripts/check.sh`，要求
  `All checks passed (7/7)`——红线 §2 第 6 条要求的是发布时点重跑，不是更早
  的某次绿。
- **输出留档**：完整 stdout 保存到仓库外（波次审计目录或任务记录）。
  `*.log` 在 AGENTS.md 的 Do-NOT-Commit 清单内，不得提交入库。
- 红 → 不打 tag 不推送。未提交的 bump 改动用 `git restore .` 丢弃，修复
  原因后重新走序列。

## 6. 发布序列

顺序固定，不得重排或跳步。

0. **范围核对。** `git log $(git describe --tags --abbrev=0)..main --oneline`
   ——上一 tag 以来的每个提交都应已被 `[Unreleased]` 条目覆盖。发现无条目
   覆盖的游离提交（如 v1.2.0 之后落地的收尾提交）即为范围歧义：停下询问
   维护者。
1. **版本号。** `node scripts/release-bump.mjs X.Y.Z <上一版本> <YYYY-MM-DD>`
   （可先 `--dry-run` 预览）。手工路径：按 §4 表改 15 处，再跑 `cargo build`
   重新生成 `Cargo.lock`（3 个 workspace 条目）。
2. **CHANGELOG 双语转正**（工具已做；手工路径清单）：在 `## [Unreleased]`
   标题之后插入 `## [X.Y.Z] - YYYY-MM-DD` 章节、保留新的空 `[Unreleased]`
   壳（其下分类小节随之移入新章节）、双语链接区各改 2 行（`[Unreleased]`
   前移 + 新增 `[X.Y.Z]` 行）、清除陈旧重复 `[Unreleased]` 链接行——规则
   适用双语两份链接区；zh 版有历史先例。
3. **反向 grep**（按 §4）+ `node scripts/release-bump.mjs --verify`。
4. **提交。** 恰好暂存八个版本承载文件——禁止 `git add .`：

   ```bash
   git add Cargo.toml Cargo.lock frontend/package.json frontend/package-lock.json CHANGELOG.md CHANGELOG.zh-CN.md README.md README.zh-CN.md
   ```

   提交信息：`chore(releases): bump version to X.Y.Z for <一句话主题>`
   （英文、祈使语气、≤72 字符、无句尾句点）。
5. **带注释 tag。** `git tag -a vX.Y.Z -m "vX.Y.Z: <主题>"`——首行
   `vX.Y.Z: <theme>`，可附数条要点行（v1.2.0 先例：一行主题加三条
   bullet）。轻量 tag 与仓库既有 tag 不符。
6. **复验 main 同步。** `git fetch origin` 后 `git log main..origin/main`
   必须为空。门禁耗时约 8 分钟，窗口内 `origin/main` 可能前进；若已前进，
   按 §8「push main 被拒」行处置（变基到新 `origin/main`、重走 §5 门禁）
   后再继续。
7. **先推 main。** `git push origin main`——tag 的目标提交必须先在远端
   可达，然后 tag 才能在远端存在。
8. **再推 tag。** `git push origin vX.Y.Z`（CI 平台可达时触发 Build
   Release Artifacts workflow——条件条款，见 §7）。

## 7. 发布后验证

两级：本地机械验证必做、无条件；CI 平台验证以平台确认可达为条件（本仓
origin 托管于华为 CodeHub——GitHub 侧 workflow 是否实际运行未证实）。

**本地机械验证（必做、无条件——四项全过即构成发布完成判定）：**

1. 版本一致性：`cargo metadata --no-deps --format-version 1 | jq
   '.packages[].version'`——三 crate 均为 X.Y.Z。`jq` 是 CI 前置而非本机
   前置；本机无 jq 时用 `node scripts/release-bump.mjs --verify`，为
   jq-free 等价实现。
2. tag 对齐：`git rev-parse vX.Y.Z^{}` 输出等于 `git rev-parse origin/main`
   输出。
3. 双 CHANGELOG 转正核对：`[X.Y.Z]` 段存在、新 `[Unreleased]` 空壳保留、
   链接区两行已更新、无重复 `[Unreleased]` 链接行。
4. `node scripts/release-bump.mjs --verify` 返回 PASS。

**CI 平台验证（条件条款——仅在平台确认可达时执行）：** 该 tag 的 Build
Release Artifacts workflow 全绿（test → build-windows / build-linux →
release）且制品核对无误；红 → §8。平台未确认期间不阻塞发布完成判定，但发布
记录须注明「CI 平台未确认，跳过制品级验证」。

**可选、人工的运行时冒烟：** `curl http://localhost:8427/api/health` 返回
X.Y.Z。

## 8. 失败与回滚路径

| 场景 | 处置 |
|---|---|
| 发布前门禁（check.sh）红 | 不打 tag 不推送；`git restore .` 丢弃未提交的 bump 改动；修复原因后重走 §6 |
| bump 已本地提交、未推送 | 允许 `git reset --hard HEAD~1`（纯本地操作——不触碰远端改写规则） |
| bump 已推 `main`、tag 未推 | 中间态（`main` 带版本号、无 tag）。轻错 → `main` 追加修复提交后再打 tag；版本号本身错误 → 提交 revert 回退 bump，等下一版修正。**禁止 force-push `main`** |
| push `main` 被拒（non-fast-forward） | `git fetch origin` 后变基到新 `origin/main`，**重走 §5 发布前门禁**（禁 force-push），再继续后续步骤 |
| tag 推送失败（网络/权限） | 重试 `git push origin vX.Y.Z` |
| 远端同名 tag 已存在（竞态） | 停止；核对远端 tag 指向。**禁止 `git push --force` 覆盖 tag** |
| tag 已推、CI 红、build 失败——GitHub Release 尚未创建（release job 依赖两个 build job）*（CI 条件条款）* | 安全删除 tag：`git push origin :refs/tags/vX.Y.Z` + `git tag -d vX.Y.Z`；修复 `main` 后重走完整协议。仅 CI 平台确认可达时适用 |
| GitHub Release 已创建后发现缺陷 *（CI 条件条款）* | tag 与 Release 不删不改写（历史不可变）；在 `main` 修复并按协议发 X.Y.Z+1；可在 Release notes 附已知问题说明。仅 CI 平台确认可达时适用 |
| 版本号写错且已打 tag | 不改写 tag；forward fix（下一版修正）并在波次报告记录失误 |
