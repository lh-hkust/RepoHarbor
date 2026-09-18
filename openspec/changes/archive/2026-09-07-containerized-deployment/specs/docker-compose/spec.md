> **Note:** This archived spec references port 8080, which has since been changed to 8427.

## Purpose

Docker Compose 编排能力提供 `docker-compose.yml`，实现一键启动 RepoHarbor 服务，含数据卷、端口映射和环境变量配置。

## ADDED Requirements

### Requirement: docker-compose.yml 服务定义

项目根目录 SHALL 包含 `docker-compose.yml`，定义 `repoharbor` 服务：
- 使用本地构建的镜像（`build: .`）
- 映射端口 8080:8080
- 挂载命名卷 `repoharbor-data` 到 `/data/repoharbor`
- 设置环境变量 `REPOHARBOR_DATA_DIR=/data/repoharbor`

#### Scenario: docker compose up 启动服务

 WHEN 运行 `docker compose up -d`
 THEN repoharbor 服务 SHALL 启动，端口 8080 可访问

#### Scenario: docker compose down 保留数据

 WHEN 运行 `docker compose down` 后再 `docker compose up -d`
 THEN 之前创建的数据 SHALL 仍然存在（命名卷未被删除）

### Requirement: 环境变量可配置

`docker-compose.yml` SHALL 支持通过 `.env` 文件或环境变量覆盖以下配置：
- `REPOHARBOR_PORT`：映射端口（默认 8080）
- `REPOHARBOR_DATA_DIR`：数据目录（默认 /data/repoharbor）

#### Scenario: 自定义端口

 WHEN 设置 `REPOHARBOR_PORT=9090` 并运行 `docker compose up -d`
 THEN 服务 SHALL 在宿主机 9090 端口可访问

#### Scenario: 自定义数据目录

 WHEN 设置 `REPOHARBOR_DATA_DIR=/custom/data` 并运行 `docker compose up -d`
 THEN 服务 SHALL 将数据存储在 `/custom/data/` 路径

### Requirement: 健康检查配置

`docker-compose.yml` SHALL 为 repoharbor 服务配置健康检查，定期请求 `/api/docks` 端点验证服务可用性。

#### Scenario: 服务健康状态

 WHEN repoharbor 服务正常启动并运行
 THEN `docker compose ps` SHALL 显示服务状态为 healthy

#### Scenario: 服务异常时标记 unhealthy

 WHEN repoharbor 服务无法响应 HTTP 请求
 THEN `docker compose ps` SHALL 在超时后显示服务状态为 unhealthy
