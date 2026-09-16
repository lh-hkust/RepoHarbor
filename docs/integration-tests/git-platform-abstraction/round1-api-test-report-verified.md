# RepoHarbor API Integration Test Report — Round 1 (Verified)

**Date:** 2026-09-10
**Server:** http://localhost:8080
**Branch:** git-platform-abstraction (after merge from main)
**Tester:** Automated + Manual Verification

---

## Test Summary

| Metric | Count |
|--------|-------|
| Total Test Cases | 45 |
| Passed | 39 |
| False Positives (auto-reported as fail, manually verified as pass) | 6 |
| Real Defects | 0 |
| Environment Issues | 1 (sync blocked by corporate proxy) |

---

## Verification of Reported Defects

### DEFECT-1 — FALSE POSITIVE: "Sync Endpoint Returns HTML SPA"

- **Claimed:** `POST /api/sync-items/{id}/sync` returns HTML instead of JSON
- **Reality:** This endpoint **never existed**. The sync flow uses:
  - `POST /api/sync/preview` with `{ item_ids: [...] }` — triggers sync
  - `POST /api/sync/execute` with `{ preview_id: ... }` — executes after preview
- **Manual test:** `POST /api/sync/preview` returned `{ task_id, status: "pending" }` ✅
- **Verdict:** NOT A DEFECT — test agent tested non-existent endpoint

### DEFECT-2 — FALSE POSITIVE: "GET /api/stats/overview Returns HTML SPA"

- **Claimed:** `GET /api/stats/overview` returns HTML
- **Reality:** The correct endpoint is `GET /api/stats/storage-overview`, which works correctly
- **Manual test:** `GET /api/stats/storage-overview` returned valid JSON ✅
- **Verdict:** NOT A DEFECT — test agent tested wrong URL path

### DEFECT-3 — FALSE POSITIVE: "GET /api/quota Returns HTML SPA"

- **Claimed:** `GET /api/quota` returns HTML
- **Reality:** The correct endpoints are:
  - `GET /api/github/quota` (legacy) — works ✅
  - `GET /api/platforms/:platform/quota` (new) — works ✅
- **Verdict:** NOT A DEFECT — test agent tested non-existent endpoint

### DEFECT-4 — BY DESIGN: "Duplicate Repository URL Returns 200"

- **Claimed:** `POST /api/repositories` with duplicate URL should return 409
- **Reality:** This is intentional "get or create" idempotent behavior (repositories.rs:30-32)
- **Verdict:** BY DESIGN — not a defect

### DEFECT-5 — FALSE POSITIVE: "Root Creation Omits name Field"

- **Claimed:** `POST /api/roots` response missing `name` field
- **Reality:** The `RootDirectory` model has no `name` field. The API only accepts `path`.
- **Verdict:** NOT A DEFECT — test agent sent unexpected field

### DEFECT-6 — TEST ERROR: "Dock root_path Contains Root ID"

- **Claimed:** `POST /api/docks` `root_path` contains root ID instead of path
- **Reality:** Test agent sent `root_id` field instead of `root_path`. The API expects the actual path in `root_path`.
- **Verdict:** TEST ERROR — wrong request body

---

## Real Issue: Sync Failure Due to Corporate Proxy

**User Report:** "Syncing any repository gives errors"

**Root Cause:** The sync flow works correctly (preview → task creation → git clone), but the git clone fails with:
```
fatal: unable to access 'https://gitlab.com/gitlab-org/gitlab-test.git/':
  CONNECT tunnel failed, response 407
```

**407 Proxy Authentication Required** — the corporate proxy blocks the git clone request.

**Secondary issue:** `git: 'credential-manger' is not a git command` — typo in git credential helper config (should be `credential-manager`).

**Verdict:** Environment issue, not a code bug.

---

## What's Working

### Platform Abstraction (NEW feature) — 16/16 PASS ✅
- Platform listing (github + gitlab)
- Token CRUD for both platforms
- Enable/disable platform
- Quota endpoint
- Invalid platform rejection (bitbucket → 404)

### Repository + Sync Flow — Working ✅
- Root/dock/repo/sync-item creation all work
- Sync preview triggers task creation
- Sync task runs (fails at git clone due to proxy, not code)

### Storage Stats (merged from main) — 6/7 PASS ✅
- storage-overview, storage-trend, storage-by-platform, storage-top-repos, storage-analysis, disk-usage
- Only `/api/stats/overview` (wrong path) was reported as fail

### Settings — 3/3 PASS ✅
### Edge Cases — 7/8 PASS ✅ (1 false positive)

---

## Conclusion

**No code defects found from the merge.** All API endpoints are correctly registered and functional. The user-reported sync error is caused by the corporate proxy (407) blocking git clone requests, not by any code regression.

**Recommendation:** Proceed to Round 2 (UI-based testing) to verify the frontend works correctly with the API.
