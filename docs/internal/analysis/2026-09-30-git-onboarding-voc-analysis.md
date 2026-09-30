# VOC Analysis: Git Installation Assistance & Visual Git Configuration

> **Date**: 2026-09-30
> **Source**: User feedback (VOC)
> **Analysts**: Product Value, Technical Architecture, UX & Onboarding (parallel subagent cross-discussion)
> **Status**: Final

---

## 1. VOC Summary

**User Voice:**

> Some users don't know how to install/configure Git. They want:
> 1. During install wizard or in settings, detect local Git environment and provide one-click Git install
> 2. In settings, provide visual Git configuration (non-global, doesn't affect global git config), with option to one-click override program-internal Git settings with global Git settings

**Divergent questions raised:**

- Bundle Git in distribution package vs download? Allow choosing a Git client?
- How to coexist with existing "Git path setting"?
- Does auto-installing Git exceed RepoHarbor's scope? What's the value?
- If Git is auto-installed, should it be registered system-wide? What about independent uninstallation?

---

## 2. Project Context

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub/GitLab repositories and releases artifacts locally.

| Aspect | Current State |
|--------|--------------|
| **Git dependency** | Requires Git pre-installed and in PATH; `GitCommand` struct (`crates/core/src/git.rs:7`) wraps git CLI via `std::process::Command` |
| **Git path setting** | `git_path` field in Settings (`Option<String>`, defaults to `"git"`); text field in Settings UI (`frontend/src/components/SettingsView.tsx:1276`) |
| **Git config management** | None — proxy passed per-command via `-c http.proxy={}` (`git.rs:57`); no `user.name`, `core.autocrlf`, `http.sslVerify` management |
| **Installer** | Inno Setup, per-user (`PrivilegesRequired=lowest`), no admin/UAC; port conflict detection; post-install options |
| **Error handling** | Missing Git → `SyncError::Other("git failed: No such file or directory")` → category `"unknown"` → raw toast message, no actionable guidance |
| **Design principles** | "No credentials" (uses system Git auth), "Low resource" (15-25MB RSS), "Safety first", "Cross-platform" |

---

## 3. Cross-Discussion Findings

Three independent analysts evaluated the VOC from different perspectives. Key findings are synthesized below.

### 3.1 Product Value & Positioning

**Verdict: The VOC's surface request (install Git for users) conflicts with RepoHarbor's identity. The underlying pain point (Git path configuration UX is poor) is legitimate.**

| Sub-Feature | Value | Positioning Fit |
|---|---|---|
| Git environment detection | **High** | Perfect — strengthens "uses system Git" principle |
| Download link if Git not found | **Medium** | Aligned — guidance, not ownership |
| Scoped Git config (non-global) | **Medium** | Borderline — edges toward Git management territory |
| Global config override toggle | **Low-Medium** | Likely redundant — `std::process::Command` inherits global config by default |
| Bundle Git in installer | **Low** | Violates — transforms from consumer to provider; adds 50MB+ to a 15-25MB tool |
| One-click Git install | **Low** | Violates — RepoHarbor should not own Git lifecycle (updates, uninstall, PATH) |

**Target user analysis**: RepoHarbor's feature set (dock-based organization, RSS monitoring, preview confirmation, `git_path` configuration) signals a **technical user base**. Users who can't install Git are unlikely to be the same users who need low-memory background repo mirroring. However, the VOC may originate from a legitimate UX complaint — "I don't know how to set up Git" when the real issue is "the settings UI doesn't help me find my existing Git."

**Competitive analysis**:

| Tool | Type | Bundles Git? | Pattern |
|------|------|-------------|---------|
| GitHub Desktop | Git GUI client | Yes | Git IS the product |
| GitKraken | Git GUI client | Yes | Git IS the product |
| Sourcetree | Git GUI client | Yes | Git IS the product |
| Jenkins Git plugin | CI/CD tool | No | Git is a dependency |
| Gitea | Git server | No | Git is a dependency |
| **RepoHarbor** | **Repo mirroring tool** | **No** | **Git is a dependency, not the product** |

**Pattern**: Tools whose core function IS Git bundle it. Tools that USE Git as a means to an end require it pre-installed. RepoHarbor is firmly in the latter category.

### 3.2 Technical Architecture & Implementation

**Git detection** — Complexity: **Low**

- PATH scan + `git --version` parse. ~100 lines Rust.
- Clean addition: `GitDetector` module in `crates/core/src/git.rs` or new `git_detect.rs`.
- No changes to `GitCommand` struct needed — detection runs before `GitCommand::new()`.
- Common locations: Windows (`C:\Program Files\Git\bin\`, `%LOCALAPPDATA%\Programs\Git\`), macOS (`/usr/bin/git`, `/opt/homebrew/bin/git`), Linux (`/usr/bin/git`, `/usr/local/bin/git`).

**Visual Git config (per-command `-c` flags)** — Complexity: **Medium**

- The `base_command()` method (`git.rs:18-28`) already injects per-command config (`-c http.proxy` at `git.rs:57`). Extending to `user.name`, `http.sslVerify`, `core.autocrlf` is a natural, low-risk extension.
- Config lives in SQLite settings table — no schema migration needed (key-value store at `settings.rs:21-60`).
- `Settings` struct / `SettingsResponse` / `UpdateSettingsBody` pattern well-established with 40+ existing fields.
- **Alternative**: `GIT_CONFIG_GLOBAL` env var pointing to app-local `.gitconfig` file — more complete but adds file I/O and parsing complexity (~800 lines vs ~500 for `-c` flags).

**"Override with global settings"** — Complexity: **Low-Medium**

- Run `git config --global --list`, parse `key=value` lines, populate settings UI.
- Read-only operation on global git config, then writes to RepoHarbor's SQLite settings. No mutation of global config.

**Bundle Git in installer** — Complexity: **High**

- Installer size: ~15MB → ~65MB (4x increase).
- GPL licensing compliance required (Git is GPL-2.0, RepoHarbor is MIT).
- Git version becomes stale between releases; security patches must be tracked.
- Windows-only — no macOS/Linux installer exists.

**Cross-platform Git install** — Complexity: **Very High**

- No installer exists for macOS/Linux.
- Different package managers (apt/dnf/brew/pacman), sudo requirements, failure modes.

**Risk analysis**:

| Risk | Severity | Mitigation |
|------|----------|-----------|
| GPL licensing (bundling Git) | Critical | Legal review required. Include GPL license text + source link. |
| Downloading executables (security) | High | SHA-256 checksum verification, HTTPS-only, GPG signature verification. |
| Git version staleness | Medium | Track Git CVEs, update bundled version per release (~4x/year). |
| User environment pollution | High | Use portable Git, never modify system PATH, never write to `~/.gitconfig`. |
| Cross-platform inconsistency | Medium | Git auto-install is Windows-only; macOS/Linux get documentation-only guidance. |

### 3.3 UX & Onboarding

**Current friction map**:

| Step | Git Friction | Severity |
|------|-------------|----------|
| Download installer | None | — |
| Run installer | No Git detection (`repoharbor.iss` checks port + old version only) | Medium |
| Open `localhost:8427` | None | — |
| First-run wizard (4 steps) | No Git check in wizard (`SetupWizard.tsx`: zero Git references) | **High** |
| Add repository, create sync item | None | — |
| Trigger first sync | **Git not found → raw error**: `"git failed: No such file or directory (os error 2)"` | **Critical** |

**Critical UX problem**: When Git is missing, the error is classified as `"unknown"` category (not `"git_error"`), and `errorMapping.ts` has no mapping for this case. The user sees a raw OS error with no actionable guidance.

**Recommended UX designs**:

1. **Git Health Card** (replaces bare `git_path` text field):
   - Status badge: "Git Detected" / "Git Not Found"
   - Version display: "Git 2.43.0"
   - Path display + "Change Path" / "Verify" buttons
   - If not found: "Install Git" link + "Set Path Manually" option

2. **Advanced Git Configuration** (collapsible, collapsed by default):
   - Line Endings (`core.autocrlf`): Auto / True / False / Inherit
   - SSL Verification (`http.sslVerify`): Enabled / Disabled / Inherit
   - "Import Global Git Settings" button — reads `git config --global --list`, fills program-local fields

3. **Error recovery**: When sync fails due to missing Git → actionable error card with "Install Git" / "Go to Settings" buttons (instead of raw toast)

4. **Pre-sync check**: Before starting sync, verify Git is available; if not, show inline error instead of starting a doomed sync

---

## 4. Synthesized Assessment

### 4.1 Requirement Rationality

| VOC Component | Rational? | Rationale |
|---|---|---|
| Git detection in settings | **Yes** | Legitimate UX gap. Current `git_path` text field is inadequate. |
| One-click Git install | **Partially** | The pain point is real, but RepoHarbor becoming a Git distributor is a positioning stretch. Download-link approach is the maximum acceptable intervention. |
| Visual Git config (non-global) | **Yes** | Useful for `core.autocrlf`, `http.sslVerify` in enterprise environments. `-c` flags approach is clean and non-polluting. |
| Override with global settings | **Redundant** | `std::process::Command` inherits global config by default. "Import" (read-only) is useful; "override" is unnecessary. |

### 4.2 Impact Scope

| Area | Impact | Details |
|------|--------|---------|
| `crates/core/src/git.rs` | Low | Add `detect_version()` method, extend `base_command()` with `-c` flags |
| `crates/server/src/routes/settings.rs` | Low | Add 4-5 new settings fields, follow existing pattern |
| `crates/core/src/error.rs` | Low | Add `GitNotFound` error classification rule |
| `frontend/src/components/SettingsView.tsx` | Medium | Replace `git_path` text field with Health Card, add collapsible Advanced Git Config |
| `frontend/src/utils/errorMapping.ts` | Low | Add mapping for `git_not_found` category |
| `scripts/installer/repoharbor.iss` | None (MVP) | No installer changes needed for MVP; detection runs at app runtime |
| Cross-platform | None (MVP) | Detection + documentation works on all platforms |

### 4.3 Value vs Effort Matrix

| Feature | Value | Effort | Priority |
|---------|-------|--------|----------|
| Fix error classification for missing Git | High | Small | **P0** |
| Git status detection endpoint | High | Small | **P0** |
| Git Health Card in Settings | High | Medium | **P0** |
| Pre-sync Git check | High | Medium | **P0** |
| Error mapping for Git not found | High | Small | **P0** |
| "Browse" button for git_path | Medium | Small | **P1** |
| Wizard Git check (conditional alert) | Medium | Medium | **P1** |
| Advanced Git config (`-c` flags) | Medium | Medium | **P2** |
| Import global Git settings | Low-Medium | Low-Medium | **P2** |
| One-click Git download (Windows) | Low | High | **P3** |
| Bundle Git in installer | Low | High | **Reject** |
| Cross-platform Git install | Low | Very High | **Reject** |

---

## 5. Recommendations

### 5.1 Decision Summary

| VOC Item | Decision | Rationale |
|---|---|---|
| Git detection + improved path UX | **Accept** | High value, perfect positioning fit, low effort |
| Download link if Git not found | **Accept** | Aligned with "uses system Git" principle |
| Fix error handling for missing Git | **Accept** (new) | Critical UX fix independent of VOC — prevents dead-end errors |
| Scoped Git config (`-c` flags) | **Defer to P2** | Medium value, needs validation of which config items users actually need |
| Import global Git settings | **Defer to P2** | Convenience feature, read-only import is safe |
| One-click Git download & install | **Defer to P3** | Low value for target users, high complexity, Windows-only |
| Bundle Git in installer | **Reject** | Violates positioning, GPL licensing risk, 4x installer size increase |
| Cross-platform Git install | **Reject** | No macOS/Linux installer exists; very high complexity |

### 5.2 Recommended Implementation Approach

**Approach C (Documentation + Detection) for MVP**, with **Approach D (Hybrid: Detection + Optional Download) as Phase 3** if user demand validates.

**Key architectural decisions**:

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Config injection method | Per-command `-c` flags | Already proven at `git.rs:57`. No file I/O. Config lives in SQLite. |
| Config scope | App-local only (never write global) | User environment safety. "Import global" is read-only. |
| Detection module | Extend `crates/core/src/git.rs` | Co-located with `GitCommand`. Detection is prerequisite to `GitCommand::new()`. |
| Settings storage | Existing key-value table | No migration. Follows established pattern. |
| Frontend placement | Sync tab in `SettingsView.tsx` | `git_path` field already at line 1277. Add Health Card + collapsible Advanced section. |
| Installer changes | None for MVP | Detection runs at app runtime, not install time. |

### 5.3 Prioritized Roadmap

#### P0 — MVP (Must Have)

1. **Fix error classification** — Add `GitNotFound` classification rule in `error.rs`; distinguish "binary not found" from other git errors
2. **Git status endpoint** — `GET /api/git/status` returning `{ found, version, path, lfs_found }`
3. **Git Health Card** — Replace bare `git_path` text field with status badge + version + path + "Verify" button
4. **Error mapping** — Add `git_not_found` category in `errorMapping.ts` with actionable message + "Go to Settings" link
5. **Pre-sync Git check** — Before starting sync, verify Git is available; show inline error if not

#### P1 — Should Have

6. **"Browse" button for git_path** — File picker dialog instead of text field (reuse `FolderPickerModal` pattern)
7. **Wizard Git check** — Conditional alert in Step 0 (Welcome) if Git not detected; non-blocking
8. **Download links** — Platform-specific Git download links (git-scm.com, Git for Windows, Homebrew)

#### P2 — Nice to Have

9. **Advanced Git config** — `core.autocrlf`, `http.sslVerify` as program-local `-c` flags; collapsible section in Settings
10. **Import global Git settings** — Read `git config --global --list`, populate program-local fields; read-only, one-time action

#### P3 — Future (if user demand validates)

11. **One-click Git download (Windows)** — Modal with download progress, auto-detect on completion; portable Git extracted to app data directory; per-user, no system PATH modification
12. **Installer Git detection** — Check in `repoharbor.iss PrepareToInstall`; info message if Git not found

#### Rejected

- **Bundle Git in installer** — Violates positioning, GPL licensing, 4x size increase, maintenance burden
- **Cross-platform Git install** — No macOS/Linux installer, very high complexity, different package managers
- **Allow choosing a Git client** — RepoHarbor uses Git CLI, not GUI clients; exposing this choice would confuse users

---

## 6. Answers to Divergent Questions

| Question | Answer | Rationale |
|----------|--------|-----------|
| Bundle Git or download? | **Neither (MVP); download-only (P3)** | Bundling violates positioning and licensing. Download-on-demand is acceptable if user demand validates, and only for Windows. |
| Allow choosing a Git client? | **No** | RepoHarbor uses Git CLI binary (`git clone`, `git sparse-checkout`). GUI clients don't expose CLI in the same way. |
| How to coexist with "Git path setting"? | **Health Card replaces the bare text field** | The text field becomes "Change Path" within the card. Auto-detection fills it. Existing `git_path` setting preserved. |
| Does auto-installing Git exceed scope? | **Yes, for bundling; borderline for download** | RepoHarbor is a Git consumer, not provider. Download-link is maximum acceptable intervention. One-click download is P3, not MVP. |
| Register system-wide or per-user? | **Per-user** (if P3 is implemented) | Matches RepoHarbor's own `PrivilegesRequired=lowest` model. No UAC, no system PATH modification. |
| Independent uninstallation? | **Yes, if P3 is implemented** | Git should appear separately in Add/Remove Programs. RepoHarbor uninstaller should NOT remove Git. |
| Auto-detect or hide? | **Auto-detect, always show status** | Even developers benefit from knowing Git is properly configured. Hiding creates uncertainty. |

---

## 7. Key Assumptions to Validate

| # | Assumption | Impact if Wrong | POC Required |
|---|-----------|----------------|-------------|
| 1 | `-c` flags cover all config users need | May need `GIT_CONFIG_GLOBAL` file approach | Test with `user.name`, `http.sslVerify`, `http.proxy`, `core.autocrlf` |
| 2 | Users have Git installed but path not auto-detected | Detection + guidance is sufficient | Track support tickets after MVP |
| 3 | GPL bundling is legally acceptable | Blocks any bundle/download approach | Legal counsel review (only needed for P3+) |
| 4 | Portable Git works with `--depth 1 --sparse` | P3 download approach fails if not | Test with Git for Windows Portable |
| 5 | `git config --global --list` output is parseable across versions | P2 import feature breaks | Test on Git 2.30-2.45 |

---

## 8. References

- [Git platform abstraction design](docs/superpowers/specs/2026-09-09-git-platform-abstraction-design.md)
- [Installer wizard design](docs/superpowers/specs/2026-09-04-installer-wizard-design.md)
- [Settings reference](docs/reference/settings.md)
- [Design philosophy](docs/explanation/design-philosophy.md)
- [Getting started](docs/tutorials/getting-started.md)
- Source: `crates/core/src/git.rs` — `GitCommand` struct and git invocation
- Source: `crates/server/src/routes/settings.rs` — Settings API and validation
- Source: `frontend/src/components/SettingsView.tsx` — Settings UI
