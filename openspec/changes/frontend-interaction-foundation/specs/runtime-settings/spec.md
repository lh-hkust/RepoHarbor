## ADDED Requirements

### Requirement: 默认入口页面设置

系统 SHALL 在设置中持久化存储 `default_landing_page` 配置项，允许用户在一级页面范围内自定义应用启动时的默认入口页面，默认值为 `dashboard`。

#### Scenario: 读取默认入口设置

- **WHEN** 应用启动并访问根路径
- **THEN** 系统从数据库 settings 表读取 `default_landing_page` 值
- **AND** 重定向到对应的页面 URL

#### Scenario: 修改默认入口

- **WHEN** 用户在设置页将默认入口从 dashboard 改为 repositories
- **AND** 点击保存
- **THEN** 系统将 `default_landing_page` 更新为 repositories
- **AND** 下次访问根路径时重定向到 `/#/repositories`

#### Scenario: 默认入口选项范围

- **WHEN** 用户在设置页查看默认入口选项
- **THEN** 选项列表包含所有一级页面（dashboard、repositories、tasks、settings、storage-stats）
- **AND** 不包含二级 tab 或更深层级页面
