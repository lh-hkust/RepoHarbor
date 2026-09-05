## Why

当前 `filesystem` 路由的 `browse`、`mkdir`、`validate`、`canonical` 四个端点接受任意路径，**零路径校验**——用户（或攻击者）可以浏览、创建、验证系统中任意目录：

- `browse`: 可列出任意目录内容
- `validate`: 可探测任意路径是否存在
- `mkdir`: 可在任意位置创建目录
- `canonical`: 可获取任意路径的规范形式

这是当前代码库中**最大的安全漏洞**。四个 handler 均未查询任何 dock 配置，也未校验路径边界。同步引擎内部已有路径守卫函数，但 filesystem 路由完全没有使用。

## What Changes

- `browse`、`validate`、`canonical`、`mkdir` 四个端点增加路径边界校验：所有文件系统操作必须限制在指定 dock 的根路径子树内
- 新增 `dock_id` 为必填参数，用于确定路径校验的边界
- 路径校验失败时返回 `403 Forbidden`，不泄露路径是否存在
- 前端文件浏览器组件适配：传递当前 dock_id

## Capabilities

### New Capabilities

- `filesystem-path-validation`: filesystem 路由路径守卫——所有文件系统操作限制在 dock root_path 子路径内，拒绝越界访问

### Modified Capabilities

- `filesystem-browse`、`filesystem-mkdir`、`filesystem-validate`、`filesystem-canonical`: 新增 `dock_id` 必填参数，操作范围限制在 dock root_path 子树内

## Impact

- **API**：`browse`/`validate`/`canonical` 新增 `dock_id` 必填参数；`mkdir` 新增 `dock_id` 必填字段（Breaking Change）
- **前端**：文件浏览器组件需传递 `dock_id`
- **依赖**：无新增依赖
- **数据库**：无变更
- **测试**：需覆盖路径越界拒绝、dock 子路径允许、符号链接逃逸等安全场景