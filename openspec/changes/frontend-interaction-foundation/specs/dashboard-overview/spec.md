## Purpose

提供应用默认入口的概览页面，集中展示同步状态、近期任务和存储统计等高频信息，帮助用户快速了解整体运行状况。

## ADDED Requirements

### Requirement: Dashboard 同步状态摘要

系统 SHALL 在 Dashboard 概览页展示同步项状态摘要，包括总数、成功数、失败数和进行中数量。

#### Scenario: 显示状态摘要

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示所有同步项的状态摘要
- **AND** 包含总数、成功数、失败数和进行中数量
- **AND** 失败数大于零时以醒目颜色标注

#### Scenario: 点击失败数跳转

- **WHEN** 用户点击失败数量
- **THEN** 页面跳转到仓库列表页
- **AND** 自动筛选显示失败状态的同步项

### Requirement: Dashboard 近期任务列表

系统 SHALL 在 Dashboard 概览页展示最近 N 条同步任务记录，包含任务状态、仓库名称和执行时间。

#### Scenario: 显示近期任务

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示最近 10 条同步任务记录
- **AND** 每条记录显示任务状态、仓库名称和执行时间

#### Scenario: 点击任务跳转

- **WHEN** 用户点击某条任务记录
- **THEN** 页面跳转到任务历史页
- **AND** 定位到该任务记录

### Requirement: Dashboard 存储概览

系统 SHALL 在 Dashboard 概览页展示存储统计摘要，包括总存储大小和各平台占比。

#### Scenario: 显示存储概览

- **WHEN** 用户打开 Dashboard 概览页
- **THEN** 页面展示总存储大小
- **AND** 展示各 Git 平台的存储占比

#### Scenario: 点击存储概览跳转

- **WHEN** 用户点击存储概览区域
- **THEN** 页面跳转到存储统计页

### Requirement: Dashboard 快捷操作

系统 SHALL 在 Dashboard 概览页提供快捷操作入口，包括添加同步源、立即同步全部和查看任务历史。

#### Scenario: 快捷添加同步源

- **WHEN** 用户点击"添加同步源"快捷入口
- **THEN** 弹出添加同步源弹窗

#### Scenario: 快捷同步全部

- **WHEN** 用户点击"立即同步全部"快捷入口
- **THEN** 触发全部同步项的同步操作
- **AND** 跳转到任务历史页查看进度
