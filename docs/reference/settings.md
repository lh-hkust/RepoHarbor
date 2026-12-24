# Settings Reference

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| `default_proxy` | none | HTTP proxy for Git operations (e.g., `http://127.0.0.1:7890`) |
| `cache_ttl_days` | 7 | Cache retention period in days |
| `db_path` | none | Custom SQLite database path |
| `pause_timeout_hours` | 24 | Number of hours before a paused sync auto-expires |
| `git_path` | none | Custom git executable path (uses `PATH` if not set) |
| `theme` | system | `light` or `dark` |
| `language` | en | Interface language: `en` (English) or `zh` (Chinese) |
| `font_size` | medium | Font size: `small` / `medium` / `large` |
| `log_retention_days` | 30 | Automatically delete sync task records older than this many days |
| `log_retention_count` | 1000 | Maximum number of sync task records to retain |
| `log_auto_cleanup_interval` | 300 | Auto-cleanup interval in seconds |
| `wizard_completed` | none | Setup wizard completion timestamp |
| `scheduled_checksum_action` | skip_mismatched | Default checksum mismatch handling strategy for scheduled Release syncs: `overwrite`, `keep_existing`, or `skip_mismatched` |
| `llm_api_key` | none | API key for LLM security checks (never exported) |
| `llm_model` | none | LLM model identifier |
| `llm_endpoint` | none | LLM API endpoint URL |
| `llm_api_format` | none | LLM API format (e.g., `openai`) |
| `listen_port` | 8427 | Server listen port |
| `auto_start` | false | Auto-start on system boot |
| `api_quota_threshold` | 5 | API quota warning threshold |
| `disk_space_threshold_gb` | 1 | Disk space warning threshold in GB |
| `default_landing_page` | none | Default landing page after login |
| `runtime_config_retention_days` | 14 | Runtime config retention period in days |

### Planned: Feature Flags

The following feature flag fields are planned for the runtime feature toggle system (see [product decisions summary](../explanation/product-decisions.md)):

| Setting | Default | Description |
|---------|---------|-------------|
| `feature_storage_stats` | true | Storage statistics dashboard and background snapshot/cache tasks |
| `feature_notifications` | true | Event broadcasting, webhook dispatch, notification persistence |
| `feature_auto_start` | true | OS auto-start and system tray |
| `feature_version_check` | true | Automatic GitHub release version checking |
| `feature_csv_export` | true | Task history CSV export button |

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
| `POST` | `/api/settings/restart` | Restart the server (applies new settings) |

## Platform Tokens

The **Sync** tab has a platform token field for each platform. The platform token is the credential RepoHarbor itself uses to call the platform API — to mirror repositories, to check releases or to classify them. It is separate from the account tokens below it and the two are not interchangeable.

- **Validate before save:** when the token input has a token, clicking **Validate** sends the token to `POST /api/platforms/:platform/verify` first, without storing it. Only when the platform accepts the token is it saved through `PUT /api/platforms/:platform/token`. An invalid token is never written to storage. When the input is empty, **Validate** verifies the token already stored for the platform.
- **Error messages:** a failed verification shows a message mapped from the same error codes the account routes use (`account_invalid_token`, `account_insufficient_permissions`, `account_rate_limited`, `account_upstream_unavailable`, `account_timeout`), so the copy matches the account section. An invalid token or insufficient permissions clears the input box; a connection failure keeps it for retry.
- **Quota unchanged:** the quota display (`GET /api/platforms/:platform/quota`) is unaffected — it stays best-effort and does not block on token validity.

## Platform Accounts

The **Sync** tab of the settings page has an **Accounts** section below the platform tokens. An account is a login of a platform whose starred and watched lists RepoHarbor can read, so that repositories on those lists can be added to a dock. Adding, verifying or removing an account takes effect at once; accounts are not part of the settings that are saved together.

- **Required permissions:** the personal access token of an account needs at least the read permissions *Starring* and *Watching* of the platform.
- **Creating the token:** next to the hint under the token field, a "Create a fine-grained token →" link opens GitHub's fine-grained token page in a new tab, and a line of small gray text under it names the key steps — sign in, name the token and set an expiration, keep Repository access on "All repositories", enable the read permissions Starring and Watching under Account permissions, generate the token and paste it here (a token is shown only once). When adding fails because the token lacks the permissions, the same link is appended to the error message.
- **Avatar through the server:** the avatar of an account row is loaded by the server (`GET /api/platform-accounts/:id/avatar`) and proxied to the page — through the global proxy setting, like every account request — so it no longer depends on the browser reaching the platform's image host. Without an avatar, or when the picture fails to load, the row shows the initial of the login on a color picked from a fixed palette by the login's hash, so accounts that fall back stay apart by color.
- **Platform and type tags:** the name of each account row carries a small tag with the platform (GitHub) and one with the kind of account — Personal or Organization, as the platform reports the identity (GitHub's `type` of `GET /user`), stored on the account as its `account_type`.
- **Difference from the platform token:** the platform token is the credential RepoHarbor itself uses to call the platform API, for example to mirror repositories, to check releases or to classify them. The token of an account belongs to that login alone and serves only to read its starred and watched lists. Neither token is used in place of the other.
- **Not exported with the configuration:** accounts, their tokens and their saved lists are not part of the configuration export, so importing a configuration on another installation brings no account along.
- **Deleted by a factory reset:** a factory reset deletes every account together with its token and its lists, and the backup taken before the reset does not contain them either. To keep using an account afterwards, add it again.
