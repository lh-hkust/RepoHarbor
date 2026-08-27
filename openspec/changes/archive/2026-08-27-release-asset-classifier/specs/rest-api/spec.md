## ADDED Requirements

### Requirement: Release asset classification endpoint

系统 SHALL 提供 `POST /api/releases/classify` 端点，接收 GitHub 仓库 owner 和 repo，自动获取最新 Release 制品列表并返回每个制品的分类结果。

#### Scenario: Classify release assets

- **WHEN** 客户端发送 `POST /api/releases/classify`，body 包含 `{ "owner": "rust-lang", "repo": "rust-analyzer" }`
- **THEN** 系统获取该仓库最新 Release 的制品列表
- **AND** 对每个制品执行规则引擎分类
- **AND** 返回 `{ "assets": [{ "name": "...", "os": "windows", "arch": "x64" }, ...] }`
- **AND** 无法识别的 os 或 arch 字段值为 `null`

#### Scenario: Classify with proxy

- **WHEN** 客户端发送 `POST /api/releases/classify`，body 包含 `{ "owner": "...", "repo": "...", "proxy": "http://127.0.0.1:7890" }`
- **THEN** 系统使用指定代理获取 Release 制品列表

#### Scenario: Repository not found

- **WHEN** 客户端发送 `POST /api/releases/classify`，但 owner/repo 不存在
- **THEN** 系统返回 HTTP 404，错误 category 为 `not_found`

#### Scenario: No releases available

- **WHEN** 客户端发送 `POST /api/releases/classify`，但该仓库没有 Release
- **THEN** 系统返回 `{ "assets": [] }`
