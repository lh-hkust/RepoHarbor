# 远程部署安全路线图

## 概述
RepoHarbor 目前设计为本地工具。本路线图概述了在支持远程/Docker 部署之前所需的安全加固措施。

## 所需加固

### 1. API 认证中间件
- 实现 Bearer Token 或 Session Cookie 认证，作为 Axum 中间件层
- 为 Docker 部署添加 `AUTH_TOKEN` 环境变量
- 除 `/api/health` 外，所有端点均需认证

### 2. 速率限制
- 添加 `tower::limit::rate` 中间件以防止滥用
- 每个端点可配置速率限制

### 3. 安全响应头
- X-Content-Type-Options: nosniff
- X-Frame-Options: DENY
- Content-Security-Policy: default-src 'self'
- Strict-Transport-Security（配置 HTTPS 时）

### 4. 输入大小限制
- 添加 `DefaultBodyLimit` 层（最大 10MB）以防止 DoS 攻击

### 5. Docker 基础镜像固定
- 通过 SHA256 摘要固定 Docker 基础镜像，而非使用标签

### 6. HSTS 响应头
- 配置 HTTPS 时添加 HSTS 响应头

### 7. 平台令牌加密
- 使用操作系统密钥环或 AES-GCM 对平台令牌进行静态加密
- 从 Git URL 中移除令牌，改用 Git 凭据助手

### 8. SSRF 防护
- 验证下载 URL 是否匹配预期的平台域名（如 github.com 等）
