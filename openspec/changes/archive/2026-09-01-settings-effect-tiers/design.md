## Context

RepoHarbor 的 `SettingsView.tsx` 有 4 个标签页（程序、渡口、外观、高级）。"程序"标签页有一个统一的"保存"按钮，所有设置项共用此按钮。"外观"标签页的 theme/language/font_size 也通过"高级"标签页的保存按钮保存。

不同设置项的生效时机不同：
- 即时生效（theme/language/font_size/auto_start）：前端切换即可，后端只做持久化
- 保存后生效（proxy/cache_ttl/git_path/llm_*/log_retention_*等）：写入 DB 后下次操作时生效
- 需重启生效（listen_port/db_path）：端口绑定和数据库连接在启动时完成

统一保存按钮无法反映这种差异，用户不清楚哪些设置需要重启。

`runtime-settings` change 已实现 Tier 3（需重启生效）的 UI 和逻辑。本 change 在此基础上重组 Tier 1 和 Tier 2 的交互。

## Goals / Non-Goals

**Goals:**
- theme/language/font_size 改为 onChange 即时保存，无需点击保存按钮
- "程序"标签页按生效层级分组显示设置项
- 用视觉分隔（分隔线/卡片）区分三个层级
- 即时生效项修改后显示成功/失败反馈

**Non-Goals:**
- 不改变后端 API（`PUT /api/settings` 仍接受部分字段更新）
- 不新增设置项
- 不改变设置存储方式（SQLite key-value）
- 不修改配置导入/导出 JSON 格式
- 不实现 Linux 的 systemd 自启管理

## Decisions

### D1: theme/language/font_size 改为 onChange 即时保存

**选择**：用户修改后立即调用 `PUT /api/settings` 保存，前端即时应用变更
**替代方案**：保留保存按钮，仅重组布局
**理由**：
- theme/language/font_size 是纯前端变更（CSS 类、i18n 实例、CSS 变量），即时保存无副作用
- 消除"外观"标签页和"高级"标签页之间的保存按钮耦合
- 与 auto_start 的 onChange 行为一致

### D2: theme/language/font_size 位置在 design 阶段决定

**选择**：保留在"外观"标签页还是移到"程序"标签页的"即时生效"区域，在 Superpowers Design Doc 阶段决定
**替代方案**：现在固定位置
**理由**：两种方案各有优劣（外观设置放"外观"标签页更直觉，但放"程序"标签页可以统一管理所有即时生效项），需要更详细的 UX 分析

### D3: Tier 2 项共用一个保存按钮

**选择**：所有 Tier 2 项共用一个"保存"按钮，点击后批量提交
**替代方案**：每项各自有保存按钮
**理由**：
- Tier 2 项通常一起修改（如配置代理和缓存）
- 批量提交减少 API 调用
- 与当前行为一致，减少迁移成本

### D4: 视觉分层用分隔线

**选择**：用 `border-top` 分隔线将三个层级分开
**替代方案**：用卡片（Card）组件包裹
**理由**：分隔线更轻量，与现有 UI 风格一致（runtime-settings 已用此模式）

## Risks / Trade-offs

- **[风险] onChange 频繁调用 API** → 用户快速切换 theme 时会多次调用 `PUT /api/settings`。缓解：可加 debounce，但首次实现不加（API 是本地调用，延迟极低）
- **[风险] 即时保存失败时 UI 状态不一致** → 前端已切换但后端保存失败。缓解：保存失败时回滚 UI 状态并显示错误提示
- **[权衡] 重组布局可能影响用户习惯** → 现有用户习惯了统一保存按钮。缓解：保留 Tier 2 的保存按钮行为不变，仅新增 Tier 1 的即时保存
