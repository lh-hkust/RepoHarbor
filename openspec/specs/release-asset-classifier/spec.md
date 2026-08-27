# release-asset-classifier Specification

## Purpose
TBD - created by archiving change release-asset-classifier. Update Purpose after archive.
## Requirements
### Requirement: Asset classification by extension mapping

系统 SHALL 通过扩展名映射表识别 Release 制品的目标平台。映射表覆盖常见平台特定扩展名。

#### Scenario: Windows extension mapping

- **WHEN** 制品文件名以 `.exe` 或 `.msi` 结尾
- **THEN** 系统识别目标平台为 Windows

#### Scenario: Linux extension mapping

- **WHEN** 制品文件名以 `.deb` 或 `.rpm` 或 `.AppImage` 结尾
- **THEN** 系统识别目标平台为 Linux

#### Scenario: macOS extension mapping

- **WHEN** 制品文件名以 `.dmg` 结尾
- **THEN** 系统识别目标平台为 macOS

#### Scenario: Generic extension no mapping

- **WHEN** 制品文件名以 `.zip` 或 `.tar.gz` 或 `.tgz` 结尾
- **THEN** 系统不通过扩展名判定平台，继续尝试关键词匹配

### Requirement: Asset classification by OS keyword matching

系统 SHALL 通过文件名中的 OS 关键词识别目标平台。关键词匹配不区分大小写。

#### Scenario: Windows keyword

- **WHEN** 制品文件名（小写化后）包含 `windows`、`win`、`pc-windows` 或 `win64`
- **THEN** 系统识别目标平台为 Windows

#### Scenario: Linux keyword

- **WHEN** 制品文件名（小写化后）包含 `linux`、`gnu-linux` 或 `unknown-linux`
- **THEN** 系统识别目标平台为 Linux

#### Scenario: macOS keyword

- **WHEN** 制品文件名（小写化后）包含 `macos`、`mac`、`darwin` 或 `apple`
- **THEN** 系统识别目标平台为 macOS

### Requirement: Asset classification by architecture alias table

系统 SHALL 通过架构别名表识别制品的目标架构。别名表覆盖常见架构命名变体。

#### Scenario: x64 architecture aliases

- **WHEN** 制品文件名（小写化后）包含 `x64`、`amd64`、`x86_64` 或 `x86-64`
- **THEN** 系统识别目标架构为 x64

#### Scenario: ARM64 architecture aliases

- **WHEN** 制品文件名（小写化后）包含 `arm64`、`aarch64` 或 `arm-64`
- **THEN** 系统识别目标架构为 ARM64

#### Scenario: x86 architecture aliases

- **WHEN** 制品文件名（小写化后）包含 `x86`、`i386`、`i686` 或 `386`
- **THEN** 系统识别目标架构为 x86

#### Scenario: No architecture alias match

- **WHEN** 制品文件名不包含任何已知架构别名
- **THEN** 系统将架构标记为 unknown（`None`）

### Requirement: Classification result structure

系统 SHALL 返回包含 OS 和架构的分类结果，两者独立判定，可分别 为 identified 或 unknown。

#### Scenario: Both OS and architecture identified

- **WHEN** 制品文件名为 `rust-analyzer-x86_64-pc-windows-msi.exe`
- **THEN** 系统返回 `{ os: "windows", arch: "x64" }`

#### Scenario: OS identified, architecture unknown

- **WHEN** 制品文件名为 `myapp-1.0.dmg`
- **THEN** 系统返回 `{ os: "macos", arch: null }`

#### Scenario: Both unknown

- **WHEN** 制品文件名为 `Source code.zip` 或 `CHANGELOG.md`
- **THEN** 系统返回 `{ os: null, arch: null }`

### Requirement: Classification matching priority

系统 SHALL 按以下优先级顺序匹配：扩展名映射 > OS 关键词 > 架构别名。当高优先级规则命中 OS 后仍继续尝试架构匹配。

#### Scenario: Extension determines OS, keyword determines arch

- **WHEN** 制品文件名为 `myapp-linux-arm64.deb`
- **THEN** 系统通过扩展名 `.deb` 识别 OS 为 Linux
- **AND** 通过架构别名 `arm64` 识别架构为 ARM64

#### Scenario: Extension and keyword agree on OS

- **WHEN** 制品文件名为 `tool-windows-x64.exe`
- **THEN** 系统通过扩展名 `.exe` 识别 OS 为 Windows
- **AND** 通过关键词 `windows` 确认 OS 为 Windows（一致）
- **AND** 通过架构别名 `x64` 识别架构为 x64

