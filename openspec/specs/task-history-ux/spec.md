# task-history-ux Specification

## Purpose
定义任务历史页面的用户体验规范，涵盖表格列设计、状态显示方式、错误信息展示、排序与分页控件、文件变更列展示等前端行为要求，确保用户能高效追溯同步执行结果。

## Requirements

### Requirement: 仓库与触发类型列

系统 SHALL 在任务历史表格中显示"仓库"列和"触发类型"列。仓库列 SHALL 显示任务关联的仓库名称。触发类型列 SHALL 显示任务的触发来源（手动触发或自动调度触发）。

#### Scenario: 显示仓库列
- **WHEN** 用户查看任务历史表格
- **THEN** 表格中 SHALL 包含"仓库"列，显示任务关联的仓库名称

#### Scenario: 显示触发类型列
- **WHEN** 用户查看任务历史表格
- **THEN** 表格中 SHALL 包含"触发类型"列，显示"手动触发"或"自动调度"

### Requirement: 错误信息完整展示

系统 SHALL 在错误信息列中显示截断的错误摘要，同时通过鼠标悬浮 tooltip 显示完整错误信息。对于超长错误信息（超过 500 字符），系统 SHALL 支持点击展开行内详情或弹出模态框，并支持复制到剪贴板。错误单元格 SHALL 显示视觉提示（内联 SVG info 图标）表明可交互。错误信息列的列宽 SHALL 合理分配，避免其它列过宽浪费空间。

#### Scenario: 错误信息截断显示
- **WHEN** 错误信息长度超过列宽
- **THEN** 表格中显示截断的错误摘要
- **AND** 鼠标悬浮时通过 tooltip 显示完整错误信息
- **AND** 错误单元格 SHALL 显示视觉提示表明可交互

#### Scenario: 超长错误信息展开
- **WHEN** 错误信息超过 500 字符
- **THEN** 点击错误单元格 SHALL 展开行内详情或弹出模态框
- **AND** 展开内容 SHALL 支持复制到剪贴板

#### Scenario: 列宽合理分配
- **WHEN** 表格渲染时
- **THEN** 错误信息列 SHALL 获得足够的列宽以显示有意义的内容
- **AND** 其它列不应过宽导致空间浪费

### Requirement: 状态列显示优化

系统 SHALL 使用彩色 SVG 图标加简短文本标签的方式显示任务状态。所有图标 SHALL 使用内联 SVG（沿用项目现有 Feather/Lucide 风格），SHALL NOT 使用 emoji。状态显示 SHALL 具备自解释性，用户无需对照图例即可理解状态含义。

#### Scenario: 状态显示 - 成功
- **WHEN** 任务状态为 success
- **THEN** 状态列 SHALL 显示绿色 check-circle SVG 图标和"成功"文本标签

#### Scenario: 状态显示 - 失败
- **WHEN** 任务状态为 failed
- **THEN** 状态列 SHALL 显示红色 x-circle SVG 图标和"失败"文本标签

#### Scenario: 状态显示 - 运行中
- **WHEN** 任务状态为 running
- **THEN** 状态列 SHALL 显示琥珀色 loader SVG 图标（带旋转动画）和"运行中"文本标签

#### Scenario: 状态显示 - 已取消
- **WHEN** 任务状态为 cancelled 或 interrupted
- **THEN** 状态列 SHALL 显示灰色 minus-circle SVG 图标和"已取消"文本标签

#### Scenario: 可访问性标签
- **WHEN** 屏幕阅读器读取状态列
- **THEN** SHALL 读取到完整的状态文本标签

### Requirement: 文件变更列合并展示

系统 SHALL 将文件变更的三列（新增、修改、删除）合并为单一"文件变更"列，使用紧凑格式展示（如 `+5 ~3 -1`），零值项省略。三种变更数量 SHALL 使用颜色区分：绿色表示新增、琥珀色表示修改、红色表示删除。

#### Scenario: 合并列紧凑展示
- **WHEN** 任务有文件变更
- **THEN** 单列 SHALL 以紧凑格式展示三种变更数量（如 `+5 ~3 -1`）
- **AND** 零值项 SHALL 省略（如仅有新增和删除时显示 `+5 -1`）

#### Scenario: 无文件变更
- **WHEN** 任务无任何文件变更
- **THEN** 文件变更列 SHALL 显示 `--`

### Requirement: 排序控件图标化

系统 SHALL 使用内联 SVG 方向箭头图标表示排序状态，替代文字描述。所有图标 SHALL 使用内联 SVG，SHALL NOT 使用 emoji 或 Unicode 符号字符。点击排序列 SHALL 在升序和降序之间切换，图标 SHALL 相应变化。

#### Scenario: 排序方向图标
- **WHEN** 用户点击可排序的列头
- **THEN** 列头 SHALL 显示升序（向上箭头 SVG）或降序（向下箭头 SVG）图标
- **AND** 不使用文字描述排序方向

#### Scenario: 未排序列默认图标
- **WHEN** 列未处于排序状态
- **THEN** 列头 SHALL 显示中性排序图标（双向箭头 SVG）或不显示图标

### Requirement: 分页控件优化

系统 SHALL 使用清晰的分页导航控件。分页按钮文本 SHALL 准确表达"上一页/下一页"的含义，或使用页码导航。SHALL NOT 使用"上一步/下一步"等有歧义的文本。

#### Scenario: 分页文本清晰
- **WHEN** 用户查看分页区域
- **THEN** 上一页按钮 SHALL 标注"上一页"或使用左箭头图标
- **AND** 下一页按钮 SHALL 标注"下一页"或使用右箭头图标

#### Scenario: 页码导航
- **WHEN** 任务总数超过单页限制
- **THEN** 系统 SHALL 显示当前页码和总页数（如"第 2 页 / 共 5 页"）

### Requirement: 路径显示一致性

系统 SHALL 统一任务历史中渡口配置路径的显示格式。所有路径 SHALL 统一显示为相对路径形式（相对于渡口根路径或数据根目录），SHALL NOT 在同一列中混合使用绝对路径和相对路径。

#### Scenario: 路径格式统一
- **WHEN** 渡口配置列显示路径
- **THEN** 所有路径 SHALL 使用相对路径格式
- **AND** 不混合显示绝对路径和相对路径

### Requirement: 错误类别过滤器完整性

系统 SHALL 在错误类别过滤器中列出所有后端支持的错误类别，包括 disk_space 类别。过滤器列表 SHALL 与后端错误分类保持同步。

#### Scenario: 过滤器包含所有错误类别
- **WHEN** 用户打开错误类别过滤器
- **THEN** 过滤器 SHALL 列出所有后端支持错误类别
- **AND** 包括 disk_space 类别

### Requirement: 表格列顺序

系统 SHALL 按以下顺序显示任务历史表格列：状态、仓库、触发类型、开始时间、完成时间、时长、文件变更、错误类别、错误信息、渡口配置。

#### Scenario: 列顺序
- **WHEN** 用户查看任务历史表格
- **THEN** 列顺序 SHALL 为：状态 | 仓库 | 触发类型 | 开始时间 | 完成时间 | 时长 | 文件变更 | 错误类别 | 错误信息 | 渡口配置
