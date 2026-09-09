# Verification Report: git-platform-abstraction

## Summary

| Dimension    | Status |
|--------------|--------|
| Completeness | 39/39 tasks complete, 7/7 capabilities implemented |
| Correctness  | 4/7 capabilities fully pass; 3/7 have gaps |
| Coherence    | Design decisions followed; 1 concurrency issue |

**Verification Mode:** full
**Verify Failures:** 0 (first attempt)
**Build Evidence:** `cargo test --workspace` exit=0 (430+ passed, 0 failed, 3 ignored)
**Frontend Build:** `npm run build` exit=0 (48 modules, 1.05s)
**Code Review:** Integration review completed — 1 CRITICAL, 5 IMPORTANT issues

## 7-Check Results (openspec-verify-change)

### Check 1: tasks.md all tasks complete [x]
**PASS** — All 39 tasks across 10 task groups are marked `[x]`.

### Check 2: Implementation matches design.md high-level decisions
**PARTIAL PASS** — 6/8 decisions fully followed:
- Decision 1 (trait location): PASS — `crates/core/src/platform/mod.rs`
- Decision 2 (unified data model): PASS — `Release`, `ReleaseAsset`
- Decision 3 (PlatformQuotaTracker): PARTIAL — Race condition in `get()`+`update_from_headers()` read-then-write pattern (IMPORTANT C2)
- Decision 4 (token plaintext storage): PASS — `platform_tokens` table
- Decision 5 (URL detection strategy): PASS — `detect_platform()`
- Decision 6 (GitLab project ID): PASS — URL-encoded `owner%2Frepo`
- Decision 7 (path conflict detection): PASS — `detect_path_conflicts()`
- Decision 8 (API routes): PARTIAL — `set_platform_enabled` is a no-op stub (IMPORTANT I2)

### Check 3: Implementation matches Design Doc (technical design)
**PARTIAL PASS** — Most design doc sections implemented, with gaps:
- GitPlatform trait (§1): PASS
- PlatformRegistry (§1.3): PASS
- QuotaTracker update_state (§2.1): PASS
- PlatformQuotaTracker (§2.2): PARTIAL — Race condition (C2)
- GitHub implementation (§3): PASS
- GitLab implementation (§4): PARTIAL — `download_asset` doesn't inject auth (I5), `fetch_rate_limit` is no-op (I4, by design but incomplete)
- Platform detection (§5): PASS
- Path conflict detection (§6): PASS

### Check 4: Capability spec scenarios all pass
**PARTIAL PASS** — 4/7 capabilities fully pass:

| Capability | Status | Gap |
|------------|--------|-----|
| git-platform-trait | PASS | — |
| platform-auth | PARTIAL | Token storage works; token never injected into clone flow (C1) |
| platform-detection | PARTIAL | URL detection works; enable/disable is stub (I2) |
| path-conflict-detection | PASS | — |
| rate-limit-status-query | PARTIAL | Quota endpoint works; `refresh_if_stale` hardcodes GitHub URL (I1) |
| api-quota-aware-scheduling | PARTIAL | Scheduler uses platform_quota; releases routes hardcode "github" (I3) |
| config-management | PASS | — |

### Check 5: proposal.md goals satisfied
**PARTIAL PASS** — Most goals met, with gaps:
- GitPlatform trait: PASS
- GitHub refactor: PASS
- GitLab implementation: PASS (with gaps in download auth)
- Token storage: PASS
- Token injection into git clone: **FAIL** — `inject_token()` exists but `sync.rs:36` passes `None` (C1)
- URL auto-detection: PASS
- Multi-platform quota: PASS (with race condition)
- Path conflict detection: PASS
- Platform enable/disable: **FAIL** — `set_platform_enabled` is a stub (I2)

### Check 6: delta spec vs design doc no contradictions
**PASS** — No contradictions found between delta specs and design doc.

### Check 7: Design doc locatable
**PASS** — `docs/superpowers/specs/2026-09-09-git-platform-abstraction-design.md` exists and is relevant.

## Issues

### CRITICAL (Must Fix)

**C1. Stored tokens never injected into clone operations**
- File: `crates/core/src/sync.rs:36`
- Issue: `clone_shallow()` called with `token: None, platform: "github"` — hardcoded, never fetches token from `platform_token_repo`
- Impact: Private repos cannot be cloned. The entire token management feature is non-functional end-to-end.
- Spec violation: `platform-auth` spec "Token 注入 git clone" requirement
- Fix: Wire `platform_token_repo` into the sync/clone flow; fetch token by platform and pass to `clone_shallow()`

### IMPORTANT (Should Fix)

**C2. PlatformQuotaTracker read-then-write race condition**
- File: `crates/core/src/quota.rs:153-166`
- Issue: `get()` clones QuotaTracker under read lock, `update_from_headers()` modifies clone then re-inserts under write lock. Concurrent updates can lose data.
- Impact: Lost quota updates under concurrent API calls; scheduler may not gate when it should.
- Fix: Use `entry().or_default()` pattern or hold write lock for full read-modify-write cycle.

**I1. refresh_if_stale hardcodes GitHub rate_limit URL**
- File: `crates/core/src/quota.rs:173-174`
- Issue: `PlatformQuotaTracker::refresh_if_stale()` delegates to `QuotaTracker::refresh_if_stale()` which hits `api.github.com/rate_limit` for all platforms.
- Impact: GitLab quota refresh calls wrong API endpoint.
- Fix: Use platform-specific `fetch_rate_limit` via `PlatformRegistry`.

**I2. set_platform_enabled is a no-op stub**
- File: `crates/server/src/routes/platforms.rs:37-43`
- Issue: Returns `{"status": "ok"}` without persisting enabled state. `list_platforms` hardcodes `enabled: true`.
- Impact: Platform enable/disable toggle in UI has no effect. Spec requires disabled platforms to reject new repos.
- Fix: Persist enabled state in database or PlatformRegistry; enforce in detection/config validation.

**I3. Releases routes don't use PlatformRegistry for dispatch**
- File: `crates/server/src/routes/releases.rs:29`
- Issue: `list_releases` and `classify` use `state.platform_quota.get("github")` and deprecated `fetch_releases`. Don't look up repo's platform.
- Impact: Release listing/classification only works for GitHub repos.
- Fix: Look up repo's platform, use `state.platform_registry.get(&platform)` for dispatch.

**I5. GitLab download_asset doesn't inject authentication**
- File: `crates/core/src/platform/gitlab.rs:96-103`
- Issue: Calls `download_asset_internal` without token. `authenticate()` method exists but unused in download path.
- Impact: GitLab private repo release assets cannot be downloaded.
- Fix: Fetch platform token and inject via `authenticate()` in download path.

## Non-Issues (by design)

- **I4. GitLab fetch_rate_limit returns cached state**: By design per spec — "GitLab 无独立限流端点，fetch_rate_limit() 返回当前缓存状态". The gap in `refresh_if_stale` (I1) is the real issue, not the no-op return.

## Fresh Verification Evidence

| Command | Exit Code | Result |
|---------|-----------|--------|
| `cargo test --workspace` | 0 | 430+ passed, 0 failed, 3 ignored |
| `npm run build` | 0 | 48 modules, 1.05s |

## Final Assessment

**1 CRITICAL issue, 5 IMPORTANT issues found.** Fix before archiving.

Per comet-verify Step 1b: verify_failures=0 (< 3 limit), all issues are in-scope and fixable within this change. Auto-transition to build for fixes.
