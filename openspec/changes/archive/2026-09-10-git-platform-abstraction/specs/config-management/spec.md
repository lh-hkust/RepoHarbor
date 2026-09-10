## MODIFIED Requirements

### Requirement: Config validation

系统 SHALL 在导入或更新配置时执行全面验证，包括路径存在性、URL 格式、分支/路径一致性、目标名称合法性和目标路径唯一性。URL 格式校验 SHALL 接受所有已启用平台的 URL，不再仅限 `https://github.com/`。

#### Scenario: Invalid source URL

- **WHEN** 配置中某同步项的 sourceUrl 属于未启用的平台
- **THEN** 系统拒绝该配置并返回验证错误"平台 {platform} 未启用"
- **WHEN** 配置中某同步项的 sourceUrl 不匹配任何已启用平台的域名
- **THEN** 系统拒绝该配置并返回验证错误"无法识别的 Git 平台"

#### Scenario: GitHub URL accepted

- **WHEN** 配置中某同步项的 sourceUrl 为 `https://github.com/owner/repo`
- **AND** GitHub 平台已启用
- **THEN** 系统接受该配置

#### Scenario: GitLab URL accepted

- **WHEN** 配置中某同步项的 sourceUrl 为 `https://gitlab.com/owner/repo`
- **AND** GitLab 平台已启用
- **THEN** 系统接受该配置

#### Scenario: Branch and sourcePath consistency

- **WHEN** 同步项的 sourceUrl 是仓库 URL（无 /tree/ 路径）
- **AND** branch 或 sourcePath 不为空
- **THEN** 系统返回验证错误，要求 branch 和 sourcePath 与 sourceUrl 一致

#### Scenario: Duplicate destination path

- **WHEN** 两个目标解析到相同的本地路径
- **THEN** 系统返回验证错误

#### Scenario: Multiple direct destinations

- **WHEN** 一个同步项有多个 mode 为 direct 的目标
- **THEN** 系统返回验证错误，要求仅一个 direct 目标
