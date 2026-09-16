# RepoHarbor Repository Cleanliness Audit

> **Date:** 2026-09-16
> **Method:** 5 parallel subagent analyses with cross-review
> **Scope:** Gitignore, lock files, file layout, port/healthcheck, commit conventions

---

## Executive Summary

| # | Area | Severity | Key Finding |
|---|------|----------|-------------|
| 1 | `.comet/` tracked files | **High** | 363 ephemeral workflow files tracked in git (3 root + 360 nested in `openspec/`) |
| 2 | `package-lock.json` registry contamination | **Critical** | 263 of 325 `resolved` URLs point to `cmc.centralrepo.rnd.huawei.com` — breaks builds outside Huawei intranet |
| 3 | `reset_states.py` at root | **Medium** | Hardcoded `C:\Users\l00511986\` path, leaks username, duplicates server startup recovery |
| 4 | Port 8080 hardcoded in 6+ locations | **Medium** | High-conflict port, no centralized constant, frontend proxy mismatch (8090 vs 8080) |
| 5 | No dedicated health endpoint | **Medium** | Healthcheck uses business API `/api/docks` instead of a lightweight `/api/health` |
| 6 | Commit convention compliance ~5% | **High** | 68% of last 50 commits contain Chinese; 90% use invalid scopes; no hooks or CI enforcement |
| 7 | Scattered test directories | **Medium** | 5 separate test-related dirs; `tests/` root has zero `.rs` files — all markdown reports |
| 8 | No `AGENTS.md` | **Medium** | AI agents have no machine-readable guardrails for committing |

---

## 1. Gitignore & Temporary Files

### 1.1 Tracked files that should be ignored

| Path | Tracked Count | Should Ignore? | Reason |
|------|--------------|----------------|--------|
| `.comet/batches/` | 1 | **YES** | Comet workflow batch state — ephemeral |
| `.comet/config.yaml` | 1 | **YES** | Comet tool configuration — local state |
| `.comet/current-change.json` | 1 | **YES** | Active workflow pointer — changes per session |
| `openspec/changes/*/.comet/` | 360 | **YES** | Nested comet artifacts (run-state, checkpoints, trajectories) |
| `.superpowers/sdd/` | 5 | **YES** | SDD progress, review diffs, task reports — already in .gitignore but still tracked |
| `.test-data/` | 2 | **YES** | Test server error logs — runtime output |

### 1.2 .gitignore additions needed

```gitignore
# Expand existing entries
.comet/                          # was: .comet/skills/
.superpowers/                    # already listed, but files still tracked

# New entries
.test-data/
openspec/changes/*/.comet/

# Test report artifacts (keep test code, ignore generated reports)
testing/
integration-tests/test-results.csv
integration-tests/*.md
tests/**/*.md
```

**Important:** Adding to .gitignore does NOT untrack already-tracked files. Must run:
```bash
git rm -r --cached .comet/ .superpowers/ .test-data/
git rm -r --cached "openspec/changes/*/.comet/"
```

### 1.3 Scattered test directories

| Directory | Content | Problem |
|-----------|---------|---------|
| `crates/core/tests/` | 15 `.rs` files | **Correct** — Rust integration tests |
| `crates/server/tests/` | 14 `.rs` files | **Correct** — Rust integration tests |
| `tests/` | 12 `.md` files, 0 `.rs` | **Misleading** — named like Rust test dir but contains only reports |
| `testing/` | 8 `.md` files | **Ambiguous** — duplicates `tests/` naming |
| `integration-tests/` | 8 `.md` + 1 `.csv` + 1 `.ps1` | **Mixed** — reports + one script |
| `docs/integration-tests/` | 6 `.md` files | **Correct pattern** — test docs in docs |

**Recommendation:** Move all `.md` test reports to `docs/integration-tests/<feature>/`. Move `run-tests.ps1` to `scripts/`. Remove empty `tests/`, `testing/`, `integration-tests/` dirs.

### 1.4 Preventing agents from committing temp files

**4-layer defense:**

1. **.gitignore expansion** (passive) — patterns above
2. **Pre-commit hook** (active) — reject commits touching `.comet/`, `.superpowers/`, `.test-data/`
3. **AGENTS.md** (instructional) — explicit "Do NOT Commit" list
4. **CI check** (enforcement) — GitHub Actions step that fails PRs containing agent files

---

## 2. Lock File Policies

### 2.1 Cargo.lock — Correct, no changes needed

| Aspect | Status |
|--------|--------|
| Tracked in git | Yes (correct for applications) |
| Registry URLs | Clean — uses crates.io index, no mirror contamination |
| Portability | Fully portable — Cargo.lock is registry-agnostic |

### 2.2 package-lock.json — CRITICAL: registry contamination

| Registry | URL Count | Percentage |
|----------|----------|------------|
| `cmc.centralrepo.rnd.huawei.com` | 263 | 81% |
| `registry.npmjs.org` | 62 | 19% |

**Impact:**
- `npm ci` in Dockerfile **fails** outside Huawei intranet (263 URLs unreachable)
- CI uses `npm install` (not `npm ci`) — lock file versions not enforced
- External contributors cannot build the frontend

### 2.3 .npmrc — incomplete

Current: `legacy-peer-deps=true` only. Missing `registry=` line.

### 2.4 Dockerfile — missing .npmrc copy

```dockerfile
# Current (line 4):
COPY frontend/package*.json ./
# Should be:
COPY frontend/package*.json frontend/.npmrc ./
```

Without `.npmrc`, `npm ci` doesn't apply `legacy-peer-deps=true`, risking peer dependency failures.

### 2.5 Documentation inconsistency

`docs/contributing/contributing.md` references `pnpm` (lines 55, 250-251) but project uses **npm**.

### 2.6 Recommendations

| Priority | Action |
|----------|--------|
| **P0** | Regenerate `package-lock.json` with `registry=https://registry.npmjs.org/` |
| **P0** | Add `registry=https://registry.npmjs.org/` to `frontend/.npmrc` |
| **P0** | Copy `.npmrc` in Dockerfile |
| **P1** | Switch CI from `npm install` to `npm ci` |
| **P1** | Fix `pnpm` references in contributing.md to `npm` |

**Regeneration procedure:**
```bash
cd frontend/
echo "registry=https://registry.npmjs.org/" > .npmrc
echo "legacy-peer-deps=true" >> .npmrc
rm -rf node_modules package-lock.json
npm install
grep -c "cmc.centralrepo" package-lock.json  # must be 0
```

---

## 3. Unmanaged Files & Root Layout

### 3.1 reset_states.py

| Issue | Detail |
|-------|--------|
| Hardcoded path | `C:\Users\l00511986\AppData\Roaming\repoharbor\repoharbor.db` |
| Leaks username | `l00511986` exposed in public repo |
| Duplicates server logic | Server already resets stuck states on startup |
| Wrong location | Developer utility at repo root |

**Recommendation:** Remove from git. If manual reset is needed, document the `sqlite3` one-liner in `docs/troubleshooting.md`. If kept, move to `scripts/dev/` and parameterize the path.

### 3.2 Root directory layout assessment

| File | Mainstream at root? | Verdict |
|------|---------------------|---------|
| `Cargo.toml` | Yes — Rust workspace convention | **Keep** |
| `Cargo.lock` | Yes — alongside Cargo.toml | **Keep** |
| `rust-toolchain.toml` | Yes — rustup looks at workspace root | **Keep** |
| `Dockerfile` | Yes — dominant convention | **Keep** |
| `docker-compose.yml` | Yes — dominant convention | **Keep** |
| `.dockerignore` | Yes — must be at build context root | **Keep** |
| `README.md` / `README.zh-CN.md` | Yes — standard | **Keep** |
| `CONTRIBUTING.md` | Yes — GitHub auto-detects | **Keep** |
| `reset_states.py` | **No** — dev utility | **Remove or move** |
| `mockups/` | Borderline — could be `docs/mockups/` | **Consider moving** |

**Docker files at root vs `docker/` subdirectory:** Keep at root. Mainstream convention, zero-config, `.dockerignore` must be at context root anyway. Moving adds complexity for no benefit unless multiple Dockerfiles are needed.

---

## 4. Default Port & Healthcheck

### 4.1 Port 8080 hardcoding inventory

| Location | Line | Usage | Category |
|----------|------|-------|----------|
| `crates/server/src/main.rs` | 14 | `unwrap_or(8080)` — primary default | **Critical** |
| `Dockerfile` | 29-30 | `EXPOSE 8080` + `CMD --port 8080` | **Critical** |
| `docker-compose.yml` | 5, 11 | Port mapping + healthcheck URL | **Critical** |
| `frontend/vite.config.ts` | 8 | Dev proxy target `localhost:8090` | **Bug — mismatch** |
| `frontend/src/components/SettingsView.tsx` | 212, 662 | UI fallback `8080` | **Critical** |
| `scripts/installer/repoharbor.iss` | 211, 213 | Port conflict check | **Critical** |
| `openspec/specs/*/spec.md` | 5 spec files | Mandate 8080 as default | **Spec** |
| `README.md` / `README.zh-CN.md` | 43, 52 | Quickstart docs | **Docs** |

### 4.2 Why 8080 is problematic

- **High conflict risk:** Used by Tomcat, Jenkins, Harbor registry, SonarQube, many proxies
- **Naming collision:** Harbor container registry also uses 8080
- **Frontend mismatch:** Vite proxy targets 8090, server defaults to 8080 — `npm run dev` + `cargo run` doesn't work without manual port override

### 4.3 Recommended port: 8427

- **Mnemonic:** 8427 spells "HARB" on phone keypad — HARbor → HARB
- **IANA:** Unassigned, no major software uses it
- **Conflict risk:** Very low

### 4.4 Healthcheck endpoint

**Current:** `curl -f http://localhost:8080/api/docks` — heavyweight business API, returns dock list with DB queries.

**Recommended:** `GET /api/health` — lightweight endpoint:

```json
// 200 OK — healthy
{"status":"ok","version":"1.0.0"}

// 503 — unhealthy
{"status":"unhealthy","error":"database unreachable"}
```

Design: minimal DB ping (`SELECT 1`), <50ms response, no business data, HTTP status semantics (200/503).

### 4.5 Centralize port default

Define a constant in Rust:
```rust
pub const DEFAULT_PORT: u16 = 8427;
```
Reference in Dockerfile/docker-compose via env var `REPOHARBOR_PORT` (already supported by `resolve_port()`).

---

## 5. Commit Message Convention Enforcement

### 5.1 Violation statistics (last 20 commits)

| Rule | Compliant | Violations | Rate |
|------|-----------|------------|------|
| English-only | 11 | 9 | 55% |
| Valid type prefix | 19 | 1 | 95% |
| Valid scope (or omitted) | 2 | 18 | **10%** |
| Imperative mood | 19 | 1 | 95% |
| Subject <= 72 chars | ~17 | ~3 | ~85% |
| No merge commits | 19 | 1 | 95% |
| **Fully compliant** | **~1** | **~19** | **~5%** |

Last 50 commits: **68% contain Chinese characters.**

### 5.2 Root causes

1. **No active git hooks** — only `.sample` files; `post-commit` exists but only tracks AI metadata
2. **No CI commit validation** — `build-release.yml` only builds on tags
3. **No `AGENTS.md`** — AI agents have no machine-readable instructions
4. **No branch protection** — direct pushes to main possible
5. **Contributing guide says hooks are "optional"** — never set up
6. **Scope list too narrow** — `mui`, `comet`, `installer`, `stats` not defined but commonly used

### 5.3 Enforcement measures

#### Layer 1: Local git hooks (`.githooks/` + `core.hooksPath`)

Create `.githooks/commit-msg` that validates:
- Conventional commit format regex
- CJK character rejection (Unicode range check)
- Trailing period rejection
- Actionable error messages with doc links

Create `.githooks/pre-commit` that runs:
- `cargo fmt --check`
- `cargo clippy -- -D warnings`

Setup script: `scripts/setup-hooks.sh` → `git config core.hooksPath .githooks`

#### Layer 2: CI enforcement

```yaml
# .github/workflows/commit-lint.yml
on: pull_request
jobs:
  commit-lint:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - name: Validate commit messages
        run: |
          # Check format + CJK rejection on all PR commits
```

#### Layer 3: AGENTS.md

Create `AGENTS.md` at repo root with:
- Allowed types and scopes (machine-readable)
- "English ONLY" rule (bold, explicit)
- Common mistakes to avoid (`mui` scope, `checkoff` type, Chinese subjects)
- Pre-commit checklist

#### Layer 4: Branch protection

- Require PR (no direct push to `main`)
- Require `commit-lint` status check
- Squash merge only
- Require linear history

### 5.4 Scope list expansion

Current scopes don't match real-world usage. Recommended additions:

| New scope | Replaces | Rationale |
|-----------|----------|-----------|
| `ui` | `mui` | Cross-cutting UI changes |
| `installer` | — | Packaging scripts |
| `stats` | — | Statistics/dashboard |
| `workflow` | `comet` | CI/CD and dev workflow |

### 5.5 Existing non-compliant commits

**Do NOT rewrite history.** 34+ violations in last 50 commits span multiple branches. Accept the past, enforce forward from an "enforcement date" noted in CONTRIBUTING.md.

---

## 6. Consolidated Action Plan

### P0 — Critical (do first)

| # | Action | Area |
|---|--------|------|
| 1 | Regenerate `package-lock.json` with `registry.npmjs.org` | Lock files |
| 2 | Add `registry=https://registry.npmjs.org/` to `frontend/.npmrc` | Lock files |
| 3 | Copy `.npmrc` in Dockerfile | Lock files |
| 4 | Untrack 363 `.comet/` files (`git rm -r --cached`) | Gitignore |
| 5 | Untrack `.superpowers/` and `.test-data/` files | Gitignore |
| 6 | Remove `reset_states.py` from git | Unmanaged files |

### P1 — High priority

| # | Action | Area |
|---|--------|------|
| 7 | Expand `.gitignore` (`.comet/`, `.test-data/`, test reports) | Gitignore |
| 8 | Consolidate test reports to `docs/integration-tests/` | Test dirs |
| 9 | Create `.githooks/commit-msg` + `.githooks/pre-commit` | Commit enforcement |
| 10 | Create `AGENTS.md` at repo root | Agent guardrails |
| 11 | Add `/api/health` endpoint | Healthcheck |
| 12 | Change default port from 8080 to 8427 (6+ locations) | Port |
| 13 | Fix Vite proxy mismatch (`8090` → `8427`) | Port |
| 14 | Switch CI from `npm install` to `npm ci` | Lock files |
| 15 | Fix `pnpm` references in contributing.md | Docs |

### P2 — Medium priority

| # | Action | Area |
|---|--------|------|
| 16 | Add `.github/workflows/commit-lint.yml` | Commit enforcement |
| 17 | Enable branch protection on `main` | Commit enforcement |
| 18 | Update CONTRIBUTING.md: hooks "mandatory" not "optional" | Docs |
| 19 | Expand scope list (`ui`, `installer`, `stats`, `workflow`) | Commit conventions |
| 20 | Update OpenSpec specs to reference new port + health endpoint | Specs |
| 21 | Move `mockups/` to `docs/mockups/` | Layout |
| 22 | Define `DEFAULT_PORT` constant in Rust code | Port centralization |

---

## 7. Cross-Review Notes

- **Consensus:** All 3 subagents touching agent files (1, 3, 5) independently recommend creating `AGENTS.md`
- **No contradictions:** Subagent findings are complementary, not conflicting
- **Amplification:** Subagent 1 found 363 `.comet/` files (including nested in openspec/) — this scale wasn't visible from root directory listing alone
- **Critical discovery:** Subagent 2's finding about Huawei internal registry URLs in `package-lock.json` is the single highest-severity issue — it breaks Docker builds for anyone outside the corporate network
- **Port mismatch bug:** Subagent 4 found that `frontend/vite.config.ts` targets port 8090 while server defaults to 8080 — this is a pre-existing developer experience bug, not just a style issue
