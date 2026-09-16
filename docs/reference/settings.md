# Settings Reference

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `default_proxy` | none | HTTP proxy for Git operations (e.g., `http://127.0.0.1:7890`) |
| `cache_ttl_days` | 7 | Cache retention period in days |
| `pause_timeout_hours` | 24 | Number of hours before a paused sync auto-expires |
| `git_path` | none | Custom git executable path (uses `PATH` if not set) |
| `theme` | system | `light` or `dark` |
| `language` | en | Interface language: `en` (English) or `zh` (Chinese) |
| `font_size` | medium | Font size: `small` / `medium` / `large` |
| `scheduler_enabled` | true | Whether the sync scheduler is enabled |
| `log_retention_days` | 30 | Automatically delete sync task records older than this many days |
| `log_retention_count` | 1000 | Maximum number of sync task records to retain |
| `llm_api_key` | none | API key for LLM security checks (never exported) |
| `llm_model` | none | LLM model identifier |
| `scheduled_checksum_action` | skip_mismatched | Default checksum mismatch handling strategy for scheduled Release syncs: `overwrite`, `keep_existing`, or `skip_mismatched` |

## Data Locations

| Platform | Database | Cache |
|----------|----------|-------|
| **Windows** | `%APPDATA%\repoharbor\repoharbor.db` | `%APPDATA%\repoharbor\cache\` |
| **macOS** | `~/Library/Application Support/repoharbor/repoharbor.db` | `~/Library/Application Support/repoharbor/cache/` |
| **Linux** | `~/.local/share/repoharbor/repoharbor.db` | `~/.local/share/repoharbor/cache/` |

## Settings API

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/api/settings` | Get all settings |
| `PUT` | `/api/settings` | Update settings |
