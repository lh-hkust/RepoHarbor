# Verification Report: git-platform-abstraction (Round 2)

## Summary

| Dimension    | Status |
|--------------|--------|
| Completeness | 45/45 tasks complete, 7/7 capabilities implemented |
| Correctness  | 3/7 capabilities fully pass; 4/7 have gaps |
| Coherence    | Design decisions followed; 3 integration gaps in core sync path |

**Verification Mode:** full
**Verify Failures:** 1 (second attempt, 2 remaining)
**Build Evidence:** `cargo test --workspace` exit=0 (430 passed, 0 failed, 3 ignored)
**Frontend Build:** `npm run build` exit=0 (48 modules, 1.05s)
**Code Review:** Integration review completed — 3 CRITICAL, 4 IMPORTANT issues

## Round 1 Fix Summary

All 6 round-1 issues were fixed with commits:
- C1 (token injection into clone): Fixed — `sync.rs` `prepare_source` now accepts token+platform params, `task_manager.rs` fetches token from `platform_token_repo`
- C2 (race condition): Fixed — `quota.rs` uses `entry().or_insert_with()` under write lock
- I1 (refresh_if_stale GitHub URL): Fixed — accepts `&PlatformRegistry`, dispatches to `platform_impl.fetch_rate_limit()`
- I2 (set_platform_enabled stub): Fixed — persists to settings table via `platform_{name}_enabled` key
- I3 (releases routes hardcoded github): Fixed — `list_releases` and `classify` use `PlatformRegistry::get()` dispatch
- I5 (GitLab download_asset auth): Fixed — trait `download_asset` accepts `token: Option<&str>`, builds auth headers

## Round 2 Integration Code Review Results

The integration code review (covering the entire change diff) found that the round-1 fixes addressed the **server-side route** paths but missed the same problems in the **core sync path** (`sync_releases`/`plan_release_sync` in `releases.rs`). Additionally, token injection was wired for git clone but never for API calls (`fetch_releases`).

## 7-Check Results (openspec-verify-change)

### Check 1: tasks.md all tasks complete [x]
**PASS** — All 45 tasks across 11 task groups are marked `[x]`.

### Check 2: Implementation matches design.md high-level decisions
**PARTIAL PASS** — 6/8 decisions fully followed:
- Decision 1 (trait location): PASS — `crates/core/src/platform/mod.rs`
- Decision 2 (unified data model): PASS — `Release`, `ReleaseAsset`
- Decision 3 (PlatformQuotaTracker): PASS — Race condition fixed in round 1
- Decision 4 (token plaintext storage): PASS — `platform_tokens` table
- Decision 5 (URL detection strategy): PARTIAL — `detect_platform()` exists but called with `&[]` for `gitlab_instances` in `config.rs` and `git_repo.rs` (I2)
- Decision 6 (GitLab project ID): PASS — URL-encoded `owner%2Frepo`
- Decision 7 (path conflict detection): PASS — `detect_path_conflicts()`
- Decision 8 (API routes): PARTIAL — Platform validation missing (I4)

### Check 3: Implementation matches Design Doc (technical design)
**PARTIAL PASS** — Core sync path gaps:
- GitPlatform trait (§1): PARTIAL — `fetch_releases` has no token parameter (C2)
- PlatformRegistry (§1.3): PARTIAL — Self-hosted GitLab instances not registered (I1)
- GitHub implementation (§3): PASS
- GitLab implementation (§4): PARTIAL — `fetch_rate_limit` is no-op (I3)
- Platform detection (§5): PARTIAL — `detect_platform` called with empty instances (I2)
- Path conflict detection (§6): PASS
- Core sync path (releases.rs sync_releases/plan_release_sync): FAIL — hardcodes GitHubPlatform (C1)

### Check 4: Capability spec scenarios all pass
**PARTIAL PASS** — 3/7 capabilities fully pass:

| Capability | Status | Gap |
|------------|--------|-----|
| git-platform-trait | PARTIAL | `fetch_releases` has no token param (C2); `sync_releases` hardcodes GitHubPlatform (C1) |
| platform-auth | PARTIAL | Token injection works for clone but not for API calls (C2, C3) |
| platform-detection | PARTIAL | `detect_platform` called with empty `gitlab_instances` (I2); self-hosted not registered (I1) |
| path-conflict-detection | PASS | — |
| rate-limit-status-query | PARTIAL | GitLab `fetch_rate_limit` is no-op (I3) |
| api-quota-aware-scheduling | PASS | — |
| config-management | PASS | — |

### Check 5: proposal.md goals satisfied
**PARTIAL PASS** — Core gaps:
- GitPlatform trait: PARTIAL — `fetch_releases` missing token param (C2)
- GitHub refactor: PASS
- GitLab implementation: PARTIAL — Self-hosted not registered (I1)
- Token storage: PASS
- Token injection into git clone: PASS (fixed in round 1)
- Token injection into API calls: **FAIL** — `fetch_releases` never calls `authenticate()` (C2)
- URL auto-detection: PARTIAL — `detect_platform` called with empty instances (I2)
- Multi-platform quota: PARTIAL — GitLab quota refresh is no-op (I3)
- Path conflict detection: PASS
- Platform enable/disable: PASS (fixed in round 1)

### Check 6: delta spec vs design doc no contradictions
**PASS** — No contradictions found between delta specs and design doc.

### Check 7: Design doc locatable
**PASS** — `docs/superpowers/specs/2026-09-09-git-platform-abstraction-design.md` exists and is relevant.

## Issues

### CRITICAL (Must Fix)

**C1. sync_releases and plan_release_sync hardcode GitHubPlatform**
- File: `crates/core/src/releases.rs:342` and `releases.rs:543`
- Issue: Both functions create `let platform = crate::platform::github::GitHubPlatform;` directly, bypassing `PlatformRegistry`. GitLab release sync will always hit GitHub's API endpoint and return 404.
- Impact: GitLab release sync is completely broken. The I3 fix from round 1 only fixed the server-side `list_releases` route, not the core sync path.
- Fix: Accept `&PlatformRegistry` (or `&dyn GitPlatform`) as parameter; caller in `task_manager.rs` has access to the registry.

**C2. fetch_releases trait method has no token parameter**
- File: `crates/core/src/platform/mod.rs:27-33`
- Issue: `fetch_releases` signature is `(&self, owner, repo, proxy, quota_tracker)` — no `token` parameter. The `authenticate()` method exists but is never called from `fetch_releases`. Tokens are stored in DB and fetched for clone, but never used for API calls.
- Impact: GitHub stays at 60 req/h (unauthenticated) instead of 5000 req/h. Private repos' releases cannot be fetched. GitLab private projects return 404.
- Fix: Add `token: Option<&str>` to `fetch_releases` signature; call `self.authenticate(builder, token)` when token is provided.

**C3. download_asset_internal in sync_releases passes None for auth headers**
- File: `crates/core/src/releases.rs:376-381` and `releases.rs:442-447`
- Issue: `sync_releases` calls `download_asset_internal(&asset.download_url, &temp_path, proxy, None)` with `None` for `auth_headers`. The trait's `download_asset` method correctly builds auth headers, but `sync_releases` bypasses the trait.
- Impact: Private repository asset downloads will fail with 403/404.
- Fix: Pass token or auth headers to `download_asset_internal`, or call `platform.download_asset()` via the trait.

### IMPORTANT (Should Fix)

**I1. Self-hosted GitLab instances not registered in PlatformRegistry**
- File: `crates/server/src/state.rs:308-310`
- Issue: `registry.register(Box::new(GitLabPlatform::new()));` only registers `gitlab.com`. The `with_base_url` constructor exists but is never called.
- Impact: Self-hosted GitLab URLs detected as `"gitlab"` but API calls go to `gitlab.com` instead of the self-hosted instance.
- Fix: Load configured GitLab instances from settings and register each with correct `base_url`.

**I2. detect_platform called with empty gitlab_instances in two critical paths**
- File: `crates/core/src/config.rs:278` and `crates/core/src/db/repository/git_repo.rs:64`
- Issue: Both call `detect_platform(url, &[])` — self-hosted GitLab URLs will fail detection.
- Impact: Config validation rejects self-hosted GitLab URLs; repo creation marks self-hosted GitLab as `"unknown"`.
- Fix: Load configured GitLab instances from settings and pass to `detect_platform`.

**I3. GitLab fetch_rate_limit is a no-op**
- File: `crates/core/src/platform/gitlab.rs:60-66`
- Issue: Returns `quota_tracker.status()` without making any API call. Unlike GitHub's implementation which makes a HEAD request, GitLab's never refreshes.
- Impact: GitLab quota tracking is effectively broken — quota is never refreshed.
- Fix: Make a HEAD request to `{base_url}/api/v4/projects` and parse `Ratelimit-*` headers.

**I4. No platform name validation in API routes**
- File: `crates/server/src/routes/platforms.rs:45-57, 83-94, 96-106`
- Issue: `platform` path parameter used directly without validation against `PlatformRegistry`. Arbitrary settings keys can be created.
- Impact: Minor security concern — tokens can be stored for non-existent platforms.
- Fix: Validate `platform` against `state.platform_registry.get(&platform)` and return 404 if not found.

## Fresh Verification Evidence

| Command | Exit Code | Result |
|---------|-----------|--------|
| `cargo test --workspace` | 0 | 430 passed, 0 failed, 3 ignored |
| `npm run build` | 0 | 48 modules, 1.05s |

## Final Assessment

**3 CRITICAL issues, 4 IMPORTANT issues found.** Fix before archiving.

The round-1 fixes successfully addressed the server-side route paths (list_releases, classify, set_platform_enabled, refresh_if_stale) and the clone token injection. However, the integration code review revealed that the **core sync path** (`sync_releases`/`plan_release_sync` in `releases.rs`) was missed — it still hardcodes `GitHubPlatform` and passes `None` for auth headers. Additionally, the `fetch_releases` trait method itself lacks a token parameter, meaning stored tokens are never used for API calls.

Per comet-verify Step 1b: verify_failures=1 (< 3 limit), all issues are CRITICAL/IMPORTANT and in-scope. Auto-transition to build for fixes.
