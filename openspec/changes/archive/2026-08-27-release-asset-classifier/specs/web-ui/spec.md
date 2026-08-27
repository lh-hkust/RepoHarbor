## ADDED Requirements

### Requirement: Release asset auto-detect button

系统 SHALL 在 Release 过滤面板中提供"自动识别"按钮，点击后调用 classify API 获取制品分类结果，并根据结果自动填充 OS、架构和格式勾选项。

#### Scenario: Auto-detect fills OS and architecture

- **WHEN** 用户点击"自动识别"按钮
- **THEN** 前端调用 `POST /api/releases/classify` 获取分类结果
- **AND** 根据识别到的 OS 自动勾选对应 OS 复选框
- **AND** 根据识别到的架构自动勾选对应架构复选框
- **AND** 根据制品扩展名自动填充格式输入框

#### Scenario: Auto-detect shows classification results

- **WHEN** 自动识别 API 返回结果
- **THEN** 前端展示每个制品的分类结果列表
- **AND** 每个制品显示文件名、识别的 OS 和架构
- **AND** OS 或架构为 unknown 的制品标注"未识别"

#### Scenario: User overrides auto-detected selections

- **WHEN** 自动识别填充勾选项后
- **AND** 用户手动修改了 OS 或架构的勾选状态
- **THEN** 以用户手动修改为准保存

#### Scenario: Auto-detect with no releases

- **WHEN** 用户点击"自动识别"按钮
- **AND** API 返回空制品列表
- **THEN** 前端显示"未找到 Release 制品"提示
- **AND** 不修改任何勾选项
