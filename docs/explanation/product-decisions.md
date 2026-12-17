# RepoHarbor Product Analyses — Consolidated Decisions

> **Source documents**: 10 internal analysis documents from `docs/internal/analysis/`
> (2026-08-25 – 2026-09-30; archived out-of-repo on 2026-12-16)
> **Date**: 2026-12-16
> **Coverage**: product positioning, UX decision log, value assessment framework,
> change splitting, three VOC analyses, progress-perception analysis, release sync
> **Archive**: verbatim copies of all 10 sources live only at
> `D:\Onebox\AI-Builder\RepoHarbor\audit\analysis-archive\` (append-only)
> **Methodology**: each source analysis was produced by parallel multi-perspective
> review (product value / architecture / UX); this digest keeps only the decisions,
> frameworks, and rationale — the process narrative and code-index snapshots stay in
> the archived originals.

---

## 1. Product Positioning and Core Principles

RepoHarbor is a cross-platform, low-memory tool for mirroring GitHub (and later
GitLab) repositories and release artifacts locally, built on Rust (Axum) + React +
TypeScript.

| Dimension | Positioning |
|-----------|-------------|
| Target users | Individual developers / small teams that need local mirrors of GitHub repositories and artifacts |
| Core value | Low memory, cross-platform, no token storage, preview-before-write |
| Safety philosophy | Preview → confirm → execute; mirror mode may delete files but must be explicitly user-enabled |
| Complexity boundary | A tool, not a platform — must not grow CMS-level state machines |

Core principles: **safety first, predictable operations, visible side effects, no
over-engineering.**

The irreducible core (what makes RepoHarbor RepoHarbor): a locally running program
that mirrors remote Git repositories (via the `GitPlatform` abstraction) on a
schedule (the Scheduler) into grouped local storage locations (Docks), previews
file-level changes before every sync (Preview-Confirm), and records sync history
(SyncTask). Removing the scheduler loses "tides"; removing preview-confirm
violates safety-first; removing Dock grouping loses "the harbor". Removing the
tray, webhook, storage stats, or (marginally) release sync leaves a smaller but
still recognizable RepoHarbor.

**RepoHarbor is a harbor, not a port city.** A harbor offers berths, cargo
handling, cargo inspection, tide scheduling, and a harbor log; it does not offer
city government (user management), a business district (analytics dashboards —
optional), or a lighthouse (browser extensions — separate products). New features
must map onto the harbor/cargo/tides/log metaphor or they likely do not belong.

Feature-creep guardrails adopted from this positioning:

1. **Metaphor-driven development** — a feature that cannot be expressed in the
   harbor metaphor is a candidate for rejection.
2. **Hard resource budget** — anything that pushes resident memory past ~30MB
   must be optional (Level 2+) with a real disable path; the standing target is
   15–25MB RSS.
3. **Extension borders** — new platforms (new `GitPlatform` implementations),
   new sync strategies, and new event subscribers are welcome; new storage
   backends (SQLite stays the only one), new auth systems (unless a web form
   appears), and new business domains (issue tracking, CI/CD) are rejected.

---

## 2. Value Assessment Framework (D1–D5)

The standing scoring system for prioritizing product work. Five dimensions, each
scored 1–5, weighted:

| Dimension | Weight | Question answered | 5 = | 3 = | 1 = |
|-----------|--------|-------------------|-----|-----|-----|
| D1 Safety risk elimination | 30% | Does it prevent data loss or unsafe operations? | Prevents irreversible data loss | Reduces misoperation risk | No safety impact |
| D2 UX improvement | 25% | Does it reduce friction in common workflows? | Eliminates a high-frequency pain point | Improves mid-frequency experience | Nice to have |
| D3 Core value enhancement | 20% | Does it strengthen the mirroring/safety/low-friction core? | Directly strengthens core capability | Indirect support | Unrelated to the core |
| D4 Implementation cost-effectiveness | 15% | Complexity vs value (simpler scores higher) | Hours of work | 1–2 days | Multi-day / cross-module |
| D5 Technical debt | 10% | Does it fix an incomplete implementation? | Restores a promised-but-unfinished feature | Partially completes | Brand-new feature |

**Total = D1×0.30 + D2×0.25 + D3×0.20 + D4×0.15 + D5×0.10** (maximum 5.0).

Priority method: safety-critical gaps (D1 ≥ 4) jump the queue regardless of total;
otherwise P0 ≈ ≥3.7, P1 ≈ 2.9–3.7, P2 below. Delivery order follows three rounds:
safety plugging first, experience completion second, capability enhancement last.
This section is the "full scoring details" landing point referenced by
`docs/roadmap/value-assessment.md`.

Applied outcome (2026-08 wave): of the twelve assessed items, eleven shipped
within the wave; one (the LLM-fallback artifact classifier) remains Blocked on
Phase 4 — see §9.

---

## 3. UX Decision Log — Dock / Release / Sync-Item

Decision-by-decision log from the 2026-08-25 dock/release/sync-item optimization
analysis. Disposition of the whole wave: every item below that was not rejected
was implemented during 2026-08 (closeout in §9).

### Dock management

- **No dock-level state machine — rejected as over-engineering.** Docks are
  configuration containers, not runtime entities; sync items and the task manager
  already carry runtime state. A dock-level "pause all syncs" need is served by a
  boolean dock scheduler toggle, not a third state layer that would require
  three-way consistency synchronization.
- **Dock deletion requires a layered cascade policy (a core safety design):**

| Dock contains | Deletion policy |
|---------------|-----------------|
| Nothing (empty) | Delete directly |
| Repositories only | Confirm → delete dock + association (the repo itself survives — it may belong to other docks; flag the orphan for cleanup) |
| Sync items | Confirm → cascade-delete sync item configuration |
| History records | Confirm → cascade-delete sync items + task records |
| Local files | Must guide the user to decide: keep or delete the local files |
| Running tasks | Refuse deletion; tell the user to cancel tasks first |

- **Recreating a dock at an existing non-empty path** offers two options:
  "inherit" (adopt the existing files; the first sync runs an incremental
  compare) or "clean" (wipe the path and sync from zero).
- **Dock edit attributes are graded by danger:**

| Attribute | Safety level | Edit policy |
|-----------|--------------|-------------|
| `name` | Safe | Direct edit; display-only, no side effects |
| `default_proxy` | Safe | Direct edit; affects future syncs only |
| `default_sync_frequency` | Safe | Direct edit; scheduler-only effect |
| `naming_strategy` | Dangerous | Guided; affects only newly created sync items — existing item paths are fixed at creation time; say so explicitly |
| `root_path` | High-risk | Guided; retargets every sync item's destination. User chooses "move files" (execute the migration, update targets) or "don't move" (old files become orphans); task history stores a `dock_snapshot` of the dock configuration for traceability |

### Release handling

- **Release cleanup: direct delete with confirmation — no recycle bin.** Local
  files are remote copies, so a trash mechanism only adds platform dependence and
  complexity. Preview the file list, require confirmation, and demand a second
  confirmation above the **>50 files or >1GB** deletion threshold.
- **Checksum import/export: rejected.** Checksums are runtime integrity state,
  not configuration — exporting them is meaningless across machines, and
  importing external checksums manufactures false trust.
- **Checksum change handling: warn and offer a choice, never auto-stop.**
  Author re-upload → normal sync, old files cleaned per version retention.
  Delete-and-rebuild → warn and offer "keep old files". Suspected tampering →
  highlight the checksum mismatch and require manual confirmation. Release
  artifacts are stored per version subdirectory (`{repo}/releases/{version}/`)
  so same-named files across versions never collide.

### Sync items

- **Editing a sync item does not auto-delete previous content.** Changes to
  branch / exclude patterns / mirror mode surface naturally in the next sync
  preview diff; only `local_path_override` edits are dangerous and need file
  migration guidance. Running tasks refuse the edit.
- **Deleting a sync item mirrors the dock cascade:** running → refuse; local
  files → guide keep-or-delete; task records → cascade (or keep as orphan
  records per the log retention policy).

### Straight-through UX improvements (all shipped)

- **Release OS/arch filter as multi-select** instead of free text: OS checkboxes
  (Windows / Linux / macOS), cascading architecture dropdown, and alias
  normalization (`amd64` = `x64` = `x86_64`; `arm64` = `aarch64`; `386` = `x86`).
- **Release artifact naming classification: rules first, LLM fallback, manual
  override.** The rule engine (extension + keyword + architecture alias table)
  covers common conventions; LLM classification is the fallback when rules fail;
  the user can always pick manually.
- **Native directory picker** with validation (drive existence, accessibility,
  non-system-directory warning) instead of a text field.
- **Naming strategy validation**: allowed variables `{owner}`, `{repo}`,
  `{type}`, `{branch}`; unknown variables warn but are permitted; path separators
  normalized; length limits; live path preview while typing.
- **Non-empty dock root warning**: scan the chosen path, warn "first sync will
  run an incremental compare", but do not block creation.

---

## 4. Change Splitting and Cross-Analysis

The 2026-09-03 cross-analysis of the `storage-stats` and `api-rate-limit`
changes, plus the v2 optimization splitting that incorporated its findings.

### storage-stats: aggregate from the database, not the filesystem

- **DB aggregation over filesystem scanning.** Every sync already records
  `files_added` / `files_modified` / `files_deleted` in the sync task table;
  aggregating those gives live numbers as an O(1) query, with one baseline scan
  on first run — instead of periodic O(N) filesystem walks whose result is stale
  the moment a sync finishes.
- **The 10K-file truncation lesson**: the shared file-counting helper hard-truncates
  at 10,000 files and zeroes the reported size when it does. Acceptable for edit
  previews; misleading for statistics. If scanning is kept at all, remove the
  truncation or raise the threshold to ~100K — and never display a truncated
  count as if it were a total.
- **Count the git cache directory** (per-item shallow clones) as a separate
  storage item — it is the mirror's hidden disk cost.
- **Cache invalidation**: refresh on sync completion and on dock migration (file
  moves), not on a fixed TTL.
- **UI scale**: an "occupied" column on the dock and repository lists covers 80%
  of the need; a dedicated dashboard page is a P2 enhancement, not the starting
  point.
- Sync-item-level statistics are too fine-grained for users — the questions are
  "how much does this dock / this repo occupy"; item-level detail belongs behind
  an expand.

### api-rate-limit: quota-aware scheduling over reactive retry

- **Check the quota before submitting, don't wait for 429.** The scheduler should
  read the global remaining quota and pause new submissions when it runs low
  (e.g. <100 remaining). Pure reactive backoff invites a thundering herd: four
  concurrent tasks hit the limit, back off, and retry together.
- **Parse `X-RateLimit-Reset` and wait precisely** (or mark the item
  rate-limited and skip it until reset) instead of fixed exponential retries —
  three short backoffs cannot cover a one-hour rate-limit window.
- **Two separate throttle channels**: the REST API (5000 req/h with token auth,
  `X-RateLimit-*` headers) and git-protocol operations (clone/pull, throttled by
  GitHub but invisible to REST headers). Handle 429s and rate-limit headers in
  both release-list fetching and asset downloading.
- **The oversized-repo detection paradox**: probing file/commit counts through
  the API to decide who gets throttled burns the very quota being protected.
  Use the sync task history (cumulative `files_added` / `files_modified` trends)
  instead — zero API cost. Fold "downsync frequency for large repos" into the
  adaptive-sync change rather than building a second mechanism.
- **Backoff must release the concurrency permit** and mark the item rate-limited
  so the next scheduling pass skips it; sleeping in place inside the semaphore
  starves other tasks.
- State plumbing is two atomics (remaining quota + reset timestamp), not a
  state-tracking module — over-engineering for a single-user tool.

### Cross-cutting

Both changes read the same sync-task aggregation and both touch the scheduler;
they must share one aggregation module and one coordinated scheduler design
instead of two divergent patches. Storage statistics feeding cache-cleanup
decisions also reduces git clone frequency, which reduces API consumption.

### v2 change splitting (9 changes, D1–D5 scored)

| Priority | Change | Score | Decisive adjustment from cross-analysis |
|----------|--------|-------|----------------------------------------|
| P0 | `sync-config-safety` | 4.00 | Scope widened: branch / local-path-override / mirror / exclude-pattern edits all orphan content, not just release filters; use a lightweight synchronous preview, not the async release preview |
| P0 | `filesystem-path-guard` | 3.75 | Split out of security-audit: filesystem routes had zero path validation — the largest standing security hole |
| P1 | `storage-stats` | 3.45 | Route switched to DB aggregation (above) |
| P1 | `disk-space-protection` | 3.20 | Lives in the sync engine after the write phase, not in the API layer |
| P1 | `api-rate-limit` | 3.10 | Direction switched to quota-aware scheduling (above) |
| P2 | `installer-wizard` | 3.05 | Auto-detect old versions instead of asking the user to pick an install mode (manual mode choice is added cognitive load); remember the previous install directory; "run now" must handle the port conflict |
| P2 | `adaptive-sync` | 2.65 | EMA with hysteresis (anti-oscillation) and a minimum sample size; users may actually want change notifications more than auto-frequency |
| P2 | `security-hardening` | 2.20 | Logs / symlinks / concurrency remainder of security-audit |
| P2 | `repo-classification` | 2.05 | Type classification has no data source without LLM (Phase 4); users may prefer search/sort over auto labels |

**Drop list and reasons**: dock-edit file-impact hints (already fully
implemented); host-platform filter (GitHub-only today — architecture change);
automatic daily/weekly reports (Phase 4 + notification-system dependency);
plugin mechanism (no concrete use case — premature).

**Delivery batches**: (1) `sync-config-safety` + `filesystem-path-guard`;
(2) `storage-stats` + `disk-space-protection` (independent, parallel);
(3) `api-rate-limit`; (4) `installer-wizard`; deferred: `adaptive-sync`,
`security-hardening`, `repo-classification`.

---

## 5. VOC: Git Installation Assistance

User voice (2026-09-30): detect the local Git environment during install or in
settings and offer one-click install; provide visual non-global Git
configuration with a one-click override from global settings.

**Verdict: the surface request conflicts with RepoHarbor's identity; the
underlying pain — Git path configuration UX is poor — is legitimate.** The
feature set signals a technical user base; users who cannot install Git are
unlikely to be the same users who want low-memory background mirroring. The real
complaint is "the settings UI doesn't help me find my existing Git."

Decisions:

| VOC item | Decision | One-line reason |
|----------|----------|-----------------|
| Git detection + path UX (Health Card) | **Accept (P0)** | High value, perfect fit for "uses system Git", low effort — a status badge + version + path + verify/change buttons replaces the bare `git_path` text field |
| Download link when Git not found | **Accept (P0/P1)** | Guidance, not ownership — the maximum acceptable intervention |
| Fix missing-Git error handling | **Accept (P0)** | A missing Git today surfaces as an unclassified raw OS error with no actionable guidance; classify it and map it to an actionable error card with "Install Git" / "Go to Settings" |
| Pre-sync Git check | **Accept (P0)** | Verify availability before starting a doomed sync; inline error instead |
| Scoped Git config via per-command `-c` flags | **Defer (P2)** | The injection mechanism is already proven for the proxy flag; needs validation of which config items (`core.autocrlf`, `http.sslVerify`) users actually need |
| Import global Git settings | **Defer (P2)** | Read-only import (`git config --global --list` → local fields) is safe; "override" is redundant because git already inherits global config |
| One-click Git download/install | **Defer (P3)** | Windows-only, high complexity, low value for the target base; if ever built: portable, per-user, no system PATH changes, independently uninstallable |
| Bundle Git in the installer | **Reject** | Positioning conflict — tools whose core product IS Git bundle it; tools that USE Git require it pre-installed. Plus GPL-vs-MIT licensing burden, 4x installer size (~15MB → ~65MB), and version staleness tracking |
| Cross-platform Git install | **Reject** | No macOS/Linux installer exists; package-manager divergence and sudo failure modes |
| Letting users choose a Git client | **Reject** | RepoHarbor drives the git CLI; GUI clients do not apply |

Architectural decisions: config injection via per-command `-c` flags (no file
I/O, config lives in the existing settings store, no schema migration); detection
co-located with the Git command wrapper in core; no installer changes for the
MVP (detection runs at app runtime, not install time).

---

## 6. VOC: High-Performance Low-Resource Git

User voice (2026-09-30): "use a high-performance, low-resource Git client."

**Core verdict: the bottleneck is not the Git client — it is the concurrency
scheduling model and the file I/O strategy.** Source sync, release download, and
previews all share a single concurrency semaphore, so a large release download
blocks code syncs; git already runs with `--depth 1 --sparse`, so network
transfer is already minimal.

Bottleneck matrix (contribution to perceived slowness):

| Bottleneck | Contribution |
|------------|--------------|
| Concurrency model — one semaphore for all task types | Highest: different resource profiles (CPU+IO vs network+IO) cannot be limited separately; a big release download starves code sync |
| File comparison strategy — every file read in full, no mtime/size fast path | High |
| Release downloads serialized within a task; file copies serialized | Medium |
| Git process startup overhead | Low (already offset by shallow clones) |
| The Git client implementation itself | Lowest — replacing it changes nothing the user can feel |

**"High performance" redefined as silent running.** RepoHarbor's performance
goal is not throughput or latency but "completes sync without the user noticing"
— resource efficiency, not speed. Successful background tools (restic, borg)
achieve quiet operation through IO throttling, load awareness, and priority
scheduling, not faster Git. The standing tension — a 15–25MB RSS target vs four
concurrent git subprocesses at ~10–30MB each — is resolved by separating
semaphores and dynamic adjustment, not by dropping features.

Decisions:

| Direction | Decision | One-line reason |
|-----------|----------|-----------------|
| Separate source/release semaphores | **Adopt (P0)** | Cheapest change with the most directly felt effect — eliminates cross-type blocking; independent limits per resource dimension |
| mtime/size fast path in file comparison | **Adopt (P0)** | Small change, large benefit on big repositories — skip unmodified files before reading |
| Accurate permit accounting | **Adopt (P0)** | Report max-minus-running so the scheduler cannot over-submit |
| Dynamic concurrency adjustment (load-aware, hysteresis thresholds, not PID control) | **Adopt (P1)** | Protects foreground work; matches the low-resource positioning |
| Reserved slots for manual syncs | **Adopt (P1)** | User-triggered syncs must not starve behind scheduler traffic; no preemption — git/HTTP cannot be safely paused |
| Release asset parallel download; process priority lowering; foreground-activity awareness | **Adopt (P1)** | Throughput and quiet-operation improvements at low cost |
| Git progress streaming; `GitBackend` trait abstraction; per-repo-path dedup parallelism | **Defer (P2)** | Architectural preparation and secondary gains |
| Switching the Git implementation (libgit2 / gitoxide) | **Reject** | Sparse-checkout compatibility risk, C dependency and auth rewrite, larger binary against the low-resource goal, and benefits the user cannot perceive |
| Integrating a third-party Git client | **Reject** | Distribution and version-management complexity that violates the no-dependency design |

Answering the divergent questions: no specific Git client is needed for
parallelism (async process spawning parallelizes naturally; the constraint was
the shared semaphore), and release sync does not use Git at all — "Git client"
was a conceptual conflation with "sync engine".

---

## 7. VOC: Modular Features and Feature Toggles

User voice (2026-09-30): make the storage dashboard optional (installable-by-
choice); support disabling non-core features.

**Core verdict: users do not need optional installation — they need disablable
background resource overhead.** The storage dashboard's real cost is not the
database or the API but two background timer tasks (a daily snapshot and a
30-minute stats cache, each a full unrestricted filesystem walk) — in direct
tension with "15–25MB, runs quietly in the background". The deep-need split:
clean interface ~45%, lower background I/O ~30%, bundle size ~10%, focus ~10%,
disk ~5%.

**`sync_items.storage_size` is a core business field, not a dashboard
accessory.** List endpoints (size sorting and filtering), dock/repository
aggregations, and the dashboard summary all read it, and the sync-completion
callback maintains it regardless of any toggle. Disabling the dashboard
therefore leaves list sorting/filtering untouched; only the dashboard's six
dedicated endpoints go dark.

### Chosen scheme: runtime feature flags (Scheme B)

Settings boolean flags + backend conditional task startup + frontend conditional
rendering, at an estimated ~2.3 person-days. Rejected alternatives: build-time
trimming (multi-build maintenance, mismatched with single-binary distribution)
and install-time selection (first-use friction; no traditional installer).
Frontend-only hiding (Scheme C) is explicitly insufficient as an end state:
**turning a feature off must cut its background resource consumption, not merely
hide its UI** — a nav item that disappears while a filesystem walk continues
every 30 minutes satisfies nobody. The pattern matches Syncthing, the closest
analog product: single binary, config-driven toggles, Web UI control.

Toggle semantics adopted:

- Frontend nav hiding is immediate; backend task start/stop takes effect on
  restart (spawned tasks cannot be cleanly terminated mid-flight).
- Disabled APIs return 404 with a JSON hint; direct URL access shows a
  "feature not enabled" empty state; hidden (not greyed-out) is the closed
  state — grey implies "present but unusable".
- Re-enabling shows trend gaps (dashed bridge) and offers a "collect now"
  button; historical data is never deleted by a toggle.
- Every toggle carries a one-line impact note, expandable details, and a
  cascade confirmation listing what else turns off — and what is unaffected.

### Level 0–3 feature classification

| Level | Meaning | Members |
|-------|---------|---------|
| 0 — Core infrastructure | Not disableable, not configurable | SQLite/SeaORM data layer; HTTP server + routing; app state DI container; Git backend trait; settings persistence; path management; embedded static assets; tracing |
| 1 — Core features | Always compiled; UI-hidable; not runtime-disableable | Dock/repo/sync-item domain models; git sync engine; preview-confirm flow; release sync; scheduler; PlatformRegistry + GitPlatform; event broadcaster; SSE; config import/export |
| 2 — Optional features | Independently disableable with real resource savings | Storage stats (~2MB + the two walk tasks); notifications (~1.5MB); autostart (~0.3MB); version check; CSV export |
| 3 — Enhancements | Cosmetic preferences | Themes, font size, nav style, i18n, toasts, keyboard shortcuts |

Dependent features cascade with their parents: trend charts under storage stats
(charts can degrade to tables when the parent is on), email digests under
notifications, the dashboard disk card degrades from a progress bar to text when
storage stats is off. Storage stats + notifications together hold 85%+ of the
disablable resource pool — toggles for the rest are mostly cognitive relief.

### Functional domains and cognitive budget

Eight natural functional domains: F1 core sync engine (~8MB), F2 dock
management, F3 repository browsing, F4 storage stats, F5 notifications, F6
autostart, F7 version check, F8 CSV export. User-facing toggles are capped at
**5 master + 3 sub-toggles (≤8 total)** — beyond that, fold or merge. Four
presets cover ~80% of users: minimal (core only, ~11–13MB), standard (default,
~14–17MB), full (~15–25MB), silent (unattended/server: storage stats on,
notifications off). Selecting a preset sets all toggles; any manual change
switches the selector to "custom"; presets persist toggle states, never the
preset name.

### Evolution compatibility

The storage dashboard and a future Prometheus/Grafana direction do not conflict
— they serve different deployment scales (single-machine lightweight vs
multi-instance operations) and are an evolution path, not replacements.

### 7.4 Architecture Adjustment Plan

The architecture plan that the `docs/explanation/architecture.md` pair links
to:

- **Chosen mechanism: trait conditional registration + module-level feature
  flags (a hybrid).** A full dynamic plugin system is excluded — the memory
  target rules out dynamic library loading, and a small team cannot carry
  plugin API stability promises. Lifecycle hooks are excluded — the existing
  event broadcaster is already more flexible.
- **PlatformRegistry consistency fix is a MUST DO precondition.** The
  `create_platform()` factory is still called directly in the task-manager and
  release-sync code paths, bypassing the registry: dynamically registered
  platform instances are invisible there, adding a platform means editing two
  places, and platforms cannot be disabled by un-registering them. This dual
  path is a design defect, not an acceptable delay.
- **`inject_token` moves into the GitPlatform trait** (SHOULD DO) — eliminates
  per-platform branching.
- **Snapshot collection split** (SHOULD DO): a ~420-line monolith is
  maintainability debt even though its toggle benefit is low.
- **Deferred abstraction discipline — "abstract on the third implementation,
  not the second."** Single-implementation traits that add indirection without
  removing duplication are NOT NEEDED (sync engine, quota tracker, event
  system); the sync-strategy trait waits for a third item type. The correct
  delay signals are single implementations and freely testable functions; the
  incorrect ones are dual paths (the registry bypass), string matching
  scattered across six-plus sites, and monolith functions.
- **Frontend modularization**: recharts dynamic import is a MUST DO (~0.2
  person-days — it is the heaviest frontend dependency, ~100KB gzip, and
  disabling storage stats should not load it); React.lazy lazy-loading,
  route-level gating (a FeatureRoute wrapper), and config-driven nav items are
  SHOULD DO; the frontend needs no independent flag system — it derives
  `enabled_features` from the settings response via the config context.
- **Totals**: MUST DO ≈ 2.7 person-days; SHOULD DO ≈ 5–6.5. Phased as Phase 1
  (flag MVP: settings flags, registry fix, conditional task startup, API gate,
  config-context propagation, recharts lazy import), Phase 2 (experience:
  lazy routes, gating, nav config, features tab, trait moves, snapshot split),
  Phase 3 (deferred: sync-strategy trait, feature-based folder reorg,
  form-factor-aware gating for a possible web form).

---

## 8. Progress Perception

Systematic finding (2026-09-30): **the progress-perception problem is not
missing data — it is data that exists but is discarded or never rendered.**

Two SSE systems that do not interconnect:

| System | Events | Consumer | What goes wrong |
|--------|--------|----------|-----------------|
| Per-task SSE (task event stream) | `phase_change` (phase, current/total), `clone_progress` (percent), `task_completed` (duration, files added/modified/deleted) | The sync-operations hook, into a progress map | Rendered only as text chips — no progress bars; `clone_progress` is not even handled there |
| Global SSE (event stream) | 14 event types incl. `sync_progress`, disk warnings | The notification context | **`sync_progress` is explicitly discarded**; `task_completed`'s file deltas and duration are never shown; `dock_status_changed` is broadcast but unsubscribed; two event types are dead code |

Additional gaps: the dock-center view duplicates 670+ lines of SSE logic instead
of using the shared hook; progress state is lost on page navigation; the
completion deltas (+N / ~M / -K files) — the most valuable sync result data —
are dropped everywhere.

The 22 long-duration operations, classified by feedback mode:

- **Class A — SSE data already exists, only rendering is missing (P1, highest
  ROI)**: clone progress → determinate progress bar; phase current/total →
  linear progress; completion → result summary badges.
- **Class B — stage events exist, no intra-stage progress (P2)**: tree
  comparison, apply-sync copying, release asset download, SHA-256 verification
  → per-file / per-asset progress events from the backend.
- **Class C — synchronous HTTP that must become 202 + SSE background tasks
  (P2, high impact)**: dock migration, sync-item move, deletions, storage
  scans — today these hang the UI outright.
- **Class D — short operations needing perception polish (P3)**: factory reset
  steps, real server-restart polling (not a fixed countdown), backoff ETA
  display.

Development split into five independently shippable groups: A frontend
rendering infrastructure (no backend dependency — renders existing events);
B backend progress-event enhancement (independent; includes the dock-id fix
that Group C depends on); C the 202+SSE conversion; D storage/system
operations; E architecture cleanup (dedup the duplicated SSE logic, stop
discarding `sync_progress`, hoist progress state into a context so it survives
navigation, merge the two divergent recursive-copy implementations). Estimated
25–36 person-days across 3–4 parallel tracks over 2–3 weeks.

Delivery note: the comet change `feature-progress-perception` implemented this
plan.

---

## 9. Release Sync Flow and Optimization Closeout

### The two-phase release sync design (B3, shipped)

Release sync was converted from direct-execute to **preview → confirm →
execute**:

- **Preview**: a planning pass fetches and filters releases and computes a
  file-level diff — files to download, files to delete, unchanged files, sizes,
  kept tags and dropped tags — without downloading anything. The result is
  cached and surfaced in a preview modal modeled on the dock deletion-preview
  pattern and the git-repo preview/execute flow.
- **Confirm**: the user reviews the diff; a **second confirmation is required
  above the >50-files / >1GB deletion threshold** (delete side only).
- **Execute**: consumes the cached preview, downloads assets through temporary
  files with checksum verification, cleans old files, and persists the checksum
  manifest.

`clean_old_releases` risk and the checksum-protection semantics: the cleaner
walks the destination and deletes anything not in the keep set — without
checksum protection it deletes unconditionally; with protection on, a file is
deleted only when its SHA-256 matches the manifest (confirming it is an old
version), and mismatched files are kept and reported (possibly user-modified).
The manifest file itself is excluded from deletion. The preview step exposes the
entire deletion list before anything happens — the unconfirmed-delete risk that
motivated B3.

### Optimization wave closeout (supersedes the stale tracker)

The 2026-08 optimization wave is fully closed except one item:

| Item | Final state |
|------|-------------|
| Release OS/arch multi-select UI | Done |
| Path picker with validation + non-empty-directory warning | Done |
| Naming strategy validation (separators, length, unknown variables, live preview) | Done |
| Dock deletion cascade (running-task refusal, association/sync-item/history cascade, keep-or-delete files) | Done |
| Sync-item edit/delete guidance (move-files honored, cross-filesystem fallback) | Done |
| Release cleanup confirmation (the two-phase flow above) | Done |
| Checksum change handling (detection, decision modal, scheduled action) | Done |
| Dock edit + file migration (preview-confirm edit, overlap detection, migration lock, `dock_snapshot` history, truncation guard) | Done |
| Dock-level scheduler toggle (boolean flag, scheduler filtering, task cancellation, UI) | Done |
| Release artifact classification — rule engine (+ classify API, auto-detect button) | Done |
| scheduled_checksum_action settings UI | Done |
| Release artifact classification — LLM fallback | **Blocked on Phase 4 (Intelligence)** — the only open item |

The interim progress tracker contradicted the same-day value-assessment record
(its "not started" rows predated the completion verification); the table above
is the authoritative final state, which is why the tracker was superseded rather
than distilled line-by-line.

---

## 10. Source Mapping

| Source document (verbatim copy at `D:\Onebox\AI-Builder\RepoHarbor\audit\analysis-archive\`) | Distilled into | Disposition |
|---|---|---|
| `2026-08-25-dock-release-syncitem-ux-optimization.md` | §1, §3 | distilled (A/B/C/D decision classification and execution order) |
| `2026-08-26-value-assessment.md` | §1, §2, §9 | distilled (the D1–D5 framework plus the completion-verification record) |
| `2026-09-03-cross-analysis.md` | §4 | distilled (storage-stats and api-rate-limit redirection) |
| `2026-09-03-optimization-analysis.md` | §4 | distilled (the 9-change scoring table and the drop list) |
| `2026-09-30-git-onboarding-voc-analysis.md` | §5 | distilled (accept/defer/reject matrix with reasons) |
| `2026-09-30-git-performance-voc-analysis.md` | §6 | distilled (bottleneck matrix, silent-running redefinition, P0–P2 roadmap) |
| `2026-09-30-modular-features-voc-analysis.md` | §7 (incl. §7.4) | distilled (the mainstay referenced by twelve live links: scheme B, Level 0–3, F1–F8, presets, architecture adjustment plan) |
| `2026-09-30-progress-perception-systematic-analysis.md` | §8 | distilled (delivered via the comet change `feature-progress-perception`) |
| `optimization-tracker.md` | §9 (closeout table) | superseded (stale tracking table; final states folded into §9) |
| `release-sync-flow.md` | §9 | completed-closeout (the B3 implementation design it preceded; archived) |

The out-of-repo archive is append-only: it is the single place to consult the
original process drafts (full reasoning, code-index snapshots, intermediate
scoring details). Nothing in it is ever edited or removed.
