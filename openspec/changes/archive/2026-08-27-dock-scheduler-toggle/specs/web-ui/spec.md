## ADDED Requirements

### Requirement: Dock scheduler toggle switch

系统 SHALL 在渡口管理界面的每个渡口行中显示调度开关 toggle 组件，允许用户即时切换该渡口的调度状态。

#### Scenario: Toggle scheduler off from dock row

- **WHEN** 用户在渡口行中点击调度开关 toggle
- **AND** 当前开关状态为开启
- **THEN** 前端调用 `PATCH /api/docks/:id` 发送 `{ "scheduler_enabled": false }`
- **AND** 成功后 toggle 切换为关闭状态
- **AND** 显示"调度已暂停"提示

#### Scenario: Toggle scheduler on from dock row

- **WHEN** 用户在渡口行中点击调度开关 toggle
- **AND** 当前开关状态为关闭
- **THEN** 前端调用 `PATCH /api/docks/:id` 发送 `{ "scheduler_enabled": true }`
- **AND** 成功后 toggle 切换为开启状态
- **AND** 显示"调度已开启"提示

#### Scenario: Toggle reflects server state on page load

- **WHEN** 用户打开渡口管理页面
- **THEN** 每个渡口行的 toggle 开关状态反映数据库中的 `scheduler_enabled` 值
- **AND** 新创建的渡口默认为开启状态
