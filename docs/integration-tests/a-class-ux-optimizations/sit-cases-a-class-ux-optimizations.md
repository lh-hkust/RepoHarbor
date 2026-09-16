# SIT Test Cases — A-Class UX Optimizations

> Change: A-class UX optimizations (OS/arch multi-select, path validation, naming preview, non-empty dir warning)
> Date: 2026-08-25
> Server: http://127.0.0.1:18080

## Round 1: API-Based Tests

### A. Regression — Existing API Endpoints

| ID | Test | Method | Expected |
|----|------|--------|----------|
| A1 | List docks | GET /api/docks | 200, returns array |
| A2 | List sync items | GET /api/sync-items | 200, returns array |
| A3 | Get settings | GET /api/settings | 200, returns settings object |
| A4 | Filesystem browse | GET /api/fs/browse?path=C:\ | 200, returns DirEntry[] |
| A5 | Filesystem validate | POST /api/fs/validate?path=C:\ | 200, returns {exists, is_dir, is_readable} |
| A6 | Create dock (valid path) | POST /api/docks | 200, returns dock object |
| A7 | Update sync item release_filter | PATCH /api/sync-items/:id | 200, platforms array preserved |
| A8 | Scheduler status | GET /api/scheduler/status | 200, returns {enabled, scheduled_count} |

### B. Release Filter API — Platform/Architecture Data Flow

| ID | Test | Method | Expected |
|----|------|--------|----------|
| B1 | Update release_filter with OS platforms | PATCH /api/sync-items/:id { release_filter: { platforms: ["win","linux"], ... } } | 200, platforms stored as array |
| B2 | Update release_filter with arch patterns | PATCH /api/sync-items/:id { release_filter: { include_patterns: [".*(x64\|amd64\|x86_64).*"], ... } } | 200, patterns stored |
| B3 | Read back release_filter | GET /api/sync-items/:id | 200, platforms and include_patterns match |
| B4 | Empty platforms (all OS) | PATCH /api/sync-items/:id { release_filter: { platforms: [], ... } } | 200, empty array stored |
| B5 | Empty include_patterns | PATCH /api/sync-items/:id { release_filter: { include_patterns: [], ... } } | 200, empty array stored |

## Round 2: Browser-Based Tests

### C. Release OS/Architecture Multi-Select (A1)

| ID | Test | Steps | Expected |
|----|------|-------|----------|
| C1 | OS checkboxes appear for release type | Settings > Repositories > select repo > Add Sync Item > set type=release | OS checkboxes (Windows/Linux/macOS) visible |
| C2 | OS checkbox toggles platform | Check "Windows" checkbox | platforms includes "win" |
| C3 | Multiple OS selection | Check Windows + Linux | Both "win" and "linux" in platforms |
| C4 | Architecture checkboxes appear | Same as C1 | Architecture checkboxes (x64/ARM64/x86) visible |
| C5 | Arch checkbox adds include pattern | Check "x64 / AMD64" | include_patterns contains ".*(x64\|amd64\|x86_64).*" |
| C6 | Arch checkbox removes pattern | Uncheck "x64 / AMD64" | pattern removed from include_patterns |
| C7 | Custom patterns preserved | Type custom pattern in textarea, then toggle arch | Both custom and arch patterns present |
| C8 | Save release item with OS+arch | Fill form, click Add | Item created, filter saved correctly |
| C9 | Edit existing release item | Edit item with existing platforms | OS checkboxes pre-checked correctly |

### D. Path Validation (A2)

| ID | Test | Steps | Expected |
|----|------|-------|----------|
| D1 | Valid path shows success | Settings > Docks > type existing path (e.g. C:\) | "Path is valid" message in green |
| D2 | Invalid path shows error | Type "Z:\nonexistent\path" | Error message in red |
| D3 | Non-existent drive | Type "Z:\" (if Z: doesn't exist) | "Drive does not exist" message |
| D4 | Validating state | Type path, observe | "Validating..." appears briefly |
| D5 | Folder picker still works | Click "..." button | FolderPickerModal opens |
| D6 | Path from folder picker validates | Select folder in picker | Selected path shows validation result |
| D7 | Dock creation with valid path | Enter name + valid path, click Create | Dock created successfully |

### E. Naming Strategy Validation + Preview (A3)

| ID | Test | Steps | Expected |
|----|------|-------|----------|
| E1 | Preview shows example path | Settings > Docks > type "{owner}/{repo}" | Preview shows "octocat/hello-world" |
| E2 | Unknown variable warning | Type "{unknown}/{repo}" | Warning: "Unknown variable: {unknown}" |
| E3 | Known variables no warning | Type "{owner}/{repo}/{type}" | No warnings |
| E4 | All variables in preview | Type "{owner}/{repo}/{branch}/{type}/{host}" | Preview: "octocat/hello-world/main/source/github.com" |
| E5 | Empty strategy | Clear the input | No preview, no warnings |
| E6 | Duplicate variables allowed | Type "{type}/{type}" | Preview shows "source/source", no warning |
| E7 | Fixed string in strategy | Type "myfolder/{repo}" | Preview shows "myfolder/hello-world", no warning |

### F. Non-Empty Directory Warning (A4)

| ID | Test | Steps | Expected |
|----|------|-------|----------|
| F1 | Non-empty dir shows warning | Type path to non-empty directory | Warning: "This directory is not empty..." |
| F2 | Empty dir shows valid | Type path to empty directory | "Path is valid" message |
| F3 | Warning doesn't block creation | Enter non-empty path + name, click Create | Dock created (warning is advisory only) |
| F4 | Warning clears on path change | Change to empty directory | Warning replaced by "valid" message |
