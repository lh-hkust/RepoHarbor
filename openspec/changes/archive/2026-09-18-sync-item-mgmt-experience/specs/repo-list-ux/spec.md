## MODIFIED Requirements

### Requirement: 仓库列表热区交互

系统 SHALL 将仓库名、同步状态、大小三个单元格设为热区，点击触发不同的详情展示行为。系统 SHALL NOT 在页面加载时自动打开任何仓库的抽屉。

#### Scenario: 点击仓库名打开抽屉

- **WHEN** 用户点击仓库行的仓库名单元格
- **THEN** 系统打开该仓库的详情抽屉
- **AND** 抽屉显示该仓库的同步项列表
- **AND** 抽屉点击事件不触发行选中

#### Scenario: 页面加载不自动打开抽屉

- **WHEN** 用户导航到仓库列表页面
- **THEN** 系统加载仓库列表
- **AND** 不自动打开任何仓库的抽屉
- **AND** 抽屉仅在用户主动点击仓库名时打开

#### Scenario: 点击同步状态打开 Popover

- **WHEN** 用户点击仓库行的同步状态单元格
- **THEN** 系统在该单元格附近弹出 Popover
- **AND** Popover 显示该仓库各同步项的状态列表（名称 + 状态 + 最后同步时间）
- **AND** Popover 首次打开时从后端懒加载同步项数据
- **AND** 再次点击状态单元格或点击 Popover 外部关闭 Popover

#### Scenario: 点击大小打开 Popover

- **WHEN** 用户点击仓库行的大小单元格
- **THEN** 系统在该单元格附近弹出 Popover
- **AND** Popover 显示该仓库各同步项的大小明细（名称 + 大小 + 占比）
- **AND** Popover 首次打开时从后端懒加载同步项数据
- **AND** 再次点击大小单元格或点击 Popover 外部关闭 Popover
