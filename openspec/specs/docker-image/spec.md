# docker-image Specification

## Purpose
Docker 镜像构建能力提供多阶段 Dockerfile，将 RepoHarbor 编译为包含 git 的精简 Linux 运行镜像，支持 `docker build` 一键构建。

## Requirements

### Requirement: 多阶段 Dockerfile

项目根目录 SHALL 包含 `Dockerfile`，使用多阶段构建：
1. **构建阶段**：使用 Rust official image 编译 repoharbor-server（启用 headless feature），使用 Node image 构建前端
2. **运行阶段**：基于精简镜像（alpine 或 debian-slim），安装 git，复制编译产物

#### Scenario: docker build 成功

 WHEN 在项目根目录运行 `docker build -t repoharbor .`
 THEN 构建 SHALL 成功完成，生成可运行的 Docker 镜像

#### Scenario: 镜像包含 git

 WHEN 在生成的镜像中运行 `git --version`
 THEN git SHALL 可用，返回版本信息

#### Scenario: 镜像包含 repoharbor-server 二进制

 WHEN 在生成的镜像中运行 `repoharbor-server --port 8080`
 THEN 服务 SHALL 在容器内 8080 端口监听

### Requirement: .dockerignore 优化构建上下文

项目根目录 SHALL 包含 `.dockerignore` 文件，排除 `target/`、`node_modules/`、`.git/`、`dist/`、`.worktrees/` 等不必要文件，减少构建上下文大小。

#### Scenario: 构建上下文不包含 target 目录

 WHEN 运行 `docker build` 并检查构建上下文
 THEN `target/`、`node_modules/`、`.git/` 目录 SHALL NOT 被发送到 Docker 守护进程

### Requirement: 镜像默认以 headless 模式运行

Dockerfile 的 `CMD` 指令 SHALL 默认以 headless 模式启动 repoharbor-server，监听 8080 端口，数据目录设为 `/data/repoharbor`。

#### Scenario: 容器默认启动

 WHEN 运行 `docker run -p 8080:8080 repoharbor`
 THEN 容器 SHALL 启动 repoharbor-server，监听 8080 端口，数据存储在 `/data/repoharbor/`

#### Scenario: 容器数据持久化

 WHEN 运行 `docker run -p 8080:8080 -v repoharbor-data:/data/repoharbor repoharbor`，创建数据后重启容器
 THEN 之前创建的数据 SHALL 仍然存在
