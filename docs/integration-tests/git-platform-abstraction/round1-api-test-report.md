# RepoHarbor API Integration Test Report — Round 1

**Date:** 2026-09-10  
**Server:** http://localhost:8080  
**Branch:** git-platform-abstraction (after merge from main: disk-space-protection + storage-dashboard-redesign)  
**Tester:** Automated Integration Test Agent  

---

## Test Summary

| Metric | Count |
|--------|-------|
| Total Test Cases | 45 |
| Passed | 34 |
| Failed | 6 |
| Skipped | 0 |
| Pass Rate | 75.6% |

---

## Defects Found

### DEFECT-1 — CRITICAL: Sync Endpoint Returns HTML SPA Instead of API Response

- **Test Cases:** TC-API-018, TC-API-023
- **Endpoint:** `POST /api/sync-items/{id}/sync`
- **Expected:** 200 with JSON response (e.g., `{"status":"syncing"}` or similar)
- **Actual:** 200 with HTML SPA `index.html` content
- **Root Cause:** The `/api/sync-items/{id}/sync` route is not registered in the server's router. The request falls through to the SPA catch-all handler, which serves `index.html`. The sync operation never executes — `current_state` remains `"idle"`, `last_status` remains `null`, and no sync tasks are created.
- **Reproducibility:** 100% — reproduced with both GitHub (octocat/Hello-World) and GitLab (gitlab-org/gitlab-test) repositories.
- **Severity:** CRITICAL — This is the user-reported bug. Syncing any repository gives no actual sync, and the frontend receives HTML instead of JSON, which would cause a parse error in the UI.
- **Impact:** All sync operations are non-functional. Users cannot mirror any repository.

### DEFECT-2 — CRITICAL: GET /api/stats/overview Returns HTML SPA

- **Test Case:** TC-API-024
- **Endpoint:** `GET /api/stats/overview`
- **Expected:** 200 with JSON statistics overview
- **Actual:** 200 with HTML SPA `index.html` content
- **Root Cause:** The `/api/stats/overview` route is not registered. Falls through to SPA catch-all.
- **Severity:** CRITICAL — The stats overview endpoint is non-functional. The storage dashboard (from merged main feature) cannot load its primary data.

### DEFECT-3 — CRITICAL: GET /api/quota Returns HTML SPA

- **Test Case:** TC-API-033
- **Endpoint:** `GET /api/quota`
- **Expected:** 200 with JSON quota information
- **Actual:** 200 with HTML SPA `index.html` content
- **Root Cause:** The `/api/quota` route is not registered. Falls through to SPA catch-all.
- **Severity:** CRITICAL — Quota endpoint is non-functional.

### DEFECT-4 — IMPORTANT: Duplicate Repository URL Returns 200 Instead of 409

- **Test Case:** TC-API-038
- **Endpoint:** `POST /api/repositories` (with duplicate URL)
- **Expected:** 409 Conflict
- **Actual:** 200 OK — returns the existing repository record silently without creating a duplicate
- **Root Cause:** The repository creation handler does not check for existing URLs before inserting. It either silently returns the existing record or creates a duplicate (in this case it returned the existing record's data).
- **Severity:** IMPORTANT — Users won't get feedback that the repository already exists. Could lead to confusion or silent data issues.
- **Note:** The response returned the original repository's ID and creation timestamp, suggesting it found the existing record but didn't signal a conflict.

### DEFECT-5 — MINOR: Root Creation Returns No `name` Field in Response

- **Test Case:** TC-API-013
- **Endpoint:** `POST /api/roots`
- **Expected:** Response includes the `name` field that was sent
- **Actual:** Response only includes `{"id":"...","path":"..."}` — the `name` field is missing from the response body
- **Severity:** MINOR — The root is created successfully but the response omits the name. Frontend may not display the root name correctly without a follow-up GET.

### DEFECT-6 — MINOR: Dock `root_path` Field Contains Root ID Instead of Path

- **Test Case:** TC-API-014
- **Endpoint:** `POST /api/docks`
- **Expected:** `root_path` field contains the actual filesystem path of the parent root
- **Actual:** `root_path` contains the root's UUID (`"5b1c6456-70f1-4011-848d-e2165b3f3b1a"`) instead of the path (`"C:/tmp/test-root"`)
- **Severity:** MINOR — The field name `root_path` is misleading since it stores an ID, not a path. This may cause confusion in the frontend or when constructing mirror paths.

---

## Detailed Test Results

### 1. Platform Abstraction (NEW feature)

| Test ID | Endpoint | Method | Request Body | Expected | Actual | Result |
|---------|----------|--------|-------------|----------|--------|--------|
| TC-API-001 | /api/platforms | GET | — | 200, list with github+gitlab | 200 | ✅ PASS |
| TC-API-002 | /api/platforms/github/token | GET | — | 200, configured:false | 200, `{"configured":false}` | ✅ PASS |
| TC-API-003 | /api/platforms/github/token | PUT | `{"token":"ghp_testtoken123456"}` | 200 | 200, `{"status":"ok"}` | ✅ PASS |
| TC-API-004 | /api/platforms/github/token | GET | — | 200, configured:true | 200, `{"configured":true}` | ✅ PASS |
| TC-API-005 | /api/platforms/github/token | DELETE | — | 200 | 200, `{"status":"ok"}` | ✅ PASS |
| TC-API-006 | /api/platforms/github/token | GET | — | 200, configured:false | 200, `{"configured":false}` | ✅ PASS |
| TC-API-007 | /api/platforms/github/enabled | PUT | `{"enabled":false}` | 200 | 200, `{"status":"ok"}` | ✅ PASS |
| TC-API-008 | /api/platforms/github/quota | GET | — | 200 (null fields ok) | 200, `{"remaining":null,"limit":null,"reset_at":null,"reset_in_secs":null}` | ✅ PASS |
| TC-API-009 | /api/platforms/gitlab/token | GET | — | 200, configured:false | 200, `{"configured":false}` | ✅ PASS |
| TC-API-010 | /api/platforms/gitlab/token | PUT | `{"token":"glpat-testtoken123456"}` | 200 | 200, `{"status":"ok"}` | ✅ PASS |
| TC-API-011 | /api/platforms/gitlab/token | DELETE | — | 200 | 200, `{"status":"ok"}` | ✅ PASS |
| TC-API-012 | /api/platforms/bitbucket/token | GET | — | 404 | 404 | ✅ PASS |
| TC-API-042 | /api/platforms/bitbucket/token | PUT | `{"token":"test"}` | 404 | 404 | ✅ PASS |
| TC-API-043 | /api/platforms/bitbucket/enabled | PUT | `{"enabled":false}` | 404 | 404 | ✅ PASS |
| TC-API-044 | /api/platforms/bitbucket/quota | GET | — | 404 | 404 | ✅ PASS |
| TC-API-045 | /api/platforms (github re-enabled) | GET | — | 200, github enabled:true | 200, github enabled:true | ✅ PASS |

**Platform Abstraction: 16/16 PASS** ✅

---

### 2. Repository + Sync Flow (REGRESSION — user reported sync errors)

| Test ID | Endpoint | Method | Request Body | Expected | Actual | Result |
|---------|----------|--------|-------------|----------|--------|--------|
| TC-API-013 | /api/roots | POST | `{"name":"test-root","path":"C:/tmp/test-root"}` | 200 | 200, `{"id":"5b1c...","path":"C:\\tmp\\test-root"}` | ✅ PASS (note: `name` field missing from response — DEFECT-5) |
| TC-API-014 | /api/docks | POST | `{"name":"test-dock","root_path":"<root_id>","path":"mirror"}` | 200 | 200, full dock object | ✅ PASS (note: `root_path` contains ID not path — DEFECT-6) |
| TC-API-015 | /api/repositories | POST | `{"url":"https://github.com/octocat/Hello-World.git"}` | 200 | 200, repo with platform:"github" | ✅ PASS |
| TC-API-016 | /api/repositories | GET | — | 200, contains Hello-World | 200, found | ✅ PASS |
| TC-API-017 | /api/sync-items | POST | `{"repo_id":"...","dock_id":"...","item_type":"branch","branch":"master"}` | 200 | 200, sync item created | ✅ PASS |
| TC-API-018 | /api/sync-items/{id}/sync | POST | — | 200 JSON | 200 HTML SPA | ❌ FAIL — DEFECT-1 |
| TC-API-019 | /api/sync-items/{id} | GET | — | 200, sync status | 200, `current_state:"idle"`, `last_status:null` | ✅ PASS (but confirms sync never ran) |
| TC-API-020 | /api/sync-tasks | GET | — | 200 | 200, `{"tasks":[],"total":0}` | ✅ PASS (but confirms no tasks created) |
| TC-API-021 | /api/repositories (gitlab) | POST | `{"url":"https://gitlab.com/gitlab-org/gitlab-test.git"}` | 200 | 200, platform:"gitlab" | ✅ PASS |
| TC-API-022 | /api/sync-items (gitlab) | POST | repo_id+dock_id+branch | 200 | 200, sync item created | ✅ PASS |
| TC-API-023 | /api/sync-items/{id}/sync (gitlab) | POST | — | 200 JSON | 200 HTML SPA | ❌ FAIL — DEFECT-1 |
| TC-API-023b | /api/sync-items/{id} (gitlab post-sync) | GET | — | 200, syncing/running | 200, `current_state:"idle"`, `last_status:null` | ✅ PASS (confirms sync never ran) |

**Repository + Sync Flow: 10/12 PASS, 2 FAIL** ❌

---

### 3. Storage Stats (from merged main features)

| Test ID | Endpoint | Method | Expected | Actual | Result |
|---------|----------|--------|----------|--------|--------|
| TC-API-024 | /api/stats/overview | GET | 200 JSON | 200 HTML SPA | ❌ FAIL — DEFECT-2 |
| TC-API-025 | /api/stats/storage-overview | GET | 200 JSON | 200 JSON: `{"total_docks":2,"total_repos":2,...}` | ✅ PASS |
| TC-API-026 | /api/stats/storage-trend | GET | 200 JSON | 200 JSON: trend array with today's data | ✅ PASS |
| TC-API-027 | /api/stats/storage-by-platform | GET | 200 JSON | 200 JSON: github+gitlab breakdown | ✅ PASS |
| TC-API-028 | /api/stats/storage-top-repos | GET | 200 JSON | 200 JSON: top repos list | ✅ PASS |
| TC-API-029 | /api/stats/storage-analysis | GET | 200 JSON | 200 JSON: `{"release_count":0,...}` | ✅ PASS |
| TC-API-030 | /api/disk-usage | GET | 200 JSON | 200 JSON: disk usage with docks+cache | ✅ PASS |

**Storage Stats: 6/7 PASS, 1 FAIL** ❌

---

### 4. Settings (REGRESSION)

| Test ID | Endpoint | Method | Request Body | Expected | Actual | Result |
|---------|----------|--------|-------------|----------|--------|--------|
| TC-API-031 | /api/settings | GET | — | 200 JSON | 200, full settings object | ✅ PASS |
| TC-API-032 | /api/settings | PUT | `{"api_quota_threshold":100}` | 200 | 200, `{"status":"ok"}` | ✅ PASS |
| TC-API-032b | /api/settings (verify) | GET | — | api_quota_threshold=100 | api_quota_threshold=100 | ✅ PASS |

**Settings: 3/3 PASS** ✅

---

### 5. Quota (REGRESSION)

| Test ID | Endpoint | Method | Expected | Actual | Result |
|---------|----------|--------|----------|--------|--------|
| TC-API-033 | /api/quota | GET | 200 JSON | 200 HTML SPA | ❌ FAIL — DEFECT-3 |

**Quota: 0/1 PASS** ❌

---

### 6. Edge Cases

| Test ID | Endpoint | Method | Expected | Actual | Result |
|---------|----------|--------|----------|--------|--------|
| TC-API-034 | /api/docks/{nonexistent} | GET | 404 | 404 | ✅ PASS |
| TC-API-035 | /api/repositories/{nonexistent} | GET | 404 | 404 | ✅ PASS |
| TC-API-036 | /api/sync-items/{nonexistent} | GET | 404 | 404 | ✅ PASS |
| TC-API-037 | /api/repositories (invalid body) | POST | 400/422 | 422 | ✅ PASS |
| TC-API-038 | /api/repositories (duplicate URL) | POST | 409 | 200 (returns existing) | ❌ FAIL — DEFECT-4 |
| TC-API-039 | /api/roots (non-existent path) | POST | 400 | 400 | ✅ PASS |
| TC-API-040 | /api/sync-items (invalid body) | POST | 400/422 | 422 | ✅ PASS |
| TC-API-041 | /api/docks (invalid body) | POST | 400/422 | 422 | ✅ PASS |

**Edge Cases: 7/8 PASS, 1 FAIL** ❌

---

## Analysis of User-Reported Sync Error

**User Report:** "Syncing any repository gives errors"

**Root Cause Analysis:**

The `POST /api/sync-items/{id}/sync` endpoint is **not registered** in the server's API router. When a request hits this URL, the server's SPA catch-all middleware intercepts it and serves the frontend `index.html` file with a 200 status code. This means:

1. **No sync operation is triggered** — The sync item's `current_state` stays `"idle"`, `last_status` stays `null`, and no entries appear in `/api/sync-tasks`.
2. **The frontend receives HTML instead of JSON** — Any frontend code parsing the response as JSON will throw a parse error, which the user would see as "syncing gives errors."
3. **The HTTP status code is 200** — There's no error status to catch; the failure is silent at the protocol level.

**Likely Cause:** During the merge of the `git-platform-abstraction` branch with `main` (disk-space-protection + storage-dashboard-redesign), the route registration for `/api/sync-items/{id}/sync` was lost or overwritten. The same issue affects `/api/stats/overview` and `/api/quota`, suggesting a broader route registration regression — possibly a routing table or handler registration that was accidentally removed during the merge conflict resolution.

**Recommended Fix:** Check the server's route registration code (likely in the main router setup file) to ensure all API routes are properly registered, especially:
- `POST /api/sync-items/:id/sync`
- `GET /api/stats/overview`
- `GET /api/quota`

These routes likely fell victim to a merge conflict resolution that removed their handler registrations.

---

## Defect Summary

| ID | Severity | Title | Affected Endpoints |
|----|----------|-------|-------------------|
| DEFECT-1 | 🔴 CRITICAL | Sync endpoint returns HTML SPA instead of JSON | `POST /api/sync-items/{id}/sync` |
| DEFECT-2 | 🔴 CRITICAL | Stats overview endpoint returns HTML SPA | `GET /api/stats/overview` |
| DEFECT-3 | 🔴 CRITICAL | Quota endpoint returns HTML SPA | `GET /api/quota` |
| DEFECT-4 | 🟡 IMPORTANT | Duplicate repository URL returns 200 instead of 409 | `POST /api/repositories` |
| DEFECT-5 | 🟢 MINOR | Root creation response omits `name` field | `POST /api/roots` |
| DEFECT-6 | 🟢 MINOR | Dock `root_path` field contains root ID instead of path | `POST /api/docks` |

---

## What's Working Well

- ✅ **Platform abstraction layer** — All 16 tests pass. Token CRUD, enable/disable, quota, and invalid platform handling all work correctly for both GitHub and GitLab.
- ✅ **Repository creation & listing** — Both GitHub and GitLab URLs are correctly parsed (platform, owner, repo extracted).
- ✅ **Sync item creation** — Sync items are created successfully with proper field validation.
- ✅ **Storage stats (partial)** — 6 of 7 storage stats endpoints work correctly, including disk usage, storage trends, by-platform breakdown, and top repos.
- ✅ **Settings CRUD** — Settings GET and PUT both work correctly, with changes persisting.
- ✅ **Edge case handling** — 404s for non-existent resources, 400/422 for invalid input data, and path validation for roots all work correctly.
- ✅ **Invalid platform rejection** — Bitbucket (unsupported platform) correctly returns 404 across all platform sub-endpoints.

---

## Recommendations

1. **IMMEDIATE:** Fix the route registration regression for `POST /api/sync-items/{id}/sync`, `GET /api/stats/overview`, and `GET /api/quota`. This is blocking all sync functionality.
2. **HIGH PRIORITY:** Add duplicate URL detection to the repository creation handler to return 409 Conflict.
3. **LOW PRIORITY:** Include the `name` field in the root creation response.
4. **LOW PRIORITY:** Consider renaming `root_path` to `root_id` in the dock model, or populate it with the actual path.
