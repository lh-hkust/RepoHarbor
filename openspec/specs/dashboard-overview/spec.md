# dashboard-overview Specification

## Purpose
提供应用默认入口的概览页面，集中展示同步状态、近期任务和存储统计等高频信息，帮助用户快速了解整体运行状况。

## Requirements

### Requirement: Dashboard 同步状态摘要

系统 SHALL 在 Dashboard 概览页展示同步项状态摘要，包括总数、成功数、失败数和进行中数量。

#### Scenario: 显示状态摘要

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示所有同步项的状态摘要
- **AND** 包含总数、成功数、失败数和进行中数量
- **AND** 失败数大于零时以醒目颜色标注

#### Scenario: 点击失败数跳转

- **WHEN** 用户点击失败数量
- **THEN** 浏览器导航到 `/#/repositories?filter=failed`
- **AND** 仓库列表页自动筛选显示失败状态的同步项

#### Scenario: 空状态——无同步项

- **WHEN** 系统中没有任何同步项
- **THEN** Dashboard 状态摘要区域显示空状态提示"尚未添加同步源"
- **AND** 提供快捷入口引导用户添加同步源

#### Scenario: API 请求失败

- **WHEN** Dashboard 聚合 API 返回错误
- **THEN** 状态摘要区域显示错误提示
- **AND** 提供重试按钮

### Requirement: Dashboard 近期任务列表

系统 SHALL 在 Dashboard 概览页展示最近 N 条同步任务记录，包含任务状态、仓库名称和执行时间。

#### Scenario: 显示近期任务

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示最近 10 条同步任务记录
- **AND** 每条记录显示任务状态、仓库名称和执行时间

#### Scenario: 点击任务跳转

- **WHEN** 用户点击某条任务记录
- **THEN** 浏览器导航到 `/#/tasks?task_id=xxx`
- **AND** 任务历史页滚动定位到该任务记录

#### Scenario: 空状态——无任务记录

- **WHEN** 系统没有任何同步任务记录
- **THEN** 近期任务区域显示空状态提示"暂无同步任务"
- **AND** 不显示任务列表

#### Scenario: API 请求失败

- **WHEN** Dashboard 聚合 API 返回错误
- **THEN** 近期任务区域显示错误提示
- **AND** 提供重试按钮

### Requirement: Dashboard 存储概览

系统 SHALL 在 Dashboard 概览页展示存储统计摘要，包括总存储大小和各平台占比。

#### Scenario: 显示存储概览

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示总存储大小
- **AND** 展示各 Git 平台的存储占比

#### Scenario: 点击存储概览跳转

- **WHEN** 用户点击存储概览区域
- **THEN** 浏览器导航到 `/#/storage-stats`

#### Scenario: 空状态——无存储数据

- **WHEN** 系统没有任何存储统计数据
- **THEN** 存储概览区域显示空状态提示"暂无存储数据"
- **AND** 不显示占比图表

#### Scenario: API 请求失败

- **WHEN** Dashboard 聚合 API 返回错误
- **THEN** 存储概览区域显示错误提示
- **AND** 提供重试按钮

### Requirement: Dashboard 快捷操作

系统 SHALL 在 Dashboard 概览页提供快捷操作入口，包括添加同步源、立即同步全部和查看任务历史，作为概览信息展示的补充操作入口。

#### Scenario: 快捷添加同步源

- **WHEN** 用户点击"添加同步源"快捷入口
- **THEN** 弹出添加同步源弹窗

#### Scenario: 快捷同步全部

- **WHEN** 用户点击"立即同步全部"快捷入口
- **THEN** 触发全部同步项的同步操作
- **AND** 浏览器导航到 `/#/tasks` 查看进度

#### Scenario: 同步已在进行中

- **WHEN** 用户点击"立即同步全部"快捷入口
- **AND** 已有同步任务正在进行中
- **THEN** 显示提示"同步正在进行中"
- **AND** 不重复触发同步操作

### Requirement: Dashboard 数据刷新

系统 SHALL 在 Dashboard 概览页提供数据刷新机制，支持定时自动刷新和手动刷新。

#### Scenario: 定时自动刷新

- **WHEN** Dashboard 概览页处于打开状态
- **THEN** 系统每 30 秒自动刷新一次概览数据
- **AND** 刷新过程中不中断用户当前操作

#### Scenario: 手动刷新

- **WHEN** 用户点击 Dashboard 页面的刷新按钮
- **THEN** 系统立即重新获取概览数据
- **AND** 刷新完成后更新页面展示

### Requirement: Dashboard 聚合 API 契约

系统 SHALL 提供 `GET /api/dashboard/summary` 聚合端点，返回同步状态摘要、近期任务列表和存储概览数据的聚合 JSON。

#### Scenario: 成功获取概览数据

- **WHEN** 前端调用 `GET /api/dashboard/summary`
- **THEN** 系统返回 JSON，包含 `status_counts`（对象：`total`/`success`/`failed`/`in_progress`，均为整数）、`recent_tasks`（数组，每项含 `task_id`: string、`status`: string、`repo_name`: string、`executed_at`: ISO 8601 时间戳，最多 10 条）、`storage_summary`（对象：`total_size`: 整数字节、`per_platform`: 数组，每项含 `platform`: string、`size`: 整数字节、`percentage`: 浮点数）

#### Scenario: 数据库查询失败

- **WHEN** 后端数据库查询出错
- **THEN** 系统返回 HTTP 500 状态码
- **AND** 响应体包含 `error` 字段描述错误原因
