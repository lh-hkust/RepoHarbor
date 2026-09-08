## MODIFIED Requirements

### Requirement: Item list display

系统 SHALL 在主区域显示当前选中文件夹组中的同步项列表，每项显示名称、类型、状态、最后同步时间和存储大小。列表 SHALL 支持按存储大小排序和按大小区间筛选。

#### Scenario: Display items in folder group

- **WHEN** 用户在文件夹树中选择一个文件夹组
- **THEN** 主区域显示该文件夹组中的所有同步项
- **AND** 每项显示 sourceUrl、type、last_status、last_synced_at、storage_size

#### Scenario: Filter by status

- **WHEN** 用户点击状态过滤器选择"失败"
- **THEN** 项列表仅显示 last_status 为 failed 的项

#### Scenario: Sort items by size

- **WHEN** 用户点击列表的"大小"列头切换排序
- **THEN** 列表按 storage_size 从大到小或从小到大排列

#### Scenario: Filter items by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 storage_size 在指定区间内的同步项

## ADDED Requirements

### Requirement: Dock list size column and sort

系统 SHALL 在 Dock 列表中显示每个 dock 的存储总大小列，并支持按大小排序。

#### Scenario: Dock list shows size column

- **WHEN** 用户查看 Dock 列表
- **THEN** 每个 dock 行显示 total_size 列（该 dock 下所有同步项 storage_size 之和）
- **AND** 大小以人类可读格式显示（如 1.2 GB、345 MB）

#### Scenario: Sort docks by size

- **WHEN** 用户点击 Dock 列表的"大小"列头切换排序
- **THEN** 列表按 total_size 从大到小或从小到大排列

#### Scenario: Filter docks by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 total_size 在指定区间内的 dock

### Requirement: Repository list size column and sort

系统 SHALL 在仓库列表中显示每个仓库的存储总大小列，并支持按大小排序和区间筛选。

#### Scenario: Repository list shows size column

- **WHEN** 用户查看某 dock 下的仓库列表
- **THEN** 每个仓库行显示 total_size 列（该仓库所有同步项 storage_size 之和）
- **AND** 大小以人类可读格式显示

#### Scenario: Sort repositories by size

- **WHEN** 用户点击仓库列表的"大小"列头切换排序
- **THEN** 列表按 total_size 从大到小或从小到大排列

#### Scenario: Filter repositories by size range

- **WHEN** 用户在大小筛选输入框中输入最小值和/或最大值
- **THEN** 列表仅显示 total_size 在指定区间内的仓库
