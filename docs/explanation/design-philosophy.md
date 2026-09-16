# Design Philosophy

## Why the Name RepoHarbor?

GitHub is an ocean of repositories; RepoHarbor is your local harbor.

## Metaphor System

| Metaphor | Function |
|----------|----------|
| **Harbor** | Local storage — repositories sail from the GitHub ocean and dock at your harbor |
| **Docks** | Group-level harbors — each dock has its own root path and naming strategy |
| **Cargo inspection** | Preview confirmation — before each sync, file-level changes are displayed for review before writing |
| **Harbor log** | Run log — each sync operation records status, file counts, and failure categories |
| **Customs check** | LLM intelligent agent — optional pre-sync analysis to detect mass deletions, protocol changes, and suspicious artifacts |
| **Tides** | Scheduling — repositories sync at your configured rhythm, like tides arriving on time |

## Design Principles

1. **Safety first:** All sync operations require preview confirmation; mirror mode has built-in protections
2. **No credentials:** Uses the system's existing Git authentication, stores no tokens
3. **Low resource:** Target 15-25MB memory, suitable for long-running background operation
4. **Cross-platform:** Full support for Windows, Linux, and macOS

## Port Number: 8427

RepoHarbor uses port **8427** as its default port. This was chosen because:

1. **Mnemonic**: "8427" spells "HARB" on a phone keypad — matching "Harbor" in the project name
2. **Conflict avoidance**: Port 8080 (the common default) conflicts with Harbor container registry and many other development tools
3. **Non-privileged**: Port 8427 is above 1024, so no root/admin privileges needed

### Port Resolution Priority

The server resolves the listen port in this order (highest priority first):

1. CLI flag: `--port <PORT>`
2. Environment variable: `REPOHARBOR_PORT=<PORT>`
3. Settings file: `settings.listen_port`
4. Default: `8427`

This allows multiple test sessions to run in parallel by specifying different ports via CLI or environment variable.
