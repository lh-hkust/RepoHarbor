# Audit Remediation Roadmap

> Synthesis of 220 findings from two independent audit rounds (Product Experience + Design Consistency), 7 deep-dive subagent analyses, and user-confirmed decisions.

---

## 1. C5 Information Architecture Priority Assessment

### Question
Should C5 (Information Architecture) be executed first, before all other remediation?

### Professional Assessment: **Split, not wholesale first.**

C5 contains two tiers with vastly different complexity and dependency profiles:

| Tier | Items | Complexity | Dependencies | Recommendation |
|------|-------|------------|--------------|----------------|
| **Tier 1: Trivial IA** | Route swap (DashboardView ↔ StorageStatsView), URL parameter routing, nav label fixes, breadcrumb consistency | 2-30 lines each | None | **Sprint 1 scattered fixes** — do first as enablers |
| **Tier 2: Complex IA** | DockCenterView refactor, SyncItemListView extraction, Settings 4-tab restructure, repo detail tabbed drawer | 200-500 lines each | Visual Comet shared components, EFF deep links | **Comet A in Sprint 2** — parallel with Visual Comet B |

### Rationale

**Why Tier 1 goes first:**
- Route swap is 2 lines in `App.tsx`, immediate UX win, zero risk
- URL parameter routing (EFF-003/006) is infrastructure that other EFF fixes depend on
- Nav label fixes are cosmetic but trivially safe
- These are <30 min each, can be parallelized and cross-verified

**Why Tier 2 is NOT first:**
- DockCenterView refactor depends on shared components from Visual Comet (StatusDot, PageHeader)
- Settings restructure is 39 items × 4 tabs — large enough to be a Comet change
- Repo detail tabbed drawer needs Visual Comet's FormField component
- Doing complex IA first would block ~20 scattered quick wins that don't depend on IA

**Why Tier 2 is parallel with Visual Comet, not sequential:**
- Visual Comet (B) produces shared components; Comet A (IA) consumes them
- But Visual Comet's WP-1 (icon unification) and WP-2 (theme tokens) don't depend on IA
- So: Visual Comet starts with foundations (shared components, theme), Comet A starts with route structure, they converge when Comet A consumes Visual Comet's shared components

### Conclusion
C5 is "partially first" — Tier 1 scattered fixes are Sprint 1 enablers, Tier 2 complex IA is Comet A in Sprint 2 parallel with Visual Comet B.

---

## 2. Adjusted Delivery Roadmap Overview

```
Sprint 1: Scattered Fixes (parallel, cross-verified)
├── IA Tier 1: Route swap, URL params, nav labels, breadcrumbs
├── EFF Quick Wins: Sync All rename, frequency validation, React.memo
├── ERR Quick Fixes: Error category mapping, toast queue system
├── FBR Quick Fixes: Non-empty dir confirmation, root_path relaxation (per-item deletion)
├── VIS Quick Fixes: Icon alignment, spacing consistency, theme token gaps
└── ONB Quick Fixes: Wizard step validation, empty state copy
           ↓
Sprint 2: Comet Changes (parallel domain changes)
├── Comet A: Information Architecture & Navigation
├── Comet B: Visual Design Overhaul (10 work packages)
├── Comet C: Error Handling Depth (API category, SSE, auth guidance)
├── Comet D: root_path Relaxation & Dock Safety (full implementation)
├── Comet E: Setup Wizard Full Remediation
└── Comet F: Notification Center MVP
           ↓
Sprint 3: Advanced Features
├── EFF Deferred (11 items: batch multi-select, auto-refresh, etc.)
├── Notification Center full implementation
├── Repo detail backend endpoints (license, description, default_branch)
└── Settings Advanced tab polish
```

---

## 3. Sprint 1: Scattered Fixes

### Principles
- Each fix <30 min, <50 lines
- Parallel execution across developers
- Cross-verification: developer A verifies developer B's fix
- No new components, no new routes, no structural changes

### Fix List

#### 3.1 IA Tier 1 (4 fixes)

| ID | Fix | File(s) | Lines | Source |
|----|-----|---------|-------|--------|
| S1-IA-1 | Swap Dashboard/StorageStats routes | `frontend/src/App.tsx` | 2 | analysis-dashboard-strategy.md |
| S1-IA-2 | Add "Storage Stats" nav item pointing to `/storage-stats` | `frontend/src/App.tsx`, `Sidebar.tsx` | 5 | OVR-003, INT-009 |
| S1-IA-3 | Rename "Program" tab to "Sync & Platforms" in Settings | `frontend/src/pages/settings/` | 1 | analysis-settings-redesign.md |
| S1-IA-4 | Add breadcrumb consistency: dock name → "Storage Root" tooltip | `frontend/src/components/` | 3 | AMB-002, user decision |

#### 3.2 EFF Quick Wins (5 fixes)

| ID | Fix | File(s) | Lines | Source |
|----|-----|---------|-------|--------|
| S1-EFF-1 | Rename "Sync All" to "Sync All Docks" (or "Sync Everything") | `frontend/src/` | 1 | EFF-017, analysis-eff-requirement-value.md |
| S1-EFF-2 | Add sync frequency validation: reject <60s with explanatory toast | `frontend/src/pages/settings/` | 10 | EFF-020 |
| S1-EFF-3 | Wrap SyncItemTable rows in `React.memo` | `frontend/src/components/SyncItemTable.tsx` | 5 | EFF-015 |
| S1-EFF-4 | Add `useCallback` to event handlers in SyncItemTable parent | `frontend/src/pages/` | 8 | EFF-015 |
| S1-EFF-5 | Add copy-to-clipboard for clone URL (use `navigator.clipboard`) | `frontend/src/components/` | 3 | EFF-009 |

#### 3.3 ERR Quick Fixes (4 fixes)

| ID | Fix | File(s) | Lines | Source |
|----|-----|---------|-------|--------|
| S1-ERR-1 | Add `enqueueSnackbar` queue (replace single-snackbar pattern) | `frontend/src/` (SnackbarProvider) | 5 | analysis-notification-center.md |
| S1-ERR-2 | Map API error codes to human-readable categories | `frontend/src/utils/errorMapping.ts` (new) | 30 | ERR-001 |
| S1-ERR-3 | Add `severity` prop to toasts: success/info/warning/error | `frontend/src/` | 10 | ERR-002 |
| S1-ERR-4 | Increase error toast duration to 6s (from 3s) | `frontend/src/` | 1 | ERR-002 |

#### 3.4 FBR / Dock Safety Quick Fixes (3 fixes)

| ID | Fix | File(s) | Lines | Source |
|----|-----|---------|-------|--------|
| S1-FBR-1 | Add non-empty directory confirmation dialog on dock creation | `frontend/src/pages/docks/` | 15 | FBR-002, user decision |
| S1-FBR-2 | Remove `root_path` uniqueness check in `update_dock` | `src/db/dock_repo.rs` | -10 | analysis-root-path-relaxation.md |
| S1-FBR-3 | Change `delete_dock` from `remove_dir_all` to per-item deletion | `src/sync/` or `src/db/` | 25 | analysis-root-path-relaxation.md, user decision |

#### 3.5 VIS Quick Fixes (4 fixes)

| ID | Fix | File(s) | Lines | Source |
|----|-----|---------|-------|--------|
| S1-VIS-1 | Add `@keyframes pulse` to theme (for status dot animation) | `frontend/src/theme.ts` | 8 | analysis-visual-consolidation.md |
| S1-VIS-2 | Fix chart tooltip colors to use theme tokens | `frontend/src/components/charts/` | 5 | VIS-005 |
| S1-VIS-3 | Apply `fontMono` token to all code/path displays | `frontend/src/` (grep for hardcoded monospace) | 5 | analysis-visual-consolidation.md |
| S1-VIS-4 | Add subtle background colors for warning/danger states | `frontend/src/theme.ts` | 4 | analysis-visual-consolidation.md |

#### 3.6 ONB Quick Fixes (2 fixes)

| ID | Fix | File(s) | Lines | Source |
|----|-----|---------|-------|--------|
| S1-ONB-1 | Add per-step validation in setup wizard (block Next until valid) | `frontend/src/pages/setup/` | 10 | ONB-003 |
| S1-ONB-2 | Improve empty state copy: "No docks yet. Create your first dock to start syncing repositories." | `frontend/src/components/EmptyState.tsx` | 2 | ONB-005 |

### Sprint 1 Summary
- **22 fixes** across 6 categories
- **Total estimated effort:** ~150 lines changed
- **Cross-verification:** Each fix verified by a different developer
- **No dependencies between fixes** (all independent)

---

## 4. Sprint 2: Comet Changes

### Comet A: Information Architecture & Navigation

**Scope:** Complex IA changes that require coordinated structural work.

| Work Item | Description | Key Files | Est. Lines |
|-----------|-------------|-----------|------------|
| A-1: DockCenterView refactor | Extract dock-centric view with URL params `/docks/:dockId` | `App.tsx`, new `DockCenterView.tsx` | 200 |
| A-2: SyncItemListView extraction | Dedicated sync items page with filter/sort/persist | New `SyncItemListView.tsx` | 150 |
| A-3: Settings 4-tab restructure | General / Sync & Platforms / Docks / Advanced | `settings/index.tsx` + 4 tab files | 300 |
| A-4: Repo detail tabbed drawer | Overview / Sync Items / Tasks / Storage tabs | `RepoDetailDrawer.tsx` | 250 |
| A-5: URL routing infrastructure | Deep links, filter persistence, breadcrumb component | `App.tsx`, `useUrlState.ts` | 100 |

**Dependencies:** Consumes shared components from Comet B (StatusDot, PageHeader, FormField, EmptyState).

**Verification:** Route swap (S1-IA-1) must be done first. URL param infrastructure (A-5) blocks EFF-003/006 in Sprint 3.

---

### Comet B: Visual Design Overhaul

**Scope:** 10 work packages from `analysis-visual-consolidation.md`.

| WP | Description | Est. Lines |
|----|-------------|------------|
| WP-1 | Icon unification (Lucide standardization) | 80 |
| WP-2 | Theme token compliance (5 gaps) | 30 |
| WP-3 | Shared component extraction (StatusDot, EmptyState, PageHeader, FormField) | 200 |
| WP-4 | Layout spacing consistency | 60 |
| WP-5 | Button pattern standardization | 40 |
| WP-6 | Drawer modernization (MUI Drawer replace custom div) | 100 |
| WP-7 | Status & loading state patterns | 80 |
| WP-8 | Data presentation (table, card, badge consistency) | 120 |
| WP-9 | Setup wizard visual polish | 40 |
| WP-10 | Clickable affordance (hover, cursor, underline) | 30 |

**Dependencies:** WP-3 (shared components) must complete before Comet A can consume them. WP-6 (drawer modernization) blocks Comet A-4 (repo detail drawer).

**Implementation order:** WP-3 → WP-2 → WP-1 → WP-4 → WP-5 → WP-6 → WP-7 → WP-8 → WP-9 → WP-10

---

### Comet C: Error Handling Depth

**Scope:** Deep error handling improvements that require backend + frontend coordination.

| Work Item | Description | Est. Lines |
|-----------|-------------|------------|
| C-1: API error categorization | Backend returns `error_category` field (auth/network/quota/not_found/server) | 50 |
| C-2: SSE error stream | Real-time error push via Server-Sent Events | 80 |
| C-3: Auth failure guidance | When 401/403: show "Check credentials in Settings → Sync & Platforms" | 30 |
| C-4: Rate limit handling | 429 response → toast "Rate limited by {platform}. Next window: {time}." | 40 |
| C-5: Disk space monitoring | Pre-sync disk space check + low-space warning | 60 |
| C-6: Batch sync summary | After batch sync: summary card with success/fail/partial counts | 80 |
| C-7: Anomaly detail view | Click anomaly → detail modal with full context | 100 |
| C-8: Git timeout handling | Configurable timeout + user-friendly timeout error | 40 |

**Dependencies:** S1-ERR-1 (toast queue) and S1-ERR-2 (error mapping) must be done first.

---

### Comet D: root_path Relaxation & Dock Safety

**Scope:** Full implementation of root_path constraint relaxation with safety measures.

| Work Item | Description | Est. Lines |
|-----------|-------------|------------|
| D-1: Remove uniqueness check | Already done in S1-FBR-2 (scattered fix) | — |
| D-2: Per-item deletion | Already done in S1-FBR-3 (scattered fix) | — |
| D-3: Dock size migration | Migrate create/update to use `get_dock_sizes()` SQL instead of folder scan | 30 |
| D-4: Cross-dock path warning | When dock B's root is inside dock A's root, show warning banner | 40 |
| D-5: Path overlap detection API | `GET /api/docks/:id/overlaps` returns overlapping docks | 50 |
| D-6: Deletion safety UI | Confirmation dialog showing: files to delete, shared paths, overlap warning | 80 |

**Dependencies:** S1-FBR-2 and S1-FBR-3 must be done first. D-4/D-5/D-6 can be parallel.

---

### Comet E: Setup Wizard Full Remediation

**Scope:** Complete overhaul of first-run experience.

| Work Item | Description | Est. Lines |
|-----------|-------------|------------|
| E-1: Step validation | Already done in S1-ONB-1 (scattered fix) | — |
| E-2: Progress indicator | Visual step progress with completion checkmarks | 40 |
| E-3: Platform credential inline validation | Validate token before allowing Next | 50 |
| E-4: Skip-and-configure-later | Allow skipping steps with "configure later" banner | 30 |
| E-5: Help text expansion | Contextual help for each field | 20 |
| E-6: Error recovery | On failure: retry button + diagnostic info | 40 |

**Dependencies:** S1-ONB-1 and S1-ONB-2 must be done first. Consumes FormField from Comet B WP-3.

---

### Comet F: Notification Center MVP

**Scope:** Bell icon + drawer + 10 persistent notification types.

| Work Item | Description | Est. Lines |
|-----------|-------------|------------|
| F-1: Bell icon + badge | Header bell with unread count badge | 30 |
| F-2: Notification drawer | Slide-out drawer with notification list | 100 |
| F-3: Notification store | Zustand store with read/unread state + persistence | 60 |
| F-4: 10 notification types | Sync failed, mass deletion, license change, checksum mismatch, auth failure, disk low, rate limited, sync exception, scheduled sync completed, dock size anomaly | 150 |
| F-5: Backend event emission | SSE endpoint for real-time notification push | 80 |
| F-6: Action buttons in notifications | Retry sync, View dock, Dismiss | 40 |

**Dependencies:** S1-ERR-1 (toast queue) must be done first. F-5 (SSE) shares infrastructure with Comet C-2.

---

## 5. Sprint 3: Advanced Features

### EFF Deferred Items (11 items)

| ID | Item | Dependency | Est. Effort |
|----|------|------------|-------------|
| EFF-001 | Dashboard activity feed | Comet A route structure | Medium |
| EFF-002 | Sidebar responsive collapse | Comet B layout spacing | Small |
| EFF-007 | Keyboard shortcuts | Comet A route structure | Medium |
| EFF-010 | Drag-and-drop dock assignment | Comet A DockCenterView | Medium |
| EFF-011 | Advanced filter combinations | Comet A SyncItemListView | Medium |
| EFF-012 | Export sync task history | None | Small |
| EFF-014 | Per-repo sync schedule | Comet A repo detail | Medium |
| EFF-016 | Dock grouping/folders | Comet A DockCenterView | Large |
| EFF-018 | Bulk pause/resume | Comet A SyncItemListView | Small |
| EFF-019 | Sync task priority queue | Backend only | Large |

### Other Advanced

| Item | Description | Dependency |
|------|-------------|------------|
| Repo detail backend | `GET /api/repositories/:id` with license, description, default_branch | Comet A-4 |
| Notification center v2 | Read/unread filters, notification settings, email digest | Comet F |
| Settings Advanced polish | Theme editor, data lifecycle, performance tuning | Comet A-3 |

---

## 6. Dependency Graph

```
Sprint 1 (Scattered Fixes)
─────────────────────────────
S1-IA-1 (route swap) ──────────────────┐
S1-ERR-1 (toast queue) ───────────┐    │
S1-ERR-2 (error mapping) ──────┐  │    │
S1-FBR-2 (uniqueness remove) ─┐ │  │    │
S1-FBR-3 (per-item delete) ──┐ │ │  │    │
S1-VIS-1 (pulse keyframes) ──┼─┼─┼──┼────┤
S1-ONB-1 (wizard validation) ─┼─┼─┼──┼────┤
                              │ │ │  │    │
Sprint 2 (Comet Changes)      ▼ ▼ ▼  ▼    ▼
─────────────────────────────
Comet B WP-3 (shared components) ──► Comet A (all items)
Comet B WP-6 (drawer modernization) ──► Comet A-4 (repo detail drawer)
S1-ERR-1/2 ──► Comet C (all items)
S1-FBR-2/3 ──► Comet D (D-3 through D-6)
S1-ONB-1/2 ──► Comet E (E-2 through E-6)
S1-ERR-1 ──► Comet F (all items)
Comet C-2 (SSE) ──┬──► Comet F-5 (SSE for notifications)
                  └──► Comet C-5 (disk space real-time)
```

---

## 7. Implementation Order Summary

### Sprint 1: Week 1 (22 fixes, parallel)

**Developer A:** S1-IA-1, S1-IA-2, S1-IA-3, S1-IA-4, S1-EFF-1, S1-EFF-5
**Developer B:** S1-EFF-2, S1-EFF-3, S1-EFF-4, S1-ERR-1, S1-ERR-2, S1-ERR-3, S1-ERR-4
**Developer C:** S1-FBR-1, S1-FBR-2, S1-FBR-3, S1-VIS-1, S1-VIS-2, S1-VIS-3, S1-VIS-4
**Developer D:** S1-ONB-1, S1-ONB-2

Cross-verification: A↔B, C↔D

### Sprint 2: Weeks 2-4 (6 Comet changes, parallel with dependencies)

**Week 2:**
- Comet B: WP-3 (shared components) → WP-2 (theme tokens) → WP-1 (icons)
- Comet D: D-3 (size migration), D-4 (cross-dock warning)
- Comet E: E-2 (progress indicator), E-3 (credential validation)

**Week 3:**
- Comet A: A-5 (URL routing) → A-1 (DockCenterView) → A-2 (SyncItemListView)
- Comet B: WP-4 (spacing) → WP-5 (buttons) → WP-6 (drawer)
- Comet C: C-1 (API categorization) → C-2 (SSE)
- Comet D: D-5 (overlap API) → D-6 (deletion safety UI)

**Week 4:**
- Comet A: A-3 (Settings restructure) → A-4 (repo detail drawer)
- Comet B: WP-7 → WP-8 → WP-9 → WP-10
- Comet C: C-3 through C-8
- Comet E: E-4 through E-6
- Comet F: F-1 through F-6

### Sprint 3: Weeks 5+ (Advanced, as needed)

EFF deferred items, repo detail backend, notification center v2, settings polish.

---

## 8. Cross-Reference: Audit Finding → Fix Mapping

### Round 1 (Design Consistency) Findings

| Finding ID | Category | Fix Location | Sprint |
|------------|----------|--------------|--------|
| OVR-001 | Dashboard orphaned | S1-IA-1 | 1 |
| OVR-002 | StorageStats wrong route | S1-IA-1 | 1 |
| OVR-003 | Missing nav item | S1-IA-2 | 1 |
| FOOL-001 | Dock terminology | S1-IA-4 | 1 |
| FOOL-002 | "Program" tab name | S1-IA-3 | 1 |
| AMB-001 | root_path uniqueness | S1-FBR-2, Comet D | 1+2 |
| AMB-002 | Dock vs Storage Root | S1-IA-4 | 1 |
| USA-001 | Icon inconsistency | Comet B WP-1 | 2 |
| USA-002 | Theme token gaps | S1-VIS-1/4, Comet B WP-2 | 1+2 |
| USA-003 | Spacing inconsistency | Comet B WP-4 | 2 |
| JOUR-001 | Setup wizard validation | S1-ONB-1, Comet E | 1+2 |
| JOUR-002 | Empty state copy | S1-ONB-2 | 1 |
| INT-001 | Route structure | Comet A | 2 |
| INT-002 | URL parameter routing | Comet A-5 | 2 |
| INT-003 | Breadcrumb consistency | S1-IA-4 | 1 |
| INT-009 | Secondary page strategy | Comet A-4 | 2 |

### Round 2 (Product Experience) Findings

| Finding ID | Category | Fix Location | Sprint |
|------------|----------|--------------|--------|
| ONB-001 | Wizard no validation | S1-ONB-1 | 1 |
| ONB-002 | No empty state guidance | S1-ONB-2 | 1 |
| ONB-003 | Skip without config | Comet E-4 | 2 |
| IAM-001 | root_path uniqueness | S1-FBR-2, Comet D | 1+2 |
| IAM-002 | Non-empty dir blocked | S1-FBR-1 | 1 |
| IAM-003 | Deletion cascade | S1-FBR-3, Comet D | 1+2 |
| FBR-001 | root_path constraints | S1-FBR-2, Comet D | 1+2 |
| FBR-002 | Non-empty dir | S1-FBR-1 | 1 |
| ERR-001 | Generic error messages | S1-ERR-2, Comet C-1 | 1+2 |
| ERR-002 | Toast too short | S1-ERR-3/4 | 1 |
| ERR-003 | No auth guidance | Comet C-3 | 2 |
| ERR-004 | No rate limit handling | Comet C-4 | 2 |
| VIS-001 | Icon inconsistency | Comet B WP-1 | 2 |
| VIS-002 | Spacing inconsistency | Comet B WP-4 | 2 |
| VIS-003 | Button inconsistency | Comet B WP-5 | 2 |
| VIS-004 | Drawer custom div | Comet B WP-6 | 2 |
| VIS-005 | Chart tooltip colors | S1-VIS-2 | 1 |
| EFF-001 | No activity feed | Sprint 3 | 3 |
| EFF-002 | No responsive sidebar | Sprint 3 | 3 |
| EFF-003 | No deep links | Comet A-5 | 2 |
| EFF-004 | No batch multi-select | Sprint 3 | 3 |
| EFF-005 | No auto-refresh | Sprint 3 | 3 |
| EFF-006 | No filter persistence | Comet A-5 | 2 |
| EFF-007 | No keyboard shortcuts | Sprint 3 | 3 |
| EFF-008 | Button clutter | Comet B WP-5 | 2 |
| EFF-009 | No copy clone URL | S1-EFF-5 | 1 |
| EFF-010 | No drag-and-drop | Sprint 3 | 3 |
| EFF-011 | No advanced filters | Sprint 3 | 3 |
| EFF-012 | No export history | Sprint 3 | 3 |
| EFF-013 | No sync preview | **Dropped** (conflicts with mirror automation) | — |
| EFF-014 | No per-repo schedule | Sprint 3 | 3 |
| EFF-015 | No React.memo | S1-EFF-3/4 | 1 |
| EFF-016 | No dock grouping | Sprint 3 | 3 |
| EFF-017 | "Sync All" misleading | S1-EFF-1 | 1 |
| EFF-018 | No bulk pause | Sprint 3 | 3 |
| EFF-019 | No priority queue | Sprint 3 | 3 |
| EFF-020 | No frequency validation | S1-EFF-2 | 1 |

---

## 9. Effort Estimates

| Sprint | Items | Est. Lines | Est. Duration |
|--------|-------|------------|---------------|
| Sprint 1 | 22 fixes | ~150 | 1 week |
| Sprint 2 | 6 Comets (36 work items) | ~2,400 | 3 weeks |
| Sprint 3 | 15 deferred items | ~1,500 | 2-3 weeks |
| **Total** | **73 items** | **~4,050** | **6-7 weeks** |

---

## 10. Risk Assessment

| Risk | Mitigation |
|------|------------|
| Comet A and B dependency deadlock | Start B WP-3 (shared components) first, A starts with route structure that doesn't need shared components |
| root_path relaxation causes data loss | S1-FBR-3 per-item deletion first; Comet D-6 deletion safety UI before allowing overlapping paths |
| Settings restructure breaks existing config | Preserve all existing fields, only reorganize tabs/sections; add migration for stored tab index |
| SSE infrastructure shared between C-2 and F-5 | Build SSE as shared utility first, both Comets consume it |
| Setup wizard changes break existing flows | E-4 (skip-and-configure-later) provides escape hatch; existing wizard path remains functional |
