## MODIFIED Requirements

### Requirement: Extended settings

系统 SHALL 支持以下扩展设置项：cache_ttl_days（缓存保留天数，默认 7）、db_path（数据库路径，默认平台数据目录）、pause_timeout_hours（异常暂停超时小时数，默认 24）、listen_port（监听端口，默认 8080）、auto_start（开机自启，默认 false）。修改 `db_path` 时系统 SHALL 自动复制现有数据到新路径。修改 `listen_port` 时系统 SHALL 触发优雅重启。修改 `auto_start` 时系统 SHALL 动态修改注册表自启项。

#### Scenario: Default data directory

- **WHEN** 系统首次启动且 db_path 未设置
- **THEN** 系统使用平台数据目录作为数据存储路径
- **AND** Windows 上为 %APPDATA%/repomirror/
- **AND** macOS 上为 ~/Library/Application Support/repomirror/
- **AND** Linux 上为 ~/.local/share/repomirror/

#### Scenario: Custom database path with data migration

- **WHEN** 用户在设置中修改 db_path 为自定义路径
- **THEN** 系统将数据库文件和缓存目录复制到新路径
- **AND** 更新 db_path 设置
- **AND** 在新路径重新打开数据库
- **AND** 提示用户需要重启服务

#### Scenario: Listen port configuration

- **WHEN** 用户修改 listen_port 设置
- **THEN** 系统触发优雅重启流程，在新端口上重新启动

#### Scenario: Auto-start toggle

- **WHEN** 用户修改 auto_start 设置
- **THEN** 系统动态添加或删除注册表自启项

#### Scenario: Cache TTL configuration

- **WHEN** 用户修改 cache_ttl_days 设置
- **THEN** 系统在下次缓存清理周期使用新的 TTL 值
- **AND** 已存在的缓存条目按新 TTL 重新计算过期时间

#### Scenario: Pause timeout configuration

- **WHEN** 用户修改 pause_timeout_hours 设置
- **THEN** 系统在下次暂停超时检查周期使用新的超时值
- **AND** 已存在的暂停状态按新超时重新计算
