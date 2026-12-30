# Changelog

All notable changes to RepoHarbor will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Fleets (collections): nested, many-to-many repository groups that are pure metadata — creating, renaming, moving or deleting a fleet, and adding or removing members, never move a file, touch a sync item or trigger a sync. Sibling names are unique ignoring case, the tree is up to 10 levels deep, and memberships change in batches of at most 100 repositories
- Fleet panel on the repositories page: a collapsible column left of the table showing the fleet tree (direct member counts, recursive counts on hover), with inline create, rename and delete dialogs, drag-and-drop nesting and reordering, and an error state with retry that never blocks the repository list
- Fleet membership: drag one repository row, or a whole multi-selection, onto a fleet node; use "Add to Fleet…" in the batch toolbar or the "Add to fleet" picker (search, click to add, or create a fleet on the spot); or edit the fleet chips in the repository drawer. A repository can be in any number of fleets, and a drop on the DockBar keeps its meaning — it still moves sync items
- Fleet filter: clicking a fleet node narrows the repository list to its members (sub-fleets included by default), recorded in the URL as `collection=<id>`, combined with the other filters of the page, cleared by the fleet chip, the "All repositories" row or "Clear filters", and cleared with a notice when the fleet no longer exists
- Fleet center at `/collections` ("Fleets" in the sidebar's Management group): the shared fleet tree, a breadcrumb, a metrics bar per fleet (members direct and recursive, storage, sync health in five buckets, last sync) and a member grid with sorting, row actions and the batch toolbar (sync, pause, resume, add to fleet, remove from fleet, delete) whose rows can be dragged onto other fleets
- Removing a repository from a fleet only ever removes the membership — repositories, sync items and files stay untouched; an optional "Ask every time" behavior adds a confirmation with the explicit choices "Remove only" and "View delete options"
- Settings → General → Fleet: `collection_removal_behavior` (default `remove_only`), `collection_panel_visible` (default `true`) and `collection_filter_recursive` (default `true`), saved instantly; `PUT /api/settings` rejects any other removal behavior with 400
- Collections API: `GET`/`POST /api/collections`, `PATCH`/`DELETE /api/collections/:id`, `POST`/`DELETE /api/collections/:id/repos` (at most 100 repository ids, all-or-nothing), `GET /api/collections/stats`, the `collection_id`/`include_descendants` filter on `GET /api/repositories`, a `collections` field on `GET /api/repositories/:id`, and the error codes `collection_not_found`, `collection_parent_not_found`, `repo_not_found`, `collection_name_conflict`, `collection_cycle`, `collection_depth_exceeded` and `collection_batch_limit`

### Changed

- The delete-repository confirmation lists the fleet memberships the deletion releases ("Removed from {count} fleets"); deleting a repository removes it from every fleet
- Configuration export and import: fleets — the tree, the memberships and the three fleet settings — are not part of a configuration. A full import rebuilds the repository table, which clears every membership (the fleet tree itself is kept) and resets the three fleet settings to their defaults; an incremental import leaves the settings untouched. A factory reset deletes every fleet

## [1.10.0] - 2026-12-29

### Added

- Shared UI controls: a `FilterSelect` whose label never overlaps the value, a `SearchField` with a clear button, a localized `DateRangeFilter` and a `ButtonBar` that keeps button rows on one line with consistent height and icons, plus a locale-aware date formatter; the task-history filter bar gained a clear-filters action
- Repository branches: the branch list endpoint accepts `page` and `search` query parameters and reports the repository `default_branch`; the sync-item editor picks the repository's default branch instead of hardcoded `main`, supports keyword search, lazy page loading and manual branch entry, and creating a sync item without a branch on a repository that has no default branch now returns a clear 400 error
- List sorting: the repository list gained an "Added At" column and the list and the sync-item list now persist the user's chosen sort column and direction per browser (localStorage); the sync-item list's "Last Synced" column is now sortable
- Global default sync frequency and sync-item editor preference: a new settings field applies a fallback sync frequency when a dock has no default of its own at item-creation time, and a second setting chooses the stepper or single-page editor layout
- Sync-item editor single-page mode: a new `sync_item_editor_mode` preference (`stepper` default, `single-page` alternative) renders all sync-item fields on one scrolling page with identity, content, execution, advanced and storage sections; both modes share the same field set and validation rules extracted into `AddSyncItemModal/validate.ts`
- Collapsible "Advanced" accordions in the sync-item editor: low-frequency source fields (mirror, exclude patterns), release fields (include/exclude patterns, checksum protection) and execution fields (priority, timeout, proxy) are collapsed by default and auto-expand when editing an item that already has non-default values

### Changed

- README redesign: a hero logo, a metaphor table and an architecture diagram, in both languages
- Default sort for the repository list is now "Added At" descending (the just-added repo lands on top); the sync-item list defaults to "Last Synced" descending so the most recent or next-due items are visible first
- Sync-item creation frequency fallback chain: an explicit value (including explicit null = manual) wins, then the dock default, then the new global default, then manual
- Sync-item editor validation is now shared between stepper and single-page modes via pure functions in `AddSyncItemModal/validate.ts` (`validateField`, `validateStep`, `collectFieldErrors`, `isFormSubmittable`), so the two modes can never drift apart

### Fixed

- Settings and list layouts: the account and size filter labels no longer overlap their values, search boxes gained a clear button, the task-history date filter shows a localized placeholder with floating labels instead of a mixed-language one, settings rows align consistently, and the settings button rows no longer wrap or vary in height — action buttons carry icons uniformly; the dock default sync frequency is a preset dropdown instead of free text
- Dev mode crash: `SetupWizard` and `FolderPickerModal` accessed `process.env.SystemDrive` directly, which crashed `npm run dev` in the browser where `process` is undefined; a new `systemDrive()` helper reads it defensively and falls back to `C:`

## [1.9.0] - 2026-12-28

### Added

- GitHub multiple accounts: an optional username field beside the sign-in button selects which account to link; the authorize URL carries it as a login hint so GitHub asks for that user, and the page guides switching accounts when a platform is already linked
- LAN sessions now carry client metadata (browser name and version, operating system, mobile flag, language) parsed from request headers, so the owner panel shows a secondary line like `Microsoft Edge 120 · Windows · 192.168.1.20 · laptop-7` under each session title instead of a bare device name
- LAN session hostname resolution: the server resolves the peer IP to a hostname in the background (PTR DNS, with a NetBIOS NBSTAT fallback on Windows LANs) and records it on the session, best-effort and non-blocking, with a per-IP cache (TTL and capacity bounded)
- LAN session and pending request rename: the owner can rename a session or a pending pairing request from the owner panel; the new name is sanitized through the same `sanitize_device_name` cleaning the redeem path uses, and the change is recorded in the audit log
- LAN pairing page now remembers the device name this browser used last time (localStorage) and prefills the form with it; the default device name is built from the browser name and the operating system (`Microsoft Edge · Windows`) instead of the legacy `<Platform> browser`

### Changed

- LAN session default device name: the server replaces the legacy `<Platform> browser` default (e.g. `Windows browser`) with a more informative name built from the client metadata (e.g. `Microsoft Edge · Windows`), so cached old pairing pages no longer produce indistinguishable session titles
- LAN owner panel session list: the title is the device name (renamed by the owner when set), and a secondary line shows the browser, version, OS, peer IP and hostname; duplicate names are disambiguated with a sequence number in the display only

### Fixed

- Opening the web UI no longer flashes a black CMD window on Windows: every child process (including the `git --version` probe issued when the Settings page or the setup wizard loads) is now created through a centralized helper that sets `CREATE_NO_WINDOW`, and URL opening uses `ShellExecuteW` instead of spawning the resolved browser command line, which could be `cmd.exe` depending on the default browser registration

## [1.8.0] - 2026-12-25

### Added

- LAN access share-link pairing: generating an invite, typing a code and waiting for the owner to approve are replaced by one share link the owner copies and a remote device opens; the server approves the pairing and issues the session cookie in a single response, and the invite remains single-use and short-lived (the same trust model as a launch token in a URL)
- LAN access one-click enable: the enable endpoint picks a bind address automatically when one has not been configured, so the owner no longer has to choose a network interface; after enabling, the status response carries an access_url the owner can visit or share
- Platform accounts now store the OAuth token expiry and guard the session status against expired tokens
- Batch operations (delete, sync, pause, resume) now run with a configurable concurrency limit and can be cancelled mid-run

### Fixed

- Enabling LAN access without a saved bind address no longer fails with a bare invalid_lan_config error: the endpoint checks the bind target first and returns a detail message; the owner panel disables the enable button until a bind target is set

### Changed

- Account-repo import now filters identities by SQL and batch-inserts the results instead of loading everything into memory, which speeds up the import of large accounts
- LAN state file writes now retry under transient file locks (Windows antivirus or indexing services can briefly lock a freshly written file), keeping the LAN control plane responsive on machines where those services run

## [1.7.0] - 2026-12-25

### Added

- Accounts: a "Sign in with GitHub" button beside the add form starts GitHub's OAuth sign-in — the browser is sent to GitHub's authorization page and a waiting dialog follows the login, polling the server every five seconds. When the server cannot take the browser back (it does not serve the callback port), the login falls back to GitHub's device flow by itself and shows the device code in a large, copyable form, opening the page to type it at. A finished sign-in adds the account exactly like a pasted token — the same pipeline, the same row, the same words. A refused, timed-out or failed login says so in the dialog with a retry; canceling stops the polls and leaves the session to the server's own expiry. The polls run at the fixed five-second pace — the poll answers carry no `interval` of their own, so a slow-down the server heeded stays out of sight — taking the device flow's start interval (five seconds as well) where it carries one
- Accounts UX: the Accounts section of the Sync tab now guides the way to a token and tells accounts apart at a glance — a "Create a fine-grained token →" link next to the token hint opens GitHub's fine-grained token page in a new tab, with the key creation steps spelled out in a small gray line under it and the same link appended to the insufficient-permissions error; account avatars are proxied by the server (`GET /api/platform-accounts/:id/avatar`, forwarding the platform's Content-Type and cache headers) through the global proxy setting, so they no longer depend on the browser reaching the platform's image host; a missing or failed avatar falls back to the login's initial on a color picked from a fixed palette by the login's hash; and each account row carries a small tag with its platform (GitHub) and one with the account type — Personal or Organization, a new `account_type` field taken from the platform's own report of the identity (GitHub's `type` of `GET /user`) and stored on the account by a new migration
- LAN access: a second HTTPS listener on port 8428 serves the same API as the local host with the same permissions, so paired devices on the LAN can use RepoHarbor fully — browse the file system, open local folders, manage sync items, change settings, restart and reset. LAN access is off by default and is enabled from the local settings page; the owner generates a one-time invite code, the device redeems it on the pairing page at `https://<bind>:8428/lan/pairing`, the owner approves on `127.0.0.1:8427`, and the device collects its session by polling. A self-signed CA and server certificate are generated on first enable; the SHA-256 fingerprint is shown for out-of-band verification. The control plane (`/api/lan/*`) is loopback-only and protected by an admission triple (`X-RepoHarbor-Control` header, loopback `Host`/`Origin`, `Sec-Fetch-Site` check) that blocks cross-site and DNS rebinding attacks. Sessions are 7-day absolute, non-renewable, and revocable on the spot — revocation aborts all open connections within 1 second. The LAN configuration lives in a separate `lan-config.json` file and is excluded from config export; a factory reset deletes all LAN material. See the [LAN Access Guide](docs/how-to/lan-access.md)

### Changed

- Repository table: the repositories page and every dock page paginate their tables — 50 rows per page by default, matching the import dialog — with a pager at the bottom (previous / next / page number / rows per page). "Select all" checks only the rows on the current page; rows selected on another page stay selected. The page and its size live in the URL (`page`, `pageSize`) on the repositories page, so a refresh or a shared link keeps the page the user chose; the dock page keeps them in memory. Sorting and filtering still run on the whole list and the pager follows the result. Row dragging stays within the current page — a row on another page cannot be dragged
### Fixed

- Platform token validation: the "Validate" button on the Sync tab used to save the token first and then check the quota endpoint, which could store an invalid token and could not tell a token failure from a quota failure. The button now calls `POST /api/platforms/:platform/verify` — a new route that asks the platform who the token authenticates as, without storing it — and only saves the token once the platform accepts it. When the input box is empty, the stored token is verified instead. Error messages reuse the same `getAccountErrorMessageKey` mapping as the account routes, so the copy matches across the settings page. The quota endpoint's best-effort behavior is unchanged

## [1.6.0] - 2026-12-23

### Added

- Platform accounts: the Sync tab of the settings page gains an Accounts section below the platform tokens — a GitHub login added by pasting a personal access token that needs at least the read permissions Starring and Watching (the add asks the platform who the token belongs to and whether it may read both lists, and stores the account only when every answer is in; the same login is updated instead of duplicated), with Verify again and Remove account per row, saved the moment it is done. Each account uses its own token, separate from the platform token above it; the token is stored server-side only, never appears in a response, is not part of the configuration export, and is deleted by a factory reset — while repositories already added to a dock are kept
- Import from an account: the repositories page and every dock page gain an "Import from account" button that adds the starred or watched repositories of an account to a dock. The chosen list is fetched from the platform on demand only — at most 100 pages within a 60-second budget, and a fetch that fails keeps the previous snapshot. Every row carries its state against the chosen dock (Not in library, In this dock, In another dock, In no dock), and the rows an import would add are ticked by default. "Add selected to dock" adds the ticked rows; "Add all to dock" reads the whole list and takes every row that can be added — whatever the search and the view say, and never a repository that sits in another dock. The rows run through a queue a few requests at a time, with per-row results, Stop and Retry failed; a run ends when the page is left or the dialog is closed, so a large import needs the page kept open. Default sync items are created on the repository's default branch as the platform reports it, instead of always `main`; RepoHarbor's own rate limit — 120 requests per 60 seconds per client that is not on the same machine — pauses the queue for 60 seconds instead of failing it. A one-stop guided tour introduces the button on the repositories page
- Filter by an account: the repositories page can narrow its table to the saved starred or watched list of an account — a filter row above the table picks the account and the list (a never-fetched list says so and offers "Fetch now"), the choice lives in the URL so it survives a refresh and travels in a shared link, and when the filters empty the table the empty state names the cause and offers "Clear filters", which clears every filter of the page at once

- Storage statistics: the "Disk usage" card of the Overview tab shows a line under its legend — "Program data is on another disk: {size}" — when the program data (the data directory) lies on a disk that holds neither a dock nor the sync cache; the disk-usage interface reports no capacity for such a disk, so no donut exists for it, and the card used to say nothing about where the program data shown on its KPI card lives

### Changed

- Dock bar: the grace window that keeps the bar on screen after a repository drop that moved nothing (a miss, a failure, a cancellation or a locked target dock) is shortened from five seconds to two, so the floated bar no longer sits at the bottom for what reads as too long before it leaves; the mechanism is unchanged — the bar still lingers so the drop can be retried, a new drop still restarts the window, and the landing confirmation and the holds for dialogs waiting for an answer keep their own timing
- Storage statistics: the "Data disk free" KPI card turns warning-coloured as soon as one disk that holds a dock has less free space than the disk space threshold from Settings (or 90% of it is used when no threshold is set) — the test its donut already applied; the card used to judge the used share of every dock disk summed, so a nearly full disk passed unnoticed next to an empty one
- Storage statistics: in the colour key of the "Legend & definitions" popover, the dot that stands for the RepoHarbor total is labelled "RepoHarbor usage" — the label of its KPI card and the quantity the primary colour marks across the page — instead of "Disk Usage", the name of the total trend curve that reads like the title of the disk usage card
- Tests: the growth option of the storage ranking endpoint (`GET /api/stats/storage-top-repos` with `with_growth=true`) gains two server cases — a snapshot row dated exactly three days before a window's nominal start is adopted as its baseline (the lower edge of the baseline slack, of which only the row one day earlier was covered), and `limit=1` together with `with_growth=true` answers one row that still carries its growth (the limit cases covered only the upper cap)
- Documentation: the shared-frontend-layer design record (`docs/comet/specs/shared-frontend-layer/spec.md`) marks the coloured left border of the Source and Release cards as a historical note — it was implemented in `02f3c16f` and removed with the rebuild of the storage page (`3a0ca94e`) — and its "Card visual consistency" scenario now states that the two are told apart by their category colours taken by key from the `useChartTheme` mapping; the spec no longer describes a design the code dropped or a colour taken by palette index

### Fixed

- Sync progress column: the progress readout no longer makes the column jitter while a sync runs — the `label percent% (current/total)` text used to change width on every event (digit-count growth in the counters, phase-label switches, proportional digit glyphs), and because the progress bar is flex-sized the bar edge tracked every change and the table column re-flowed; the readout now uses tabular digits with a reserved width and right-anchored alignment so the text block keeps a constant width, and the backoff countdown and phase label get the same treatment so the state cell stops shifting its siblings
- Failure toast attribution: sync failure toasts now carry the item name the same way success toasts already do — a `toastErrorItem` helper reuses the error-mapping machinery with a `{name}: Sync failed` label, the manual-sync paths (event errors, catches, polling terminals) and the confirm/checksum/release callback chains resolve the name through the same resolver chain as the success side (falling back to the item-scope name and degrading to the anonymous form when nothing resolves), and the rest-polling terminal failure names the item as well
- Failure messages: the five sync-park categories (license type change, mass deletion, checksum mismatch, source unavailable, settings parse) map to their own bilingual warning copy instead of the generic request-failed shell, and license types render localized — Unknown reads as the localized unknown label, the removal marker as removed, and SPDX identifiers stay as proper nouns — so a parked license change now reads like `license type changed — confirmation required (license type changed: MIT → removed (LICENSE))` instead of `sync failed: request failed. (license type changed from Unknown to Unknown (LICENSE))`
- Sync failure toasts: parked preview events (license and mass-deletion checks) no longer masquerade as sync failures — the error field U4b added to awaiting-confirmation events bypassed the U4a confirmation dialog entirely, so every preview-detected exception surfaced as a raw `sync failed` toast with the raw English detail instead of the attributed confirmation flow; a task-failure gate (an error present and a status that is neither success nor parked) now routes parked events into the confirm dialog and the batch attribution path, the two-phase auto-execute no longer ignores the parked status (it hands the event to the completion callback instead of executing), and the RepositoryView callback distinguishes failure, parked and success; cancelled and partial-release events keep their success-path behaviour (pinned by null-semantics regression tests) and legacy no-status error events behave exactly as before
- License change detection: a deleted license file now reports the previous license type and a removal marker (`license file removed (previously MIT)`) instead of the meaningless `Unknown to Unknown` that used to reach failure toasts; `identify_license` reads SPDX `License-Identifier` headers first (unmapped identifiers stay Unknown instead of falling into body heuristics — `BSL-1.0` no longer reads as MIT from the word "usage"), the bare `mpl` substring match that flagged any text containing "example" is gone, six more license file-name variants are recognised, and an unreadable license file during a modify check degrades to Unknown instead of silently skipping the whole detection

- Embedded frontend: the embedded index.html is now served with `Cache-Control: no-store` and the hashed static assets of `frontend/dist` with `Cache-Control: public, max-age=31536000, immutable` — index.html previously carried no caching header at all, so a browser could heuristically cache it and still load the old frontend on a refresh after the server had been updated; the shell is now refetched on every page load, which always references the current hashed bundles, while those bundles — their file names change whenever their content does — are marked safe to cache for a year
- Dock bar: the bottom dock bar no longer appears on every page by default — a fresh install or a browser that had never set the preference treated "no saved value" as "on", so the bar sat permanently at the bottom of every tab; it now stays hidden and floats only while a repository is being dragged, remaining up until the drop has landed and its migration has finished; users who want it permanent can turn on the "Show bottom dock bar" switch in Settings or pin it on the floated bar, and a browser that already saved an explicit choice, on or off, keeps that choice
- Storage statistics cache: the usage of the data disk is no longer cached as 0 bytes when it cannot be measured — the read behind `get_disk_usage` had no guard, so a blocking task that panicked or was cancelled, or a capacity query that failed (a disk that is not mounted reports zeros), stored a total, used and available space of 0 in the statistics cache, which the storage page read as a disk without space; the failure is now logged as an error with structured fields and that round of the cache update is skipped, so the previous row keeps its figures — the guard the program-data and cache sizes already had
- Notifications: the "View Details" action of the notification that reports an aborted disk scan (the `sync_failed` event of the pseudo item `snapshot`) opens the storage statistics page instead of the task list, where no task row exists for that item; the failure notifications of sync items keep the task list as their destination
- Storage statistics: a disk scan that the service aborts is reported as "Scan aborted", with the service's text as the second line, instead of "Disk scan failed" with a reason — an abort is not a failure of what the scan found; "Snapshot trigger failed" stays reserved for a scan request that the service rejected

## [1.5.0] - 2026-12-17

### Added

- Storage statistics: "Scan Disk" reports its progress file by file, and a scan survives a reload of the page — while a scan runs, the block under the page header names the dock being walked, the files and bytes scanned so far and the current path, next to a percent and an estimated time remaining whenever the previous snapshot gives a total to measure against (a first scan has none, so its counts sit over an indeterminate bar, and the waiting phase before the walk says that running sync tasks are being waited for); every ended scan — clean, finished with unreadable locations, or failed — refreshes the page data, a scan finished with unreadable locations raises a dismissable warning naming their count, and a failed scan raises a dismissable error naming the reason with a Retry entry, a scan the service aborts included, which no longer leaves the button disabled until the page is reloaded; opening or reloading the page while a scan runs (the midnight collection included) joins it through the read-only scan status endpoint and shows the same block without a click, and the block is read back the same way after the event stream reconnects
- Disk scan progress: a disk scan (`POST /api/stats/storage-snapshot`, the collection after startup and the one at UTC midnight) now reports file-level progress on the global event stream — `operation_progress` events that carry the task id of the 202 response and a `scan` object with the files and bytes counted so far, the current dock, the position relative to the dock folder and the entries that could not be read, at most four per second between the phase and dock boundaries — and ends with an `operation_completed` event whose `summary` holds the counts, the duration and, for a failed scan, the reason (`list_docks_failed`, `walk_failed` or `aborted`); the new read-only `GET /api/stats/storage-snapshot` returns the same record from memory (`{ "state": "idle" }`, the running scan, or the outcome of the last one), so a page opened or reconnected in the middle of a scan shows it without a replay of the event stream; entries that cannot be read are counted and reported with a warning that the sizes may be understated instead of being dropped silently, while a dock folder that cannot be read at all (missing, not listable, on a disk that is not mounted) fails the scan and writes nothing, like a failed measurement; the dock-level `sync_progress` / `sync_completed` events and the `sync_failed` of an aborted round are unchanged
- Per-repository daily storage snapshot: a new `repo_storage_snapshots` table records, for every UTC day on which RepoHarbor runs, one row per repository-and-dock combination holding the summed `storage_size` of the combination's sync items — the same figure the storage ranking shows — split into source and release parts; every round of the statistics cache task (the first one five seconds after startup, then every 30 minutes) and every disk snapshot (the "scan disk" button, the midnight collection) replaces the current day's rows, so each combination keeps exactly one up-to-date row, a combination whose sync items were all removed or moved away disappears from the day, and rows older than 90 days are deleted; a failed write is logged as a warning and the day keeps its previous rows. The table backs the `with_growth` option of `GET /api/stats/storage-top-repos` (the per-repository growth ranking)
- Repository ranking by growth: the "Top Repositories" card of the storage statistics page gains a three-way switch in its title row ("Total size", the default and unchanged view; "7-day growth"; "30-day growth") that ranks every repository-and-dock row by the change of its sync-item usage against the snapshot N days ago — served by the new optional `with_growth` query parameter of `GET /api/stats/storage-top-repos`, which adds a `growth` object (`7d` and `30d`, each with the signed `delta`, `rate_pct`, `from_date`, `to_date` and `calendar_days`, or `null` without enough data) to every row while the ranking stays a single request and the response is unchanged without the parameter; under a growth metric the rows are ordered by increment with shrunken repositories drawn as hatched bars in the same colour (the signed number carries the direction), each row shows the signed increment and the growth rate instead of the share, the View All table lists repository, increment, growth rate and total size, the per-dock drill-down gains an "Increment" column, a window shorter than N days is marked "({days} day(s))", the summary line reads "Net {size} · {count} repos with data · through {date}", and the legend explains the growth ranking; until two days of per-repository snapshots exist the card explains "Per-repository snapshots are recorded while RepoHarbor is running. Increments appear once two days of snapshots exist." with every row marked "Not enough data"; a platform filter still only hides rows, and a disk scan or a refresh updates the increments together with the totals

### Changed

- Test infrastructure: on Windows, vitest is capped at 4 workers by default (`maxWorkers` in `frontend/vitest.config.ts`, overridable with `VITEST_MAX_WORKERS`) so the heavy UI test files stop hitting the 5000 ms test timeout when the machine is under load, and the `TaskCompleted` wait in the server async task manager end-to-end test (`test_manual_source_sync_e2e`) is raised from 10 s to 30 s; Linux and CI behaviour and all runtime behaviour are unchanged
- Storage statistics charts: the category colours are fixed per category instead of following the position in a chart — source stays teal, release becomes brown, cache peacock blue, program data rose and other files slate, each with a light and a dark value that all reach the 3:1 graphic-contrast minimum on the card background (in the light theme the old cache, program data and other files colours fell below it, down to 1.76:1); the dock usage total, the file count and the 30-day sparkline now use the primary colour that already marks "RepoHarbor usage" on the page, the sync-item count takes the neutral secondary text colour and the anomaly points keep the warning colour; the usage breakdown donut, the size and count trend charts and the sparkline take every colour from this one mapping, so the same category has the same colour in every chart and the colours no longer shift when a part is missing from the donut
- Documentation: the frontend specs describe the category colour palette the storage charts use — `openspec/specs/web-ui/spec.md` replaces its requirement that charts use the Okabe-Ito colour-blind-safe palette (a requirement the code had not followed since the chart palette was derived from the primary colour) with the category palette (source, release, cache, program data and other files, each with a light and a dark value, taken by category key from the `useChartTheme` mapping and never by position; the RepoHarbor total in the primary colour and the anomaly points in the warning colour), and the shared-frontend-layer design record (`docs/comet/specs/shared-frontend-layer/spec.md`) corrects its record that the first palette colour is the primary colour `#5e6ad2` — it has been the teal `#0d9488` / `#0fb89f` since 2026-09-24
- Storage statistics: the "Legend & definitions" popover of the storage page opens with a colour key — one dot per chart role (source, release, cache, program data, other files, the dock usage total and the anomaly points), each followed by its label, so every colour the storage charts use can be looked up in one place; the dots take their colours from the same category mapping as the charts, so they match the charts in the light and in the dark theme

### Fixed

- Frontend build: the bundler moves from vite 8 (rolldown 1.5) back to vite 7 (rollup) because the vite 8 bundle rendered a blank page — every `@mui/material` and `@mui/icons-material` import resolved to a module namespace object instead of its component, so React failed with error #130 on the first render of `ConnectionBanner`; the chunk groups move from `rolldownOptions.codeSplitting` to `rollupOptions.output.manualChunks` with the same three vendor chunks

- Storage statistics: "Scan Disk" no longer stays stuck on "Scanning..." with a progress bar that never moves — the page read the scan's progress and completion fields from the top level of the event-stream message while the server sends them inside the event's `data` object, so no scan event ever matched, the button was never released and the data were not re-fetched when a scan finished; the page now reads both events from the envelope (the progress bar follows the docks one by one, and the completion releases the button and refreshes the data) and its event-stream subscription no longer reconnects on every render. The factory-reset dialog of the Settings page had the same defect and is fixed the same way: it now follows the steps of the reset, starts the reconnect countdown once the reset completes, and reports the error while staying usable when the reset fails
- Storage snapshot: a failed dock size enumeration is no longer stored as 0 bytes — when the background enumeration of a dock panicked or was cancelled, the scan used to carry on and record 0 files and 0 bytes for that dock and in the global total, which drew a false "usage dropped to zero" in the 30-day trend; the failure is now logged with the dock id and that round stops before any row is written (every dock is measured first), so the previous snapshot stays as it was, and the storage page is notified: the scan button is released and the failure is reported instead of staying on "Scanning..." until the page is reloaded; the program-data and cache sizes of the statistics cache get the same guard and keep their previous values when their measurement fails
- Daily disk snapshot: a day now gets its `storage_snapshots` rows even when RepoHarbor was not running at UTC midnight — thirty seconds after startup the snapshot task records the current day whenever the newest stored snapshot predates it, whereas before it did so only when the table was empty (an installation used only during working hours never gained a daily trend point); after a startup collection the task continues at the next UTC midnight and every 24 hours thereafter (a fresh installation used to start its 24-hour cycle at startup time)

## [1.4.0] - 2026-12-16

### Changed

- sysinfo: the workspace declaration rises from "0.32" to "0.38" (locked 0.32.1 → 0.38.4), catching up six minors in one move — a 0.x cross-minor jump reviewed as a major-version change per the dependency policy; every breaking-candidate item in the 0.33–0.38 changelogs is checked against the crate's two call sites and none hits them: the load monitor's `System::new` / `refresh_cpu_usage` / `refresh_memory` / `global_cpu_usage` / `total_memory` / `used_memory` and the drive listing's `Disks::new_with_refreshed_list` / `list` / `mount_point` / `name` / `available_space` all survive unchanged (0.33 renamed the `Disks::refresh_list` member but not the constructor, and `Disks::list` is only removed in 0.40), so the upgrade lands with zero source changes; the lockfile slims by nine packages (rayon, crossbeam-deque, crossbeam-epoch and the windows 0.57 family leave because sysinfo's `multithread` feature is off by default since 0.34; objc2-io-kit joins for the macOS target), the MSRV 1.88 that sysinfo requires since 0.37 sits well below the pinned 1.97.0 toolchain, and under 0.38.4 the workspace builds clean and the load-monitor tests pass
- Guided tours: the driver.js dependency is re-pinned from 1.4.0 to 1.14.0 (still an exact pin, no caret). All ten `driver()` options the provider passes, the nine `PopoverDOM` fields `paintPopover` styles and the popover DOM classes the arrow and footer-button CSS overrides target (`driver-popover-prev-btn`, `driver-popover-next-btn`, `driver-popover-arrow-side-*`) are unchanged in 1.14.0, so the tour code ships with zero production changes: the only edit is in the tour tests, whose `onPopoverRender` invocation now passes the `index` field the 1.14.0 hook options require. Runtime smoke against 1.14.0 confirms the popover still matches the overrides (the new `driver-popover-footer-btn` class rides alongside the old button classes), the arrow keeps its triangle through the popover-background custom property, and the popover now focuses the Next button, so pressing Enter advances the tour instead of closing it
- Docs curation: the ten internal analysis documents under `docs/internal/analysis/` are distilled into a single English product-decisions summary (`docs/analysis/product-decisions-summary.md` — product positioning, the D1–D5 value assessment framework, the dock/release/sync-item UX decision log, change splitting with cross-analysis, the three VOC verdicts including the runtime feature-flag plan and its architecture adjustment, progress perception, and the release-sync closeout) and removed from the repository, with verbatim copies archived out-of-repo; the twelve live links that pointed at the drafts (settings, design-philosophy, architecture, roadmap overview and value-assessment, contributing — each in both languages) now point at the summary or its section anchors, and the CI clauses in `versioning.md`, `versioning.zh-CN.md` and `RELEASING.md` move from "platform unconfirmed, conditional" to "CI runs on GitHub Actions, unconditional"
- Storage statistics overview: the Overview tab is rebuilt chart-first in response to the feedback that the page showed three text-heavy cards — it now opens with eight KPI cards (data disk free, warning-coloured past the disk-space threshold; RepoHarbor usage; 7-day growth; days until full; the reclaimable cache with a clear-cache entry; sync-item usage; program data; repositories · sync items), followed by three charts (a usage donut per dock disk plus a smaller one for a separate cache disk, a RepoHarbor usage breakdown donut, and a 30-day trend sparkline whose line bridges the days without a snapshot) and a detail row (the ten largest repositories as horizontal bars with a View All table, a platform distribution donut whose legend filters the ranking, and a dock list that opens the per-dock drill-down); explanatory copy moved into tooltips and the legend popover, the data-collection time sits beside the tabs, the tour anchors and the `dock_repository` drill-down are unchanged, and the disk rows, secondary rows and ranking table components plus the 21 storage copy keys only they used were removed
- Storage trend panel: the daily detail is collapsed by default behind an "Expand" / "Collapse" button and, once expanded, lists only the days that have a snapshot (no more "No snapshot" rows) in four columns — date, storage size, signed growth against the previous snapshot (a dash on the first day) and file count; the growth rate, file growth and status columns are removed because anomaly days are already marked on the chart and reachable through the hint links, which now open the detail themselves
- Storage trend panel: the size and count trend lines (and their areas) no longer break on days without a snapshot — recharts `connectNulls` bridges each gap to the next day that has data, the hollow axis ticks that used to mark those days are gone (the single "No snapshot for N day(s) in this range" note under both charts remains the only gap indicator), and the anomaly hints under the size chart are capped at three, with a "View All" / "Collapse" toggle when there are more
- Frontend test toolchain: the strongly-coupled trio is upgraded in one move — vitest `^2.1.0` → `^5.1.0` (5.1.2 locked), vite `^5.4.11` → `^8.4.0` (8.4.4 locked) and jsdom `^25.0.0` → `^31.0.0` (31.3.0 locked), with @vitejs/plugin-react `^4.3.4` → `^6.3.0` (6.3.1 locked) and the `engines.node` floor raised from `>=20` to `>=22.12` (vitest 5 requires Node ≥22.12 and a Vite ≥6.4 peer); the `manualChunks` object form that vite 8 removed is migrated to the equivalent `build.rolldownOptions.output.codeSplitting` groups so the three vendor chunks (vendor-mui, vendor-recharts, vendor-react) keep their split, the shared test setup imports `@testing-library/jest-dom/vitest` because vitest 5 dropped the global-jest type bridge the root entry's matcher types relied on, and the StatCard grid-track expectations read `minmax(0px, 1fr)` because jsdom 31's rewritten CSS engine serializes zero-length tracks with their unit

- Toolchain: the Rust toolchain pin rises from 1.94.0 to 1.97.0 (`rust-toolchain.toml` plus the five `dtolnay/rust-toolchain@` steps in `ci.yml` and `build-release.yml`) and the CI/release Node runtime from 20 to 22 (the four `setup-node` `node-version` steps — `frontend/package.json` engines stay with the frontend work), so local rustup, CI and release builds compile with the same compiler and the CI Node runtime sits on the LTS that satisfies the vitest 5 Node >= 22.12 floor ahead of the frontend test-runner upgrade; `Cargo.lock` is byte-identical (a toolchain pin moves no dependency graph), the edition stays 2021 and rustfmt 1.97 reformats nothing, and under 1.97.0 fmt, clippy and the full workspace test suite all pass — five minimal rewrites (one `clippy::question_mark` in core platform detection, one `clippy::collapsible_match` in the server event bridge, three `clippy::unnecessary_sort_by` sort-key rewrites) bring the new clippy to zero warnings under `-D warnings`
- Storage statistics page follow-ups: the storage statistics tour is offered once more (its version goes from 2 to 3) because the copy of its second and third stop now describes the chart-first overview, and the five storage trend copy keys that lost their last reader when the trend panel was reworked (`storageTrendGrowthRate`, `storageTrendStatus`, `storageTrendNoSnapshot`, `storageTrendAnomaly`, `storageTrendNormal`) are removed from the English and the Chinese strings alike
- Documentation: the storage dashboard E2E test cases (`docs/integration-tests/storage-dashboard-redesign/e2e-test-cases.md`) describe the page as it now ships — eight KPI cards, three charts, the ranking bars with their View All table, the platform donut with a filtering legend, the dock list, the collapsed four-column daily detail and the version 3 tour — instead of the earlier disk rows, secondary rows and five-row ranking table

- Rust dependencies: `cargo update` refreshes the lockfile within every declared range — 164 entries updated, 46 added and 56 removed (520 packages, down from 530), with no manifest changes and the 16 cross-version holds (axum, tower-http, reqwest, dirs, keyring, sysinfo, sha2 0.10, socket2, tray-icon, winreg, rand 0.8, the toml trio, thiserror 1.0, windows-sys 0.61) still held; four transitive major bumps ride in through upstream semver-compatible releases, each traced to its declaring chain — arrow 58→60 (sea-orm 2.0.4 pulls sea-orm-arrow 2.0.0-rc.5, which declares arrow ^60), zbus 5→6 (notify-rust 4.19 declares zbus ^6), r-efi 6→7 (getrandom 0.4.4 declares r-efi ^7) and idna 0.5→1.1 (url 2.5.9) — and the Linux/Unix-target moves (zbus 6, nix 0.32) are exercised by the CI multi-OS matrix rather than the local Windows gate; under the 1.97.0 toolchain the refreshed graph builds and checks with zero warnings and zero deprecations, the core test suite passes, and `cargo audit` reports zero vulnerabilities
- thiserror: the workspace declaration rises from "1" to "2" — crates/core is the sole direct consumer and its four derive sites (ConfigError, SyncError, DbError and TaskError, including the `#[error(transparent)]` variant and the trailing format-argument form on the struct-variant ApiRateLimit) compile unchanged, all four documented thiserror 2.0 breaking changes having been checked absent from this codebase beforehand; the lockfile now binds the workspace to thiserror 2.0.21 (the repoharbor-core edge reads `thiserror 2.0.21`), while a 1.0.69 node survives only for Linux/Redox-target transitives that still declare ^1 (glib and cairo-rs on the tray-icon chain, redox_users 0.4) — lifting those is outside this wave's approved scope, so the multi-version coexistence count the dependency report tracks stays at 43

### Fixed

- Storage overview: the 30-day trend sparkline shows "Failed to load trend data" when the trend request fails; it used to fall back to "No trend data available", which now remains reserved for a request that succeeds without a single snapshot
- Storage trend panel: clicking the same anomaly hint twice scrolls to the daily detail row both times — the second click used to do nothing and left a pending scroll that fired later, when the detail was collapsed and expanded again
- Storage trend panel: the "View All" / "Collapse" toggle of the anomaly hints and the "Expand" / "Collapse" toggle of the daily detail carry `aria-controls` pointing at the region each one expands
### Security

- Frontend `npm audit`: the toolchain refresh plus in-range transitive updates (`@typescript-eslint` to 8.76.0, `cross-spawn` to 7.1.2, `minimatch` to 11.0.13, `semver` to 6.3.2) cuts the dev-dependency advisory count from 17 (3 critical / 4 high / 10 moderate, measured 2026-12-15) to 2 known residuals — react-router (high, transitive) and react-router-dom (moderate, direct) — whose fix react-router-dom@7.18.7 is a cross-major 6→7 upgrade outside this wave's approved scope; the CI `npm audit --audit-level=high` step therefore stays red until a later wave decides that upgrade

## [1.3.0] - 2026-12-15

### Added

- Dependency governance: a bilingual upgrade-guardrail policy (`docs/contributing/dependency-policy.md` + `.zh-CN.md`) and `scripts/deps-report.sh`, an offline-first dependency analyzer — Rust workspace and member declarations, dead workspace declarations, Cargo.lock multi-version drift, and the npm lock table with exact-pin detection, plus best-effort read-only online probes (crates.io latest versions, npm audit) with a 120-second budget, a three-failure circuit breaker and graceful degradation; the exit code is 0 whenever a report is produced, because the analyzer is a gate-free report, not a CI gate — and a new weekly CI job (`.github/workflows/deps-report-weekly.yml`, Monday 03:00 UTC plus manual dispatch) archives the human and JSON reports as 90-day artifacts
- Release and versioning protocol for autonomous agent releases (T4): `docs/contributing/versioning.md` (+ `.zh-CN.md`) turns the former absolute "coding agents must not bump versions" ban into protocol-gated authorization — six no-release red lines checked cheapest-first with the `check.sh` gate re-run at release time, MAJOR/MINOR/PATCH derivation from the bilingual `[Unreleased]` entries (Removed is not automatically MAJOR), the 15 explicit version-bearing positions plus the reverse-grep hidden-position sweep, and a two-level post-release verification (local mechanical checks unconditional, CI-platform checks conditional); the three conflicting clauses in `RELEASING.md` and the contributing guides are rewritten accordingly, `RELEASING.md` is aligned with the v1.2.0 release practice (pre-release gate, bilingual CHANGELOGs, the eight-file commit list, `chore(releases):` commit subject, annotated tag, split pushes), and `scripts/release-bump.mjs` lands the 15-position bump as a repository tool — fail-fast once semantics, three `Cargo.lock` workspace entries, `--dry-run` preview and a jq-free `--verify` (hidden fallback positions reported as warnings)

### Changed

- `scripts/check.sh` rejects invalid invocations — more than one argument, `--frontend-only` combined with `--rust-only`, or an unknown argument — by printing the usage to stderr and exiting 2 (previously extra arguments were silently ignored); the step order, commands and output format are unchanged. A new `.gitattributes` keeps every `*.sh` script LF-ended in any clone, whatever the Windows line-ending settings are

### Removed

- Dock edits no longer write the dock's `path_size`/`path_files_count` columns after a root path change: storage statistics read the disk-scan snapshot since v1.2.0, so the write had no reader left. The unused `DockRepository::update_path_size` method is removed with it; the columns themselves stay in the schema
- Storage statistics copy closeout (storage dashboard redesign review): in Chinese, the four strings that still called the ranking "repository ranking" — the hint under the platform chips, the second step of the storage feature tour, the ranking's load error and its empty-state hint — now use the same word as the card title ("Top Repositories"); the English copy is unchanged, and 17 copy keys that no code referenced any more were removed from both languages: 14 storage / disk-usage keys (the old platform tab, the key-stat and disk-usage card labels, the old top-repositories list controls, the old platform-chart hint and two trend-panel labels, such as `storageTabPlatform` and `diskUsageTitle`) plus the `sourceCount`, `releaseCount` and `scannedAt` labels

- Storage trend panel: the "No snapshot for N day(s) in this range" note is now shown once, below the row that holds both trend charts, instead of being repeated under each chart (both charts share the same snapshot gaps)
- The `cron = "0.12"` workspace dependency declaration is removed: no workspace member referenced it (`crates/core`, `crates/server` and `scripts` all lack `cron = { workspace = true }`) and it never resolved into `Cargo.lock`, so the declaration was dead; the many `pub cron: String` model fields hold cron-expression strings and are unrelated to the crate
### Fixed

- An unknown `language` value in the settings (for example `zh-CN`) no longer takes the whole page down: `getTranslator` falls back to English for a language it does not know, and the config context maps a settings or persisted language value onto the three values the app knows — values starting with `zh` / `en` follow that language, anything else follows the system language (`auto`); `en` / `zh` / `auto` keep their behavior
- The error fallback page no longer depends on the router or the config context: it used to call `useNavigate()`, which throws outside a `<Router>`, so every error caught by the root boundary in `main.tsx` (the one wrapping the providers) turned into a blank page instead of the fallback; the fallback now renders on its own (English copy when no config context exists), "Go Home" returns to the root route by setting the hash to `#/` (where `RootRedirect` picks the landing page from the `default_landing_page` setting, as before) and re-renders the app itself when no router is mounted or the root route is already current, a boundary inside the router still resets when the route changes, and route-level boundaries behave as before
- Manual sync triggers now give immediate row-level feedback: the optimistic "syncing" state and a preview phase are written the moment "Sync Now" is clicked — ahead of the preview POST round-trip — so the button disables, relabels ("Previewing" during the preview window, "Syncing…" once execution starts) and shows MUI's native loading spinner instead of staying clickable with no visible change until the response lands; rows on the dock center page (whose local item list the optimistic channel never wrote) join the management and repository pages in treating a live phase as busy, the state badge labels the preview window "Previewing" until the first task event arrives, a rejected or task-less preview POST rolls the row back to its click-time state, and the phase is cleared on every terminal path (SSE terminal, REST-polling fallback, release preview modal cancel and task cancel), so the phase-driven busy state can no longer outlive its flow
- Preview dialogs now show which repository they belong to: the release and source sync preview modals title themselves with the previewed item's DbItemNamer-shaped name (`owner/repo (branch)` / `owner/repo`, falling back to the branch and then the item id, branch trimmed like the backend), resolved by the three caller views through a shared `formatSyncItemName` helper so the titles match the `sync_completed` event's `item_name` character for character; the source confirm dialog's weak subtitle moved into the dialog title (same attribution, one hierarchy level up, no duplicate rendering), and a single manual sync launched while a preview modal is already pending is now rejected up front — at handleSync entry and again at the SSE handover, both reading ref mirrors of the modal slots so stale closures cannot bypass them — with an honest "a preview is already pending" toast and a failed terminal outcome instead of silently overwriting the first preview's data; the rejected preview's id stays in the backend cache for a manual re-trigger, its row is released to idle, and autoExecute batch flows (which never touch the modal slot) are unaffected
- Sync success toasts now say which item succeeded and stop piling up: all eight completion call sites (the seven SSE flows in `useSyncItemOperations` plus the REST-polling fallback in `useTaskSubscription`) attribute their toast through a shared helper — the caller view's item lookup first, the item's fallback name (`source_path` tail + branch) or the confirm slot's parked name next, the anonymous "Sync completed" key last, never an invented label — and carry the `sync-completed` group; the app's toast queue moved into a `useToastQueue` hook where same-group successes within a fixed 2000 ms window merge into the first toast's entry (id and auto-hide timer untouched, since the entry never remounts), rewriting its message to "N sync item(s) completed" from the second toast on and attaching a "View notifications" action to the notification center once merged, while errors, warnings, groupless successes (like move success) and different groups never merge, and the original five-toast cap with errors pinned on top applies to the merged stream

## [1.2.0] - 2026-12-15

### Added

- Conflict 409s now surface as friendly bilingual toasts app-wide (Wave O): the frontend consumes the site-wide `error_code` vocabulary (Wave N) — all ten conflict codes (`migration_failed` / `migrating` / `migration_in_progress` / `migration_state` / `not_migration_failed` / `sync_running` / `path_conflict` / `path_exists` / `cross_dock` / `snapshot_in_progress`) map, code-first, to their own actionable localized copy through the generic `toastError` fallback used by every non-drag flow (item create/edit/delete, dock edit, sync start, cache clear, storage actions): a running sync asks to retry shortly, a failed dock migration points to recovery from the dock page first, path conflicts suggest choosing a different path, a snapshot collection asks to wait; the raw backend message is preserved as the parenthesized detail suffix, so the friendly title and the original technical text render together — previously these conflict 409s fell back to the generic conflict copy and the raw English strings ("sync_in_progress", "Dock is in {} state…") reached Chinese-UI users as the only distinguishing detail; unknown codes and legacy codeless 409s keep the category-driven mapping unchanged, and the drag-move flow keeps its own ER-24 triage copy
- Sync exception domain polish (Wave L): the mass-deletion threshold is now a setting — `mass_deletion_threshold_percent` (percent, 1-100, default 50) flows through the settings API with range validation, the DB settings repository and config import/export exactly like `anomaly_threshold_percent`, and both detection paths — the preview exception detection and the full-sync guard — resolve the same settings-resolved value, so the confirmation surfaces and the guard can never disagree: a deletion ratio strictly above the configured threshold parks the run (the default 50 keeps the previous behavior), and a ratio between the configured and the old hardcoded value now applies or parks exactly as configured; preview-detected license type changes also render their detail — the `old → new` license type transition with the affected file — in every surface that formats sync exceptions (the single-row confirmation dialog, batch failure reasons and their toasts) instead of a bare "License Type Change" label that left nothing to inspect
- Storage: add the disk rows component showing used / total, free space, RepoHarbor usage per disk, days until full and the last 7 days growth, with dock sub-rows
- `GET /api/stats/storage-overview` gained `snapshot_taken_at` (T1): the write time of the most recent completed disk-scan snapshot (`YYYY-MM-DD HH:MM:SS` UTC, `null` when no snapshot exists), so the client can show when the displayed numbers were actually collected — previously the value surfaced as "recent snapshot" was the stats-cache refresh time (`last_snapshot_at`, whose meaning is unchanged)
- Storage: add the frontend storage metrics module (disk usage, days until full, calendar-day averages, share, freshness) and the optional `snapshot_taken_at` field
- One-shot repository check script: `./scripts/check.sh` runs fmt, frontend build/test/lint, clippy and Rust tests in a fixed order and stops at the first failure; on Windows, if `CARGO_BUILD_JOBS` is unset, the script caps cargo parallelism at 4
- List filters sync to the URL (H22, Wave K): the sync items management page, the repositories page's sync item list and the task history now keep their filters in the URL search params through the previously zero-call `useUrlState` hook — a filtered view can be shared, bookmarked and restored by back/forward or a shared link instead of being lost on refresh (all three pages previously held filters in local state, and task history only read the `filter` param once at mount without ever writing changes back); the sync items page syncs search/status/type as short `q`/`status`/`type` keys and turns the existing `repo_id`/`dock_id` deep-link keys into two-way filters (a deep link still applies on entry and still drives the globally selected repository, while picking a repository in the page filter writes it back to the URL without touching the global selection — same T18 semantics as before), the repositories page's item list uses the same `q`/`status`/`type` keys coexisting with that route's `search`/`filter`/`open` params, and task history keeps the legacy `filter` key for status (existing `/tasks?filter=…` deep links keep working) while adding `repo`/`dock`; the "all" options remove their params so URLs stay minimal, the task_id locate chip (H17a) is untouched and clearing it preserves the synced filters, typing in a search box navigates with replace semantics (the `useUrlState` update gained an optional `{ replace }` navigation option) so a query does not leave one history entry per keystroke while filter selects still push and state changes stay back-navigable, and sort orders stay local state by scope discipline
- Guided tours re-evaluate anchor readiness on demand (T21b FAIL-2 follow-up): pages whose `data-tour` anchors exist only once their data has landed — and elements that come up on their own, like the dock bar — now dispatch the new `repoharbor-tour-anchors-ready` window event; the storage statistics page dispatches it when its initial load succeeds (the page is a loading spinner, then an error alert, before that) and the dock bar dispatches it when the bar itself mounts, and the tour provider re-runs its due-tour check for the current route through the same chain a route change triggers — a due tour now starts the moment its anchors are on screen instead of waiting for the next navigation (the dock bar tour previously stayed pending while the user stayed on `/docks` with the bar visible), while tours already seen, tours turned off and the once-per-session automatic limit keep their exact semantics; the event is idempotent, so re-dispatching it merely re-runs a check that starts nothing on its own
- Storage statistics feature tour (T21b re-wired): a 4-step versioned one-time tour of `/storage-stats` — what the page covers (the cache, the program data and how they grow), the "Storage by Platform" split (click a platform to filter the Top Repositories), the "Top Repositories" ranking, and the "Overview"/"Trend" tabs whose trend view narrows with the range buttons (7 / 30 / 90 days, or all) — every step carries a target, so the tour stays pending — and unrecorded — through the page's initial data load and starts complete once the page has announced its anchors are ready, instead of a centered step burning the one-time display over the loading spinner; it appears at most once per version and re-appears automatically on its page after the Settings → General "Replay the beginner tour" entry resets the seen versions
- Dock bar feature tour (T21b): a 3-step versioned one-time feature tour of the bottom dock bar starts on `/docks` — what the bar is (hover an icon for its size and scheduler state, click to open the dock), dragging a repository onto a dock icon to move its sync items, and keeping the bar around through the "Always show this bar" button on the bar itself or the "Show bottom dock bar" setting — every step targets the bar and the tour is gated on a dock existing, so it stays pending — and unrecorded — until the bar is actually on screen instead of firing into the void; it appears at most once per version and re-appears automatically on its page after the Settings → General "Replay the beginner tour" entry resets the seen versions
- First-use guided tour (Wave C): a 6-step baseline tour on the dashboard walks new users through the four core concepts in one breath — docks (where synced files live on this machine), repositories (the Git repositories to mirror), sync items (what is synced and how often) and task history (the result of every sync) — highlighting the matching sidebar entries via `data-tour` anchors; tours appear automatically only once, when a new feature or an important update lands, and a new "Help & guidance" section in Settings → General offers a "Show guided tours automatically" switch and a "Replay the beginner tour" button; the mechanism ships with versioned tours (a tour reappears after its version is bumped), centered fallback steps and automatic skipping of steps whose target element is not on the current page (so steps pointing at the sidebar are skipped when a narrow screen collapses it)
- Task history list three-capability closeout (H17a, Wave E): running task rows gain a one-click Cancel action (stop-circle icon button calling the existing `POST /api/tasks/:id/cancel` — previously cancelling required leaving the task history page; a 404 race where the task ended between render and click shows a warning toast and refreshes the list, and the button is disabled while a cancel request is in flight); `/tasks?task_id=` from notifications, the repository drawer or the dashboard now filters the query to exactly that task (`GET /api/sync-tasks` gained a `task_id` parameter, and the page shows a "Task <id>" locate chip whose ✕ clears the parameter and reloads the full list — previously only a row that happened to be on the current page got a highlight, and a task outside the current page or filters showed a plain list with no locator and no hint); and CSV export now pages through the entire current filter (limit 20, offset increasing) up to a safety cap of 250 pages / 5000 rows — the completion toast reports the actual exported row count, hitting the cap reports the truncation honestly, and any failed page aborts the export without writing a partial CSV (previously the button exported only the 20 rows of the current page with no hint that more existed)
- Task history failed-row inline retry (H17b, Wave E): failed and interrupted task rows gain a one-click Retry action (replay icon button, busy-disabled while the lookup runs) that fetches the task's sync item (`GET /api/sync-items/:id`) and routes it through the existing sync machinery — preview then auto-execute with the standard progress toasts, and the task list refreshes through the same hook when the new task settles; recovering a failed sync previously took three hops (find the repository → open its drawer → locate the item → trigger the sync manually) and now is one click from the history row; a retry whose sync item was deleted (404) marks the row with a "Sync item deleted" hint and disables its retry button instead of leaving a dead end (the repository link alone would lead nowhere, and previously the row gave no hint at all); any other lookup failure shows an error toast
- Task history repo links deep-link into the repository drawer (ER-30 residual): clicking a row's repository name now navigates to `/repositories?search=<name>&open=drawer`, and when the search matches exactly one repository the repositories page opens that repository's drawer right away (selection goes through the same shared global state a row click uses, and the `open` parameter is dropped from the URL after opening so a back/forward navigation cannot re-trigger it) — previously the user landed on a search result list and still had to find the row and open the drawer (three hops); zero or several matches stay honest and show the filtered list for the user to pick; rows whose sync item is deleted (the H17b "Sync item deleted" dead end) render the repository name as muted plain text instead of a link, since the deep link cannot help recover an item that no longer exists
- Global repositories page batch remove-from-dock (T14): selecting repositories on `/repositories` and clicking "Remove from Dock" now opens a proposal dialog — a repository can belong to several docks, so each selected repository lists its docks as checkboxes (defaulting to all checked) with an impact summary grouped per dock ("dock: repoA, repoB") before anything executes; repositories without any dock are excluded and called out as such; removal deletes every sync item of that repository under the dock (local files are kept), and an entry whose dock name is shared by two docks or missing from the dock list is disabled to prevent removing from the wrong dock; entries with a running sync task fail into the existing batch failure list and can be retried — previously remove-from-dock existed only on the dock detail page where the dock was known
- `migration_failed` dock recovery: `POST /api/docks/:id/recover` clears the terminal migration failure state that previously locked a dock out of every edit, delete and repo addition (ER-20) — recovery keeps the stored path/naming configuration and current file layout and does not retry the failed migration; dock list rows and the dock center view show a Recover action on the failure badge behind a confirmation dialog explaining those semantics, a migrating or non-failed dock answers with `409`, and the API reference (EN/ZH) documents the endpoint
- Sync item create/edit dialog restructured into a 4-step wizard (basic info → sync content → execution policy → storage target) with fields grouped by affinity, clickable stepper labels, Enter-to-advance, and dirty-check cancel confirmation; creating an item now offers a "manual" frequency option (submits `sync_frequency: null`) and pre-fills the dock's default frequency
- Unread failure notifications surface as a global banner (FB-38): scheduler-triggered and manual sync failures shared one silent path — they landed in the notification center with no toast and no active surface, so an overnight scheduled failure stayed invisible the next morning until the user thought to open the bell; when unread error-severity notifications exist (sync_failed / auth_failed / disk_warning / quota_exceeded), a one-shot error banner now mounts next to the connection and startup banners, reports how many unread failure notifications there are, and offers a "View Notifications" button that jumps straight to the notification center; dismissing it hides only the current batch — the next new failure notification id re-opens the banner, and marking everything read clears it on its own. The banner is deliberately separate from the startup-failure banner (T12/ER-12): that one reports a failed startup data load, this one aggregates unread notifications — independent semantics, mounted side by side
- Storage: add English and Chinese UI strings for the redesigned storage dashboard blocks (disk rows, repository ranking, secondary rows, cache cleanup, trend panel)
- Storage trend: add the trend panel with a grouped toolbar, a summary row above the charts (daily average over calendar days), all available history for the All range, anomaly hints inside the chart cards with date and metric, snapshot gap markers, and a scrollable daily detail with a sticky header
- Storage: add the secondary rows under the disk rows — the disk holding the sync cache and program data (a single text row only when it differs from the dock disks, with a program-data hint and a note when program data lives on yet another disk), the reclaimable row (sync cache size with its hint, last cleanup time with the cache-retention-days hint, and a confirmed clear-cache action that reuses the settings page's `api.clearCache()` endpoint and its running/failure branches), and the platform line (an overline label with one line of text for a single platform or compact selectable filter chips for several — the selected chip filters the repository ranking)
- Storage: add the repository ranking component with the top five rows, size and share, a dock filter, in-place expand for all rows, and the per-dock drill down using the `dock_repository` grouping
- Storage: assemble the redesigned stats page from the block components — the overview tab is one two-column grid with the disk rows and the secondary rows (cache/program-data disk, reclaimable space, platform line) on the left and the repository ranking on the right, collapsing to a single column below `md`; the header keeps "Scan Disk" as its only primary action while "Refresh Data" and the data-source indicator moved into a secondary menu beside it, and the breadcrumb row duplicating the page title is removed; the per-dock drill-down entry moved to the dock sub-rows in the disk rows and the old always-empty drill-down panel is deleted; the trend tab mounts the new trend panel; and entering the page no longer duplicates the platform split, top-repos and 30-day trend requests — the shared data (stats, overview, disk usage, settings), the platform distribution and every dock's 30-day trend are fetched once per refresh cycle and passed to the blocks

### Changed

- Shutdown-guard 409s join the error-code system and migration-failure copy becomes actionable (Wave P): the `POST /api/server/pause` / `resume` shutdown guard — the last plain-text 409 in the API — now answers with the standard conflict `ErrorResponse` carrying `error_code: "server_shutting_down"` (status, message and category are unchanged; the code joins the conflict glossary in the error reference and the frontend friendly-copy vocabulary as a warning-level transient guard), and the generic conflict-code copy for `migration_failed` upgrades from a warning-level toast to an error-level one with an "Open docks" action routing to the docks center — the same recovery-first posture as the drag-move flow's triage, minus its per-dock deep link since the generic path has no dock id (the other ten conflict codes keep their warning-level, actionless mapping and the move flow itself is untouched)
- All conflict 409 responses now carry a machine-readable `error_code` (semantic classification of the conflict cause), extending the move endpoint's ER-24 groundwork site-wide: dock migration guards label `migration_failed` / `migrating` / `migration_in_progress` / `migration_state` / `not_migration_failed`, sync-running guards (item state, task-manager refusals, and the edit/delete/cancel/cache-clear/reset guards) label `sync_running`, and the remaining guards label `path_conflict`, `cross_dock` and `snapshot_in_progress` — frontends and tools can triage any 409 by its cause; every other response field, including the message, is unchanged, codeless legacy `Conflict` responses keep their exact bytes, and existing consumers are unaffected (fully backward compatible)
- Search inputs debounce their URL write-back (M2): the sync items management page and the repositories page's sync item list now hold the search box in a local value while typing — the input echoes instantly, but the `q` param (still the filter's single source of truth) is written once typing has paused for 300ms through the new `useDebouncedSearchValue` hook, so the list no longer re-renders and re-filters on every keystroke over large item sets; clearing the box (the value becoming empty) writes back immediately instead of waiting out the debounce window, external URL changes (back/forward, deep links) still re-sync the input and drop any pending write, and unmounting the view drops the pending write — the `useUrlState` hook itself and the Select filters (status/type/dock, still immediate) are untouched
- Storage statistics feature tour follows the redesigned page (storage dashboard redesign T6): the four-stop tour of `/storage-stats` keeps its stops and anchors (the tabs row, the platform line, the repository ranking, then the tabs row again) but its copy now describes what the page actually shows — how full the disk behind the docks is, which repositories take up the most space and what can be reclaimed (stop 1); the platform line, a single line for one platform and selectable chips that filter the repository ranking for several (stop 2, replacing the copy of the removed "Storage by Platform" chart); and the ranking's five rows with size and share, "View All" expanding the list in place and a click opening the repository's sync items (stop 3) — and the tour version rises from 1 to 2, so users who already saw the old tour are offered the updated one once more; the tour is additionally gated on a dock existing, because without one the page shows its full-page empty state, the platform and ranking anchors never mount, and the tour would otherwise start on the tabs anchor alone and be recorded as seen in that truncated form; 33 copy keys the redesign left unreferenced (old key-stat, source/release, cache-directory, program-data and platform-chart labels) were removed from both languages

### Fixed

- Wizard fields regrouped to match the content-selection mental model (H21): the branch field moved from the Basic Info step to the Sync Content step, so the two "what to sync" choices — branch and subdirectory — are configured together instead of being split across two steps (field state, branch-list loading and error hints move with the field; step count, order and validation are unchanged, and the edit-mode wizard picks the field up in its new place); the dock hint on the first step now states the path consequence of the choice — the storage path is determined by the selected dock and its naming strategy, previewed in later steps — and a lightweight inline preview reusing the existing path resolver shows the resolved primary path right under the dock field; the proxy field on the Execution Policy step sits under a new "Network Access" group label (it is network configuration, not scheduling policy — the sync timeout moved above the group so only the proxy belongs to it); and each sync type option gained a one-line content description under the type select (source syncs all files of the selected branch, releases sync release attachments only), so the irreversible type choice says what each type actually syncs instead of only that it cannot be changed
- Storage statistics and disk usage report honest numbers (T1): `GET /api/stats/storage` dock usage and file counts now come from the most recent disk-scan snapshot of the dock directory — a dock without a snapshot falls back to a one-time walk for that request — instead of the last finished source sync's directory size, which under-reported docks with several sync items and jumped on every sync, and a source sync no longer writes the synced item directory into the dock's `path_size`/`path_files_count`; a release sync now measures the release directory after a successful download and records it as the sync item's `storage_size` (previously never measured, so the "release usage" was always 0 B), and a failed measurement keeps the previous value and never fails the sync; `days_until_full` now divides the reported disk's free space by the growth of dock directories on that same disk over the last 30 days (at least three snapshot points), so docks on a different volume no longer mix a second disk into the formula and the value is `null` when the data is insufficient or the growth is not positive; and `GET /api/disk-usage` no longer pairs each dock with whatever measurement finished at the same position — concurrent measurements carry their dock id and are paired by it, so the capacity/used/available numbers of docks on different disks are reported under the right dock, and a dock whose measurement failed keeps zeroed defaults
- Imported sync items now link to their repositories (FB-27): config import inserted sync items with `repo_id` NULL while storing their `repo_url`, and the repository drawer task tab resolves items through `sync_items.repo_id` — items from an imported configuration were therefore invisible to every repository-filtered task query, forever; the import now links each inserted item to the git_repositories row whose url equals its repo_url (exact match — url forms that differ by a trailing slash or a .git suffix stay unlinked — the same key the runtime repository deduplication and the export side — which writes the canonical repository url into repo_url — already use; an item whose repository was not imported alongside the config keeps `repo_id` NULL and does not block the import, and a full import still wipes git_repositories before linking, so its items honestly stay unlinked), and a legacy migration (m20261214) backfills existing NULL rows through the same match — after importing a configuration, the repository drawer's task history now lists the imported items
- Creating a repository links its orphaned sync items immediately (FB-27 closeout): a full import wipes git_repositories while its items honestly keep `repo_id` NULL, and re-creating a repository with that same URL left those rows unlinked until the next import or migration ran — the repository drawer's task queries stayed blind to them in the meantime; `POST /api/repositories` now links every still-unlinked item whose `repo_url` equals the new repository's url right after the row is inserted (exact match — the same key the import-side linker, the m20261214 migration and the export side use, so url forms that differ by a trailing slash or a .git suffix still stay unlinked), and the link step is best-effort — it logs a warning and never fails the creation itself; a url that already exists still returns the existing repository without relinking
- Sync exceptions route through the confirmation dialog (U4a): mass-deletion and other preview-detected exceptions surfaced as a 6-second anonymous error toast — no repository, no counts, no way to act, and the preview (its preview_id included) was discarded, bypassing the IN-08 confirmation dialog a normal preview already uses; a single manual sync now parks the exceptions in that dialog with the item attribution, the deletion counts (deleted/total with the ratio percentage), the full change list and a risk note, and confirming executes the parked preview for real through the execute request's `force` flag — without it the mass-deletion guard aborts the confirmed execution and parks the item again instead of applying the user-approved changes; batch flows (sync-all, batch sync) keep the batch progress dialog as the single confirmation surface and settle as failures, but their reasons now lead with the item name and carry the counts; the toast copy no longer claims "sync paused" — nothing was ever paused, only that one preview was aborted — and now reads "this sync was aborted" (the unused `syncPaused` key was removed)
- Config-only moves can target an occupied path and `migration_failed` says one thing in the drag flow (H2, ER-24 review closeout): the move endpoint's existence gate rejected every move to an already-existing target path, config-only moves (`move_files: false`) included — those never touch the filesystem (no rename, no copy, no overwrite victim), so an occupied target is the legitimate pre-staged-files scenario the conflict dialog's config-only mode exists for; the gate now refuses only a move that would actually place files on the occupied path (`move_files: true`) without explicit `overwrite` consent, the item-vs-item cross-dock check keeps guarding unconditionally, and all three conflict-dialog modes (skip / config-only / overwrite) are honest answers to a `path_exists` 409 — skip keeps the item put, config-only re-points it to the pre-staged files, overwrite replaces them; the drag flow's `migration_failed` surfaces — the T18 pre-drop check and the ER-24 in-flight triage shared by the direct drop, the move-mode confirmation and the row "⋮" menu — previously split into two toasts (one naming the dock with a "Go to recovery" action, one generic without the dock name); they now share the dock-naming copy, the same "Go to recovery" action and the `/docks/:id` route, and the orphaned generic key was removed from both languages
- Drag-move 409s are triaged by their cause instead of always opening the file-conflict dialog (ER-24): the move endpoint's five 409 sources carry four different meanings, but the drag flow treated every conflict 409 as a file conflict — including a dock whose migration failed, a sync still running, or a cross-dock path overlap, none of which the skip/config-only/overwrite dialog can resolve (the T18 pre-drop check left these as TOCTOU stragglers); the move endpoint now labels its 409s with a machine-readable `error_code` (`migration_failed`, `sync_running`, `path_exists`, `cross_dock`; the add-repo-to-dock migration guard is aligned too), and the frontend triages on it — only `path_exists` (plus legacy codeless conflicts, for backend compatibility) opens the conflict dialog, a dock needing recovery raises an error toast linking straight to its dock page, and a running sync or a cross-dock overlap gets its own honest warning; the same triage covers the move-mode confirmation and the row "⋮" menu paths. The conflict dialog's overwrite mode also became real: it re-sent the identical move request while the server checked the target path unconditionally first, so overwrite and config-only retries could only ever hit the same 409 again (skip was the only honest choice) — the move endpoint now accepts `overwrite: true`, lets the task actually replace the stale target files (copy-over plus source removal; files that exist only in the target are kept), and still refuses to bypass a cross-dock conflict
- Resident tasks are restarted after a panic (T19c): the event bridge that turns task events into sync notifications, the notification persistence and the tray language relay were started with a plain `tokio::spawn`, which contains a panic but never looks at the task again — a panic therefore left the task dead and its feature stopped working until the service was restarted while the rest of the service kept running, and nothing named the dead task or started it again; the three tasks are now started through a panic supervisor that reports every panic as a structured `error` log naming the task, the attempt and the restart delay, with credentials removed from the panic message, and starts the task again one second later (a task that panics on every run therefore fails at most once per second instead of spinning); a task that ends on its own because its event channel was closed is not restarted, and every restart subscribes to the event stream afresh
- Drag migration asks how to move local files (T13): dragging a repository onto a dock migrates its sync items, but the drag flow hardcoded a config-only move — the local files of items that had them always stayed behind on the source dock, while the row "⋮" menu already offered an item-only / with-files choice; when any item to migrate carries a local path, the drop now opens a preview dialog (repository, type, branch and local path per item) with the same two-mode radio the row menu uses and asks before any request is sent, the dock bar stays on the target for as long as the dialog is open, Confirm runs the move in the chosen mode with the existing success toast and "View sync items" action, and Cancel emits an info toast without sending anything (the bar then sinks, since the user already decided against the migration); a repository whose migrating items have no local paths keeps the direct config-only move, and a 409 file conflict on the confirmed move still opens the existing conflict dialog with its skip/config-only/overwrite flow
- Rate-limit toasts count down live and startup failures stay visible (T12): a rate-limited operation used to show the parsed reset window as a static number that never moved (and the toast auto-hid long before the window elapsed, since the default warning timeout is five seconds); toasts now carry the parsed reset seconds through to rendering and append a live second-by-second countdown that dismisses the toast when it reaches zero, stretching the toast's lifetime to the full wait so the number the user sees is always the real remaining time (toasts without a rate-limit window render exactly as before, and no retry is auto-fired); a failed startup data load was wired to a transient toast that could never actually trigger (the error path was unreachable, so the UI just sat silently empty) — it now raises a persistent error banner beside the connection banner with the failure summary and a retry button that re-runs the startup load (busy while it runs, banner clears on success), and closing the banner hides only the current failure: the next failure brings it back
- Sync outcome events now match the task records (T19): a user-cancelled sync is no longer counted or reported as a failure — it is announced with its own `sync_cancelled` event and raises no error notification; a release sync that parks on a checksum conflict sends `sync_awaiting` when the task enters `awaiting_confirmation`, and once the user decides or dismisses the parked task an event that matches its final status follows (keep-existing / skip-mismatched with local files kept → an item-level `sync_partial` carrying the parked task's `task_id` and `item_id`; overwrite → reported with the real outcome of the run that applied the decision; dismissed → `sync_cancelled`); dock batch notifications count only real successes and failures — awaiting, partial, cancelled and interrupted tasks are neither — so the reported success and failure counts are factual; and a worker panic now marks its task as failed with a generic reason, resets the sync item so it can be synced again immediately, and emits the terminal event that settles the task
- Dock drop landing feedback (T18): releasing a repository over the dock bar now confirms the landing first — the target dock icon stays highlighted with a 300 ms landing pulse that is never cut short when the request settles faster, the bar shows "Moving sync items to <dock>…" only while the request runs, and the bar stays on screen until the migration has settled and its result toast is up, instead of sinking the moment the pointer was released; a drop that misses, fails or is cancelled keeps the bar for a 5-second grace window so it can be retried, a release on the gaps between icons says to aim at a dock icon (the bar tints while the drag hovers those gaps), a failed move offers a "Go to dock" action, and a drop onto a dock locked by a failed migration is triaged before any request with a "Go to recovery" action instead of opening the file-conflict dialog; the success toast's "View sync items" action opens the sync-items page filtered by that dock through a new `dock_id` URL parameter (a page-level dock filter only — the globally selected repository is untouched); while the bar is on screen only because of a drag it offers a pin button that makes it persistent, the one-time prompt says the bar can stay visible and where that is changed and its button reads "Always show" instead of "Try", the repository drag handle tooltip describes moving sync items instead of sorting, and dock icons keep at least 4 px of painted clearance from their neighbours while magnified (drop-target outline and landing ring included)
- Polling fallback no longer shows states that are not true (T19): when more tasks lose their event stream than there are polling slots, the extra tasks used to get a "using fallback polling" notice while nothing polled them, so their sync items stayed "syncing" until the page was reloaded — such a task now queues for a slot (retrying every 3 seconds for up to a minute) and is polled once one frees up; if none does, tracking of that task stops: its active-task and progress state is cleared, the sync item state is reset and the list re-read from the service, and a warning says so ("Stopped tracking this task. Check Task History for its progress.") with a button that opens the task in task history; cancelling a queued task (or stopping all tasks) removes it from the queue at once. The same refresh and reset now also happen when polling reaches its limit without seeing a terminal state (previously the item kept its stale state) and when the service no longer knows the task; a missing task is recognised by HTTP status 404 instead of by an error message that happens to contain "404", so a 5xx or network error quoting 404 is retried instead. The post-reload polling recovery keeps following a task through network errors and drops it only after three consecutive failed reads (previously the first failure removed the task from tracking); a 404 still stops it at once and removes the task from tracking, and because a missing task is not a polling failure it no longer raises the "Task status polling failed" banner (previously any error, a 404 included, could raise it)
- Global state refresh on sync task completion (T17): settled sync events (`sync_completed` / `sync_failed` / `sync_partial` / `sync_awaiting` / `sync_cancelled`) now feed a throttled refresh bus that coalesces a burst of terminal events into one trailing flush and refreshes the repository list, the sync items and the sidebar running-task badge — previously a sync started from the sync-items page still left the repository page showing "Not Synced" until the page was manually reloaded, and the repository view now also refetches the repository list on mount; repository drawer: the task list is re-pulled on every terminal task event, a failed history request renders a retryable "Load failed" state instead of the "no tasks" empty state, the status is shown as a localized chip with the canonical status color instead of the raw English enum value (`not_synced` gained an explicit color mapping), "Last Sync" is taken from the sync items' latest completion time and reads "Not synced" when there is none (previously the latest task's start time, hidden when there were no tasks), and saving a schedule for a repository with several sync items warns about differing frequencies and asks for a confirmation naming how many items it applies to (previously a silent bulk overwrite); user-cancelled syncs are listed in the notification center as informational "Cancelled" notices instead of failures (both live and after a reload) and no longer raise the unread badge; notification actions such as "View Details" now navigate to their target page instead of only closing the drawer, and task notifications link to `/tasks` with the `task_id` pre-selected; the post-reload polling recovery treats `awaiting_confirmation` and `partial` as terminal through a terminal-state table shared with the task subscription, so a parked awaiting-confirmation task stops the restored poller after one observation
- Dock bar becomes the primary dock surface (T15): it stays pinned at the bottom by default and always appears while dragging a repository even when the setting is off (previously the drag surface was gated behind a preference), the sidebar is now pure navigation — its embedded dock list, dock context menu and delete-dock dialog were removed in favor of the `/docks` page and the bottom dock bar (sidebar-only dock-list i18n keys dropped), the settings toggle was reworded to "Show bottom dock bar" with a help text describing the new behavior, and touch devices can start drags with a 250ms long-press (5px movement tolerance)
- Dock default frequency is validated on write: `POST`/`PATCH /api/docks` now reject an unparseable non-empty `default_sync_frequency` with `400` instead of accepting it silently (an invalid default previously left every new sync item quietly manual, T2 Note-3); `null` and empty string still clear the default (= no default) and the accepted formats match the sync item level
- Task history "type" filter now actually filters: `GET /api/sync-tasks` gained a `task_type` parameter (read from the task's runtime snapshot — `sync` covers non-release items including legacy snapshots, `migrate` covers release items, unknown values return an empty list) that the existing frontend filter already sends; the manual release sync e2e test now runs against a local mock of the GitHub API instead of the real network, so it passes reliably in offline/proxied environments with stronger byte-level assertions
- Navigation terminology unified (T16): the sync-items page is now named the same everywhere (sidebar, breadcrumb and start-page selector all use the `navSyncItems` key — "Sync Items"/"同步项" — instead of the sidebar/breadcrumb showing "Sync Configurations"), the `/tasks` page is consistently "Task History"/"任务历史" (sidebar icon switched from a circular sync arrow to a distinct `HistoryOutlined` so adjacent nav icons are distinguishable, start-page selector label, shortcut help now reads "Go to Task History"/"跳转到任务历史", and the repository status popover title uses the `taskHistory` key instead of "Sync History"), the start-page selector gained the missing `sync-items` and `docks` options and now offers all six valid routes, and the settings API now accepts all six values on save and config import (the backend whitelist previously rejected sync-items and docks with a 400), shortcut help reads "Go to Dashboard"/"跳转到概览" matching the sidebar's "Dashboard"/"概览", the repository drawer "Tasks" tab gained a "Task History" tooltip keeping its short label, and the dead `navSyncConfigurations`/`navTasks` keys were removed from both languages with tests asserting their absence
- Batch syncs execute release items for real (FB-29): a batch that included release items used to route every finished release preview into the single shared preview-confirmation modal, so with N selected items N-1 previews were silently overwritten (only the last one ever executed) while the batch progress dialog already counted every item as completed — in batch mode a completed release preview now executes directly within the batch (the same auto-execute path source items already take), so the progress counts match the real terminal outcomes; an item whose preview or execution fails enters the batch failure list and can be retried; an execution that hits checksum mismatches counts the item as a failed "Awaiting Confirmation" entry and still opens the existing conflict dialog; a single-item manual release sync keeps the two-step preview-confirmation modal (zero regression)
- Checksum conflict tasks are no longer recorded as success: a release sync that finishes with unresolved checksum mismatches now parks the task in a persisted `awaiting_confirmation` state (task history shows an orange "Awaiting Confirmation" badge with its own status filter and the conflict reason as the task detail), the user's follow-up action resolves it by real outcome (overwrite → success; keep-existing/skip-mismatched with files actually preserved → `partial`), and the conflict dialog's explicit cancel now cancels the persisted task through `POST /api/tasks/:id/cancel` instead of only showing a toast; awaiting tasks never block new syncs of the same item, survive restarts untouched by orphan recovery, and `GET /api/tasks/:id/status` additionally returns `error_message`/`error_category` so the REST polling fallback can explain why a task ended

- Edit mode locks the sync item type (and repository/dock) with an explanatory hint — the type/repo/dock switch confirmations were silent no-ops because `PATCH /api/sync-items` never applied those fields; the create-mode type switch confirmation now truthfully lists the fields it resets; the destination form is reachable right after creation (the dialog stays open with a completion banner instead of closing)
- Batch operations report real outcomes and support retry: the "retry failed" button in batch progress dialogs now re-runs only the failed items (previously it just closed the dialog), batch remove/conflict-move report actual success counts with a failed-items list instead of an unconditional success toast, and batch sync settles only on task terminal events instead of counting submission as completion; deleting repositories in batch now offers an explicit opt-in checkbox for local file deletion (previously hardcoded to always delete, and a double-deletion bug in the DockCenterView confirm path was removed); storage/quota notifications link to the existing `/storage-stats` route instead of a non-existent `/storage`
- Repository page and sync item management page gained batch toolbars (sync/pause/resume/delete, batch edit and move) previously only available in dock center view, sharing a new `useBatchOperations` hook that removed ~300 lines of duplicated handlers; sync item rows gained a one-click pause/resume action and batch pause/resume no longer asks for confirmation
- Failure toasts now localize backend error categories: the previously dead `errorMapping` utility maps HTTP and SSE error categories (network/auth/rate-limit/quota/validation and friends) to bilingual messages with the original English detail preserved, rate-limit toasts show the parsed reset window, and auth failures offer a jump-to-token-settings action rendered by the existing toast component; 44 high-frequency catch sites across sync operations, settings saves, repo and dock dialogs, and startup loading now go through the shared `toastError` helper instead of concatenating raw English error strings
- Sync notifications are human-readable: the event bridge previously passed `item_id` as `item_name` so notification titles showed UUIDs and persisted bodies stored raw JSON; notifications now carry resolved `owner/repo (branch)` names and readable summaries (persisted titles/messages match the live stream), SSE protocol changes are additive only
- Status visibility: dock bar drag hint honestly describes migrating sync items (and a zero-item drag no longer reports success), source syncs ask for confirmation after preview just like release syncs (with batch paths auto-executing to keep a single progress surface, and the release preview modal is now rendered in dock center view too), paused state shows a badge after page refresh, the dirty state uses one vocabulary ("待清理"-style badge with tooltips) across rows and the sidebar, docks in `migration_failed` state surface an error banner with editing and scheduling locked, and checksum conflict dialogs can no longer be silently dismissed — explicit cancel states plainly that nothing was downloaded; cancelling a sync started in another session now finds and cancels the running task instead of doing nothing
- Visual consistency convergence: status colors follow one canonical mapping (`theme/statusColor.ts` — running/syncing=info blue, success/synced=success, failed/error/interrupted=error, pending/queued=warning, paused/cancelled/idle=neutral) consumed by StatusDot, StatusCell, StatusPopover, the dashboard recent-task dots and the sidebar running-task badge (previously running rendered blue/orange/red across three components and interrupted was gray in task history but red on the dashboard); red is released from P1 priority chips (accent primary instead) and reserved for failures and destructive actions; delete entries unified to error-colored icon buttons followed by confirm dialogs (card rows previously showed a solid red delete button level with the primary sync action, table rows hid delete in an overflow menu), destructive confirm buttons are error contained app-wide, and the table row move popover regained an explicit cancel; dark-theme readability: table head color/size/weight raised to WCAG AA (≈2.9:1 → ≥4.5:1 on both themes) and sidebar/notification/overline group labels moved off text.disabled; token convergence: page titles unified to the h1 token via PageHeader (StorageStatsView aligned), the fontMono token gained a default size and replaces raw 'monospace' literals, ~10 hand-written fontSize overrides removed, and CheckCircle/Close/Error/Info/Sync/Stop/Warning icons unified to the outlined family

- Sync frequency semantics: `POST /api/sync-items` now falls back to the dock's `default_sync_frequency` when the request omits `sync_frequency` (absent or empty), so a configured dock default actually applies to new items, while an explicit `"sync_frequency": null` creates the item as manual without the fallback; `PATCH /api/sync-items/:id` with an explicit `"sync_frequency": null` (or `""`) now clears the schedule to manual instead of being silently ignored (previously indistinguishable from an absent field), and never re-applies the dock default; the accepted frequency formats and the null = manual (unscheduled) semantics are now documented in the API reference (EN/ZH)
- Sync item type vocabulary unified to `source`/`release`: `POST /api/sync-items` now rejects legacy `repo` (and phantom `wiki`/`gist`) values, `add_repo_to_dock` auto-creates default items as `source`, config import normalizes legacy `repo` items to `source`, and the idempotent `m20261209_sync_item_type_source` migration rewrites existing `repo` rows — previously auto-created items showed an empty type in the edit dialog and manual `source` creation returned 400
- Frontend maps legacy `repo` item types to `source` on read as an unmigrated-database fallback; the type chip in Size/Status popovers no longer mislabels legacy source items as releases
- DockCenterView: include the whole `ops` object in 4 useCallback dependency arrays instead of individual members — eliminates 4 ESLint exhaustive-deps warnings without re-render behavior change
- repoharbor.iss and README (EN/ZH) version aligned to 1.1.0 (were left at 1.0.1)
- Sync item search now matches repository names (owner/repo, case-insensitive), dock names, and normalized item types via a shared `syncItemFilter` utility; the "name" sort header on the management table now sorts by repository full name (was silently sorting branch), branch sorts by displayed value with release placeholders tied, and task history gains repository/dock filters (backend parameters already supported)
- Storage stats page shares the Dashboard card paradigm (T20): the top stat cards of both pages render through one shared `StatCard` on a fixed-column grid — the six storage cards take 1 / 2 / 3 columns up to lg and 6 from xl, and the four Dashboard cards take 1 / 2 / 2 / 4 at xs / sm / md / lg, so every card is the same width within a row and across rows instead of wrapping into uneven rows — with an equal 92px minimum height, 20px icons and one value/label type ramp with tabular digits (Dashboard cards keep their click-through); block titles go through a shared `SectionHeader` at one heading size; `formatSize` formats negative sizes with sign and magnitude (a sub-byte magnitude reads `0 B`, never `-0 B`), so a shrinking day in the trend table and summary reads `-12.5 MB` instead of `0 B`; each card shows its occupancy percentage once at one decimal (the donut centre value included), and the two readings that were both labelled "disk usage" are now labelled cache partition usage vs disk usage of the whole disk — the cache card previously showed two readings side by side under the same label but with different scopes (cache size as a share of the whole disk, and the utilisation of the cache partition) and now keeps only the cache partition utilisation; source/release accent bars use the chart series colours and match the legend dots; missing cache disk data renders an equal-width placeholder card so the two-column row stays symmetric; empty platform / top-repository / dock drill-down sections render "no data" placeholder cards with a short explanation instead of disappearing, whereas a failed load shows only the error with its retry; the empty dock list offers a Create dock action; the sync-cache and program-data explanations are always visible as plain text instead of hover-only; the storage page's info icons and the Dashboard total card's icon use the secondary text colour (the former were disabled-coloured, the latter inherited the primary text colour); the donut and the key-stats area split the row 1:2 instead of 2:3 and the donut centre value uses the smaller h6 size; the trend range switch and the global-vs-dock scope switch are toggle button groups above two equal-height charts; the dock card's decorative top bar is removed and the platform pseudo-table header weight matches real tables
- Scheduled and automatic syncs are guarded against mass deletions (U4b): the mass-deletion detection ran only on the preview path, so a manual sync was stopped by its 6-second toast while the next scheduler tick silently applied the whole deletion without any warning — the protection a paused-looking user relied on was effectively absent; every full sync (scheduler, manual execute, retry) now runs the same detection before applying, and when more than half of the pending changes are deletions the task parks as `awaiting_confirmation` with the counts and ratio in `error_message` and `error_category: "mass_deletion"`, applies nothing (the files stay on disk), records the decision point on the item and throttles the scheduler for one interval, and emits an error-level `sync_failed` notification with the item attribution and counts — persistent in the notification center and visible in the unread-failure banner (FB-38) instead of a transient toast; a preview that detected exceptions is no longer recorded as `success` either — it parks the same way with the exception summary, and what used to be its "Sync completed" notification became a decision-point notification (previously the aborted preview was recorded as a success and announced as completed while the exception detail itself had no record and no persistence); confirming the deletion has an explicit API channel: `POST /api/sync/execute` accepts `force: true`, and only such a run applies the deletion — it also resolves the item's parked decision points, which a completing sync resolves on its own and `POST /api/tasks/:id/cancel` dismisses; the API reference (EN/ZH) documents the field and the parked semantics
- Mass-deletion guard park semantics tightened (U4b follow-up): cancelling a parked task clears the item's `awaiting_confirmation` mark only when the item actually carries it — an exception preview parks its task without ever touching the item, so dismissing one no longer overwrites the item's honest `last_status` (a previous success, for example) with `cancelled`; a completing source sync resolves the item's parked mass-deletion decision points but no longer sweeps along a `checksum_mismatch` park sitting next to them — that decision stays open for its own T9 settle path (explicit action or cancel) instead of being closed by an unrelated clean sync; the guard now runs only for mirror items, because deletions propagate to the dock only in mirror mode — a non-mirror item has no deletion to apply, so its syncs complete without the false interruption; and the scheduler skips an item while a mass-deletion decision is open — this covers both a scheduled-sync guard park and a preview that detected mass deletion (both carry the `mass_deletion` category) — so the first parked task row stays the single decision point — no new parked rows pile up on every tick and the error-level failure notification is sent once — until the user settles it through the confirm channel (`force`) or a cancel, after which scheduling resumes on its own; checksum-mismatch parks keep not blocking scheduling (T9), and the `last_synced_at` bump a park performs remains as a secondary backstop

## [1.1.0] - 2026-10-14

### Added

- Real-time sync progress perception: SSE-based `TaskStarted`, `PhaseChange`, `CloneProgress`, and `TaskCompleted` events stream from backend to frontend via `EventSource`
- `ProgressContext` providing centralized progress state management with encapsulated `EventSource` refs and poll interval lifecycle
- `SyncProgressBar` component with animated stepper showing per-item sync phases (queued → cloning → processing → completed)
- Two-phase sync flow (`subscribeToTaskEventsTwoPhase`): preview phase emits `CloneProgress`, execute phase reuses the same subscription with automatic state cleanup on failure
- `ProgressCallback` signature in `apply_multi_destination` with throttled invocation (every 100 files or 500ms) and pre-counted total via `count_files`
- Async API conversion: dock migration and file operations return `202 Accepted` with `task_id`, paired with SSE event stream
- Storage snapshot and factory reset operations now report progress through the same SSE mechanism
- `useSyncItemOperations` hook consolidating SSE subscription, REST polling fallback, and poll slot guard into a single reusable interface

### Fixed

- RepositoryView: stop handler now cleans up poll intervals and releases poll slots — prevents resource leak under repeated stop operations
- useTaskSubscription: `subscribeToTaskEventsTwoPhase` `.catch()` now performs full state cleanup on execute failure — prevents items stuck in 'syncing' state
- ProgressContext: `pollIntervalRef` fully encapsulated behind `setPollInterval`/`removePollInterval`/`getPollInterval` methods — consistent with `eventSourceRefs` pattern
- useSyncItemOperations/useTaskSubscription: all `useCallback` dependency arrays made exhaustive — eliminates 8 ESLint exhaustive-deps warnings
- sync.rs: `apply_multi_destination` progress callback now passes pre-counted total file count instead of 0
- sync.rs: `count_files` uses non-symlink-following `file_type()` to match `copy_dir_recursive_with_progress` behavior
- sync.rs: `count_files` logs errors via `tracing::warn!` instead of silently ignoring
- useTaskSubscription: fire-and-forget `refreshAll()` calls in error paths now have `.catch()` logging — prevents unhandled promise rejections
- useSyncItemOperations: `setSyncPhase`/`clearSyncPhase` helpers eliminate 12 redundant `new Map(prev)` inline clones
- RepositoryView test: added missing `onOperationProgress`/`onOperationCompleted` mocks to prevent TypeError in future sync tests

## [1.0.1] - 2026-10-13

### Fixed

- DockCenterView: wrap `handleAction`, `getExceptionMessage`, and `startRestPolling` in `useCallback` with complete dependency arrays — eliminates 6 ESLint exhaustive-deps warnings and redundant re-renders
- FolderPickerModal: wrap `loadDir`/`loadDrives` in `useCallback` and document mount-once effect intent — fixes ESLint exhaustive-deps warnings without behavior change
- SettingsView: factory reset input placeholder now uses `t('factoryResetPlaceholder')` instead of hardcoded `RESET`
- Breadcrumbs: replace index-based list keys with stable `href ?? label` keys
- AddSyncItemModal: replace index-based list keys with stable pattern/asset-name keys
- RepositoryView: stop handler now cleans up poll intervals and releases poll slots — prevents resource leak under repeated stop operations
- useTaskSubscription: `subscribeToTaskEventsTwoPhase` `.catch()` now performs full state cleanup on execute failure — prevents items stuck in 'syncing' state
- ProgressContext: `pollIntervalRef` fully encapsulated behind `setPollInterval`/`removePollInterval`/`getPollInterval` methods — consistent with `eventSourceRefs` pattern
- useSyncItemOperations/useTaskSubscription: all `useCallback` dependency arrays made exhaustive — eliminates 8 ESLint exhaustive-deps warnings
- sync.rs: `apply_multi_destination` progress callback now passes pre-counted total file count instead of 0
- sync.rs: `count_files` uses non-symlink-following `file_type()` to match `copy_dir_recursive_with_progress` behavior
- RepositoryView test: added missing `onOperationProgress`/`onOperationCompleted` mocks to prevent TypeError in future sync tests

### Removed

- Dead components never referenced by the app: `AdvancedFilterPanel`, `AnomalyDetailPanel`, `BatchSyncSummary`, `DiskUsageBar`

### Changed

- `.gitignore`: ignore `.monsoon/` (Monsoon flywheel agent-state directory)

## [1.0.0] - 2026-10-12

### Added

- LICENSE file (MIT)
- `.npmrc` added to `.gitignore`

### Fixed

- Installer CHANGELOG.zh-CN.md source path corrected from `docs/roadmap/changelog.zh-CN.md` to root `CHANGELOG.zh-CN.md`
- CHANGELOG comparison links: `[Unreleased]` now points to `v1.0.0...HEAD`, `[1.0.0]` link added
- GitHub URL unified to `lh-hkust/RepoHarbor` across installer, build scripts, README.txt, and SetupWizard

### Changed

- Version bumped from 0.11.1 to 1.0.0 — first stable release

## [0.11.1] - 2026-10-12

### Fixed

- OS names and architecture labels in `AddSyncItemModal` now use i18n (`osWindows`, `osLinux`, `osMacos`, `archX86`, `archX64`, `archArm64`)
- `SyncItemListView` expand/collapse button now functional with proper state management
- `StatusDot` wrapper now forwards `size` prop to underlying component
- `SyncItemTableRow` passes `platform` prop to `RepoLabel`
- `clone` i18n key capitalized correctly in English
- `RepositoryView` translates `item_type` values via `t()` instead of raw display
- `DockList` passes `allNames` prop for consistent drag-and-drop icon text
- Storage stats fetch in `DockCenterView` now retries on failure (2 retries, 1s delay)
- Inline `EmptyState` added for empty repo list in `DockCenterView`
- Toast feedback added for skip operation in conflict resolution
- `BatchDeleteConfirmModal` and `BatchEditPropertiesModal` now use `AbortController` to abort in-progress requests on cancel
- `isDone` race condition fixed in batch operations via `doneRef`
- Dock cell overflow strategy unified (`ellipsis` + `nowrap` + `hidden`)
- Portable README in `build-release.ps1` and `build-release.sh` now bilingual (English + Chinese)
- "GitHub" terminology corrected to "Git" in build scripts
- Backend `notif_email_digest` dead code removed from `settings.rs`
- `tracing` format strings in `main.rs` and `scheduler_loop.rs` converted to structured fields

### Changed

- `build-release.ps1` and `build-release.sh` check for `pnpm-lock.yaml` before using `--frozen-lockfile`
- `.npmrc` pnpm-specific options (`node-linker`, `verify-deps-before-run`) removed to eliminate npm warnings

## [0.11.0] - 2026-10-12

### Added

- `EmptyState` component with action buttons in `SyncItemListView` for zero-state guidance
- Search box always visible in `SyncItemListView` (no toggle required)
- `StatusPopover` search and scroll support for lists with ≥100 items
- `DockBar` multi-layer visibility system (Snackbar + Pulse animation + settings toggle)
- `RepoLabel` platform-aware icons (GitHub, GitLab, Bitbucket, generic) with shared `detectPlatform` utility
- `ErrorBoundary` retry count display with max retry limit and disable on exhaustion
- `SettingsView` dirty-tracking with Save All button, tab switch interception, and `beforeunload` guard
- `FolderPicker` search filtering and recent paths persisted to `localStorage`
- Config import structured table preview with sensitive field masking (`llm_api_key`, `webhook_url`, `notif_email_digest`)
- Toast queue with `MAX_VISIBLE=5` and error-priority ordering
- Sidebar collapse state persisted to `localStorage` with scheduler Badge count
- Unified `Breadcrumbs` component across 5 pages (DockCenterView, RepositoryView, SyncItemListView, TaskHistoryView, SettingsView)
- `SetupWizard` path input with error classification and collapsible details panel
- Linux autostart via `.desktop` file implementation
- `ChineseSimplified.isl` 394-line complete translation for Inno Setup installer

### Changed

- Sidebar collapse state persisted to `localStorage` (previously session-only)
- `ErrorBoundary` retry count now disables retry button on max attempts
- `PageHeader` component uses `component="h1"` for semantic HTML hierarchy
- `SettingsView` tabs now scrollable with `ScrollableTabs` for narrow viewports
- Tray polling interval reduced from 10ms to 50ms for lower CPU usage

### Fixed

- 50/58 P2/P3 UX audit items from v0.11.0 deep review
- NC1 CRITICAL: `ChineseSimplified.isl` was all-English (now 394-line complete Chinese translation)
- D7: debounce flush on unmount in `SettingsView`
- `keepVersions` NaN guard preventing invalid config values
- Batch confirm dialogs now display item count
- `RepoLabel` platform icons rendering consistency
- `ErrorCell` smart Tooltip + Dialog for long error messages
- `DockFormModal` case-insensitive name uniqueness check
- `DockList` drag-and-drop reordering visual feedback
- `BatchAddReposModal` column widths with ellipsis truncation
- Config import structured preview with sensitive field masking
- Toast queue overflow handling with error priority
- `SortableHeader` `aria-sort` attribute for accessibility
- `DockBar` color contrast and sidebar gap spacing
- Hardcoded pixel values replaced with theme spacing

## [0.10.0] - 2026-10-10

### Added

- `RepoLabel` component with platform-aware icons (GitHub, GitLab, Bitbucket, generic) via shared `detectPlatform` utility
- `StatusDot` shared component for consistent status indication across views
- `NotificationList` component with date grouping, type filtering, and pagination ("load more" support)
- `urlValidation.ts` utility with `validateGitUrl`, `detectPlatform`, `isKnownPlatformHost` for consistent URL validation
- `dockIcon.ts` utility for dock icon text extraction and disambiguation
- Clear all notifications dialog with read/unread protection and warning
- 15 HTML mockup files for M1-M6 UI design reference (batch progress, sync stepper, dock icon, drag conflict, repo label, sidebar grouping, theme save, wizard completion, tray menu, installer language, configured status, notification grouping, notification pagination, clear all dialog, max concurrent syncs)
- `max_concurrent_release_syncs` configuration in ConfigSettings with API support
- Installer language selection support in Inno Setup script
- Comet change artifacts (brief, verification, spec, children) for v0.10.0 milestone
- i18n keys: `notificationSourceSystem`, `notificationUnreadLabel`, `notificationClearUnreadWarning`

### Changed

- `App.tsx` now populates `conflictFiles` from `conflictItems.source_path` for anomaly detail
- `SettingsView.tsx` flushes debounce timer on unmount; improved placeholder text for configured API keys and webhook URLs
- `NotificationContext.tsx` uses i18n for 'System' source label instead of hardcoded string
- `NotificationList.tsx` uses theme palette colors, dedicated unread label, and clear-unread warning
- `AnomalyDetailPanel.tsx` uses shared `formatRelativeTime` utility instead of local implementation
- `BatchAddReposModal.tsx` uses `validateGitUrl` with specific error messages instead of `isValidGitUrl`
- `DockIcon.tsx` refactored to shared component with contrast-aware text color
- `StatusDot.tsx` re-exports from `shared/StatusDot.tsx` to eliminate duplication
- `RepoLabel.tsx` imports `detectPlatform` from `urlValidation.ts` instead of local implementation
- `TaskHistoryView.tsx` removed unreachable `verify` case
- `tray.rs` adds `TrayCommand::UpdateAutostart(bool)` variant for menu state sync
- `main.rs` sends `TrayCommand::UpdateAutostart` after toggling autostart from tray
- i18n updated: improved placeholder text for configured keys, added notification keys, removed dead keys (`notificationLoadingMore`, `notificationClearReadOnly`, `notificationKeepUnreadClearRead`)
- `SortableDockList.tsx` removed (consolidated into `DockListView`)
- All 15 mockup HTML files aligned with D22 palette strategy (`#5e6ad2` primary, `#4cb782` success, `#e5484d` error, `#f5a623` warning)
- Version bumped to 0.10.0

### Fixed

- 16 audit defects from v0.10.0 delivery review: tray autostart checkbox sync (D6), conflict files population (M2-P1-3), hardcoded notification source (D4), dead i18n keys, unreachable verify case (D8), debounce flush on unmount (D7), notification theme colors (D5), StatusDot duplication (D2), RepoLabel platform detection (D3), BatchAddReposModal URL validation (D10), notification clear unread warning (D11), notification unread label (D12), i18n placeholder improvements (M1-P1-7, M6-P1-1, M6-P1-2, M6-P1-3)
- Mockup color compliance with D22 palette: 6 CRITICAL (`#1976d2` → `#5e6ad2`), 4 HIGH (semantic color unification), 8 MEDIUM (subtle backgrounds, GitHub brand color, Back button removal), 3 LOW (progress bar height, border-radius)

## [0.9.0] - 2026-10-09

### Added

- Frontend cache settings panel with cache directory configuration and automatic cleanup interval (daily/weekly/monthly)
- `POST /api/settings/cache/clear` API endpoint with localhost-only middleware for manual cache cleanup
- Automatic cache cleanup scheduler in `scheduler_loop` based on `cache_cleanup_interval` setting with `last_cache_cleanup` watermark
- `FileChangesCell` shared component for consistent file change rendering (`+added/~/-deleted`) across RepositoryView and TaskHistoryView
- `DockIcon` shared component with contrast-aware text color via `theme.palette.getContrastText()` and multi-dock name disambiguation
- `InteractiveUrl` component with maxWidth, ellipsis truncation, and full URL tooltip
- `StatusCell` unknown status fallback (RemoveCircleIcon) instead of misleading "cancelled" fallback
- File changes column in RepositoryView task history drawer
- `PageContainer` responsive maxWidth wrapper applied to DockCenterView for consistent layout
- BatchAddReposModal async preview via `api.previewRepoIdentity()` API call replacing local `parseRepoName` function
- i18n keys: `defaultDockName`, `unitMB`, `parseFailed`, `fileChanges`, `unknown`, `browse`

### Changed

- DockBar now uses shared `DockIcon` component instead of independent `getDockIconText` logic and hardcoded `'#fff'` text color
- DockCenterView maxWidth changed from `100%` override to responsive breakpoints (`sm: 720, md: 960, lg: 1200, xl: 1600`)
- RepositoryView file changes column now uses shared `FileChangesCell` component (consistent with TaskHistoryView)
- SetupWizard initial dock name uses `t('defaultDockName')` instead of hardcoded `'Default'`
- SetupWizard browse buttons use `t('browse')` instead of hardcoded `'...'`
- AdvancedFilterPanel size unit uses `t('unitMB')` instead of hardcoded `'MB'`
- Version bumped to 0.9.0

### Fixed

- 19 P0 UX issues from v0.9.0 audit: DragOverlay mouse offset, dock icon inconsistency, dock delete modal unused, short name parsing mismatch, invalid URL layout overflow, table column width overflow, page layout inconsistency, custom color picker area, wizard language selection, CMD black console window, auto-start pointing to start.bat, tray hardcoded Chinese text, default language English, cache directory not configurable, cache cleanup strategy not implemented
- `clear_cache` error mapping: `TaskError::Internal` now maps to `ApiError::Internal` (HTTP 500) instead of `ApiError::BadRequest` (HTTP 400)
- i18n interpolation in `cacheCleared` toast using `replace('{size}', value)` pattern
- Webhook URL DB double-write: keyring success no longer skips DB write, ensuring `webhook_configured` and config export remain consistent

## [0.8.0] - 2026-10-08

### Added

- Separate semaphores for sync vs release operations with independent concurrency control
- LoadMonitor for system load awareness with dynamic concurrency adjustment based on CPU and memory
- Reserved slots for manual sync operations ensuring capacity availability when scheduler is busy
- Mtime-based fast path for file comparison during sync operations to skip unchanged files
- GitBackend trait abstraction for pluggable git backends
- Low-priority git execution using ionice/nice on Linux to reduce system impact
- Real-time git progress streaming via SSE `clone_progress` events
- Parallel release download with configurable `max_concurrent_release_syncs` setting
- Frontend activity tracking for user-interaction-aware concurrency scaling
- Path deduplication for parallel sync of same repository paths
- `max_concurrent_release_syncs` configuration in ConfigSettings with API and persistence support

### Fixed

- Concurrency calculation using `min(load_factor, activity_factor)` instead of sequential multiplication
- File mtime preservation during sync operations using `filetime` crate
- Linux process priority with ionice/nice and OnceLock fallback for `command_mode`
- Blocking I/O wrapped in `spawn_blocking` to prevent async runtime stalls
- Clone progress SSE event handling in frontend DockCenterView
- Dynamic reserved slots boundary protection (effective_max=1 → reserved=1)
- LoadMonitor stale data handling returning conservative high load instead of allowing full concurrency
- Release semaphore acquire error handling with proper task status update
- Webhook URL DB double-write: keyring success no longer skips DB, ensuring `webhook_configured` and config export remain consistent

## [0.7.1] - 2026-09-30

### Fixed

- SyncItemTableRow moveAnchor set to e.currentTarget for correct Popover positioning
- NotificationPage clearAll button with confirmation dialog
- i18n dockColumn Chinese translation "Dock" to "渡口"
- Test code hygiene: in-memory SQLite for test databases, temp dir leak fixes, mock cleanup in frontend tests
- Test code hygiene: polling timeout reductions, missing assertions, hardcoded path replacements
- Clippy lint fixes: `missing_const_for_thread_local`, `len_zero`, `bool_assert_comparison`

### Changed

- Test infrastructure: `thread_local!` replaced with `static Mutex<Vec<TempDir>>` for temp dir guard
- Test infrastructure: frontend `test-setup.ts` global afterEach cleanup (unstub globals, real timers, clear mocks)
- Test infrastructure: `stats_test.rs` and `list_endpoints_test.rs` return TempDir guards from setup functions

## [0.7.0] - 2026-09-28

### Added

- PageContainer shared component for responsive maxWidth and unified padding across SettingsView and DashboardView
- DockFormModal inline creation modal for docks (replaces navigation to settings)
- EmptyState component enhancement with optional illustration prop, maxWidth prop, and optimized spacing
- Entry points for dock creation in DockListView, Sidebar DockList section header, and SyncItemManagementView
- AddSyncItemModal warehouse Autocomplete selector (repoId now optional)
- Per-item proxy, exclude_patterns (chip input), mirror mode, and local_path_override fields in AddSyncItemModal
- Sync frequency presets dropdown (hourly/every-6h/daily/weekly + custom cron)
- Priority scale unified to 0-3 (Normal/High/Medium/Low) across AddSyncItemModal and BatchEditPropertiesModal
- Backend GET /api/fs/drives endpoint returning actual available drives
- FolderPickerModal using real drive list from API instead of hardcoded A-Z
- Sidebar collapse toggle for all screen sizes with localStorage persistence
- Collapsed sidebar scheduler status dot (green=enabled, gray=disabled)
- Cross-entity navigation: TaskHistoryView repo_name clickable, RepositoryView dock_names clickable, StorageStatsView dock link, DockCenterView deterministic back button and "view all repositories" link
- Dock management architecture unification: Settings > Docks config-only, DockListView as CRUD center, DockCenterView inline editing
- Scheduler toggle unified: global in sidebar, per-dock in DockListView; Settings > Docks SortableDockList scheduler removed
- Batch add repos modal with dock selection from RepoToolbar
- Repository URL input validation (rejects newlines and invalid formats)
- Getting Started checklist persistence in DashboardView via localStorage
- TabPanel Fade transition with mountOnEnter/unmountOnExit in SettingsView
- FormHelperText standardization for DockFormModal validation messages
- FolderPickerModal list item hover feedback and breadcrumb last segment bold styling
- DockListView drag handle visual feedback (SwapVert icon, border color change)
- UX audit sprint summary document categorizing all Sprint 1-4 changes by defects and enhancements
- Comet archive entries for Sprint 3 (verification fixes) and Sprint 4 (round 2 fixes)
- 20+ new i18n keys (en + zh-CN) for confirmation dialogs, validation messages, and UI labels

### Changed

- SettingsView outer Box maxWidth 800 removed, replaced with PageContainer; inner tab panel maxWidth 600 removed
- SettingsView double padding optimized to single padding layer
- SettingsView search field and tab bar unified inside PageContainer
- Theme Card hover effect disabled in SettingsView form pages to prevent jitter
- SortableDockList items changed from borderBottom Box to Card style
- Dock name typography from h5 to h6, section title retains h5 for hierarchy
- Dock add/edit form defaults to collapsed state in Settings > Docks
- AddSyncItemModal always shows dock selector (removed conditional hiding logic)
- Edit mode allows changing item type (source/release) with confirmation dialog
- system-browse API allows browsing any path in settings/wizard context (no dock root restriction)
- SetupWizard path separator uses navigator.userAgentData?.platform detection
- DockCenterView back button uses deterministic Link to /docks instead of navigate(-1)
- Settings tab "Docks" renamed to config-oriented name
- DockBar repositioned from fixed to sticky, moved inside main content area, centered with justifyContent
- DockBar returns null when no active drag (reduces unnecessary rendering)
- Sidebar scheduler toggle always renders (50% opacity when not loaded, removed conditional wrapper)
- SyncItemTableRow repository cell maxWidth 200 with ellipsis, actions cell nowrap
- RepoRow remove-from-dock uses repo.dock_ids for dynamic per-dock menu
- Delete repository sends X-Confirm-Delete header when deleteFiles=true
- EmptyState illustration color set to text.secondary
- SetupWizard toast timeout increased from 1500ms to 3000ms
- SetupWizard workflow step gap increased from 0.5 to 2
- RepositoryView labels use whiteSpace: nowrap to prevent overflow
- Sidebar collapsed Tooltip enterDelay set to 300ms
- DockBar preset color text uses getContrastText() for proper contrast
- DockBar colorHash handles undefined preset name with PRESET_COLOR_FALLBACKS map

### Fixed

- Export test failures: missing serde defaults on Config fields (root_directories, folder_groups, items), missing MergeMode::Skip variant, missing "docks" in valid_groups for config export
- AddSyncItemModal buildPatch not sending item_type diff in edit mode
- Scheduler toggle switching without confirmation when running tasks exist (DashboardView, SettingsView)
- "Stop All" button executing without confirmation dialog (DockCenterView)
- Batch delete/move operations without confirmation dialogs (DockCenterView)
- DashboardView and StorageStatsView using wrong i18n key `settingsDocks` instead of `docks`
- RepoRow dock_names not clickable for navigation to /docks/:dockId
- AddSyncItemModal sync_timeout_seconds validation inconsistent with other fields
- ESLint errors reduced from 3 errors + 56 warnings to 0 errors + 6 warnings
- DockBar colorHash not handling undefined preset name
- EmptyState illustration color incorrect
- SetupWizard workflow step spacing too small
- SetupWizard dock subfolder indentation inconsistent
- DashboardView Getting Started checklist not persisted to localStorage
- FolderPickerModal list items no hover feedback
- FolderPickerModal breadcrumb last segment not distinguishable
- DockListView drag handle no visual feedback
- DockFormModal validation messages using Typography instead of FormHelperText
- DockCenterView sync item list spacing insufficient
- Sidebar collapsed Tooltip no enter delay
- RepositoryView label text overflow
- SettingsView TabPanel no transition animation
- DockBar preset color text contrast insufficient
- Root path uniqueness constraint preventing docks with same root path (removed check loop)
- Delete repository returning 403 error (missing X-Confirm-Delete header)
- Remove-from-dock not working (using URL param instead of repo.dock_ids)
- Batch add repos entry point missing from RepoToolbar
- Repository URL input allowing newlines and invalid formats
- Sync item URL display issues (invalid URLs causing layout deformation)
- Sidebar scheduler toggle not visible (conditional rendering hiding it when unloaded)
- DockBar not centered, showing globally, overlapping sidebar (fixed→sticky, moved to main content)

### Removed

- Native showDirectoryPicker() call from FolderPickerModal (replaced with pure custom modal)
- Hardcoded A-Z drive list in FolderPickerModal (replaced with API-driven list)
- Root path uniqueness check loop in create_dock (duplicate path, subdirectory, parent directory checks)
- Stale `docs/comet/changes/ux-sprint2/` directory (archived, since removed from tracking)

## [0.6.2] - 2026-09-24

### Added

- Per-item configurable sync timeout for release sync items (`sync_timeout_seconds` field)
- Database migration `m20260924_sync_item_timeout` adding `sync_timeout_seconds` column to `sync_items` table
- Timeout input field (in minutes) in AddSyncItemModal for release-type sync items
- i18n translations for sync timeout field (English + Chinese)
- `GitPlatform` trait methods (`fetch_releases`, `download_asset`, `fetch_repo_info`) now accept an optional `timeout_seconds` parameter
- `build_client()` in `releases.rs`, `github.rs`, `gitlab.rs` uses configurable timeout with 600-second default

### Changed

- `sync_releases()` now passes `item.sync_timeout_seconds` through the call chain to platform HTTP client
- `CreateItemRequest` API schema extended with optional `sync_timeout_seconds` field
- `ItemPatch` supports updating `sync_timeout_seconds` via PATCH endpoint with `double_option` serde attribute

## [0.6.1] - 2026-09-23

### Fixed

- Drag-and-drop collision detection triggering 422 errors on non-dock drops (switched from `closestCenter` to `pointerWithin`)
- Status/Size Popover not dismissing on outside click (migrated from MUI Popover to Popper + ClickAwayListener)
- Storage dashboard chart showing raw `{count}` placeholder instead of computed value (i18n template fix)
- Filesystem browse API returning 403 for system-level paths (removed `validate_system_path` from system endpoints)
- Duplicate copy buttons in repository drawer (removed standalone buttons, kept InteractiveUrl built-in copy)
- Release sync timeout too short for large assets (30s overall → 30s connect + 600s overall, now configurable)
- Notification 404 on read endpoint due to ID mismatch between SSE broadcast and persistence (unified `SystemEvent.id`)
- DragOverlay z-index below DockBar during drag operations (raised to 1400)
- Reconnect banner overlaying page content instead of pushing layout down (removed Collapse wrapper)
- Repository list auto-opening first repository drawer on page load (removed auto-selection)
- Copy button tooltip showing "click to open link" instead of "copy to clipboard" (separated tooltips)
- Repository URL tooltip positioning incorrect (fixed placement to top)

## [0.6.0] - 2026-09-22

### Added

- Runtime settings system with structured key-value storage (log level, log file path, log rotation, webhook URL, webhook payload template)
- Config import/export with JSON and TOML format support, selective group filtering, and preview-before-apply workflow
- Keyring-based credential management for secure token storage (GitHub/GitLab access tokens)
- Webhook notification system with configurable payload templates and event triggers
- Notification persistence layer with SQLite-backed notification history
- Event broadcaster and event bridge for real-time SSE notification delivery
- Drag-and-drop dock reordering via `@dnd-kit/sortable` with optimistic updates and rollback
- Error Boundary component with route-level error isolation and retry support
- Network error retry Snackbar with one-click retry action for failed API calls
- `require_localhost` middleware for admin-only endpoints (factory reset, config import/apply)
- SSRF protection for all private address ranges (loopback, private, link-local, unique local)
- `sort_order` field on docks with database migration `m20260922_dock_sort_order`
- `notifications` database migration `m20260917_notifications`
- `dock_sort_order` database migration with `add_column_if_not_exists` pattern
- Batch save refresh (PERSIST-008): frontend state refresh after batch settings save
- Settings API: `scheduler_interval_secs` validation (min 60, max 86400)
- Settings API: `include_groups` validation for config export (valid group names only)
- Comprehensive test suites: export roundtrip (JSON/TOML), selective export, batch_set rollback, SSRF protection
- 4 Comet Native workflow archives for settings optimization series (batch1-4)
- Bilingual i18n keys for all new settings fields (log level, log file, webhook, error boundary, retry)

### Changed

- Settings UI redesigned with 4 tabs (General, Docks, Sync, Advanced) and collapsible sections
- Settings API refactored to use `batch_set` transactional pattern for atomic updates
- `ConfigSettings` struct extended with `log_level`, `log_file_path`, `log_rotation_size_mb`, `log_rotation_count`, `webhook_url`, `webhook_payload_template`
- `SettingsResponse` and `UpdateSettingsBody` extended with all new settings fields
- Factory reset now cleans keyring credentials in addition to database reset
- Frontend error handling: `settingsError` state now set on API failure with retry action
- Frontend logging: replaced `console.error` with `logger.error` in ConfigContext and NotificationContext
- Merged settings-optimization branch series (batch1-4) into main

### Fixed

- SQL injection vulnerability in notifications route (parameterized queries via `Statement::from_sql_and_values`)
- Host header bypass in `require_localhost` middleware (precise `localhost`/`127.0.0.1` matching instead of `starts_with`)
- `anomaly_threshold_percent` missing from `build_settings_pairs()` in config repository
- `scheduler_interval_secs` minimum validation inconsistency (unified to 60 seconds minimum)
- `include_groups` silently ignoring invalid group names (now returns 400 Bad Request)
- Memory leak in factory reset timers (timers now cleared on component unmount)
- Frontend test for network error retry Snackbar (consolidated retry logic into error block)
- Unused `Snackbar` import in SettingsView after retry logic consolidation

### Security

- Parameterized SQL queries in notifications route to prevent injection attacks
- Strict localhost validation in `require_localhost` middleware to prevent host header bypass
- SSRF protection covering all private IP address ranges (not just loopback)
- Keyring credential cleanup on factory reset to prevent stale token leakage

## [0.5.0] - 2026-09-21

### Added

- Dashboard overview page with system health indicator (good/warning/critical), donut chart for storage usage, scheduler toggle, and recent tasks list
- Storage stats view with data source display, trend charts, and platform breakdown
- Shared frontend layer: unified `formatSize` utility, `useChartTheme` hook, `ErrorBoundary` component, and consistent terminology across views
- SSE reconnection system with automatic retry, polling fallback, connection banner, and session storage persistence for active tasks
- REST polling fallback for DockCenterView and RepositoryView when SSE disconnects
- Task status API endpoint (`GET /tasks/:id/status`) for lightweight polling
- `is_paused` field in health endpoint for scheduler status
- Dock management API integration test suite (43 tests)
- Comprehensive SSE reconnection test suite (frontend)
- Comet Native workflow archives for 4 dashboard optimization tracks

### Changed

- Dashboard empty state now based on repository count instead of sync task count
- Dashboard "Add first repository" button now navigates to `/repositories` instead of `/settings/docks`
- Dashboard health warning tips now navigate to `/tasks` instead of `/settings`
- Unified loading, error, and empty states across StorageStatsView and DashboardView using shared components
- Standardized structured logging across core, server, and frontend (tracing fields, lowercase past-tense, entity IDs)
- Merged dashboard-optimization branch series (Track 1-4) into main

### Fixed

- Format size edge cases: negative values, zero handling, and large number formatting
- Platform display in storage stats showing incorrect values
- Error boundary coverage for asynchronous errors and component crashes
- Tuple size mismatch in `count_files_and_size` and `count_files_and_size_unbounded` calls after main merge
- Dashboard showing "no repositories" empty state when repositories already exist
- Dashboard button navigation to incorrect routes (/settings/docks, /settings)
- Dashboard health warning tips navigating to wrong page (/settings instead of /tasks)
- 27 white-box review defects across dock management tracks (unwrap removal, error handling, hardcoded values)
- Cross-review issues in dashboard overview (missing imports, type mismatches, unused variables)
- RepositoryView test mock missing `useParams` export after main merge
- Root-level Comet runtime artifacts incorrectly tracked in git

## [0.4.0] - 2026-09-21

### Added

- Dock management system with multi-dock support, path validation, and atomic migration
- 9-step path traversal prevention in dock creation (`..` segments, relative paths, symlinks, filesystem root, non-existent paths, non-directory paths)
- Path normalization via `std::fs::canonicalize` for dock root_path
- Atomic 4-phase dock migration with rollback and migration_state recovery
- Global migration lock for concurrent migration safety
- Cross-dock path conflict detection in add_repo_to_dock, dock_edit_preview, and move_item
- Settings validation: scheduler_interval_secs (60–86400), max_retry_attempts (0–100), port availability
- sync_frequency validation via parse_frequency() in create_item and update_item
- Config import preview endpoint (POST /config/import returns preview without modifying DB)
- Config import apply endpoint (POST /config/import/apply with transactional apply)
- Two database migrations: drop UNIQUE root_path index, add migration_state column
- DockCenterView with loading skeleton, empty state, and compact info bar (strategy, storage, counts, scheduler)
- Optimistic UI for pause/resume/delete operations with error rollback
- Progress chip localization (preview, execute, complete, failed)
- Two-phase sync intermediate feedback (preview → execute with SSE events)
- Exception toast with type and description details
- Two-step add sync item flow (repo selection → configuration)
- MUI Breadcrumbs navigation (渡口 / group / dock name)
- TableSortLabel for column sorting in repo table
- Size range filter (全部, <1GB, 1–10GB, >10GB) via MUI Select
- Checkbox selection for repos and sync items with batch context toolbar
- Stop All button (iterates activeTaskIds calling cancelTask)
- Remove from dock vs Delete distinction with separate confirmation dialogs
- Batch add repos modal (multi-line URL, preview table, progress bar)
- Batch delete confirm modal (parallel preview, aggregated summary, running task blocking)
- Batch progress dialog (progress bar, failed list, retry button)
- Batch edit properties modal (frequency, priority, proxy — only filled fields applied)
- Batch pause/resume operations via Promise.all
- Sidebar dockbar with drag-and-drop dock reordering
- Polling failure banner with retry button ("正在重新连接..." + "立即重试")
- i18n toast system for notification recovery
- Conflict dialog for cross-dock path conflicts
- Scheduler toggle in sidebar with status indicator
- Drag-and-drop hint text and DragIndicator tooltip
- InteractivePath/InteractiveUrl click-to-open + separate copy button
- MUI RadioGroup and Popover for move menu
- Row click expand inline details (repo metadata, sync item config)
- flexWrap + overflow menu for narrow screen button layout
- Last refresh timestamp and manual refresh button
- Poll slot exhaustion warning toast
- Dock management API integration test suite (43 tests, 100% pass rate)
- Repository detail fields (license, description, default_branch) with database migration m20260916
- Scheduler named-schedule format support (hourly, daily:HH:MM, weekly:D:HH:MM) alongside duration format
- Extended settings: custom theme colors, sync performance tuning (max concurrent syncs, timeout, retry), notification preferences (sync events, disk warnings, auth events, email digest)
- Sync item search bar and multi-filter (by status and type) in SyncItemListView
- Notification settings synchronization to backend API with debounced save
- Repository detail panel showing license, default branch, and description
- SIT API test script for Sprint 3 integration testing
- Dashboard system health indicator (good/warning/critical) with color-coded status
- Dashboard donut chart for storage usage visualization (recharts)
- Dashboard scheduler toggle and conditional retry-failed button
- Sidebar keyboard shortcut help button and drag-to-dock hint
- 94 new i18n translation keys across Dashboard, Repository, SyncItem, TaskHistory, Settings, and App
- 4 additional i18n keys (llmEndpointHelp, llmApiKeyHelp, llmApiFormatHelp, appShortcutCloseDialogs) for remaining hardcoded strings
- Sprint 4 API integration test report (93 tests, 97.8% pass rate)
- Sprint 4 browser integration test report (30 tests, 80% pass rate)

### Changed

- SettingsView loads custom colors, performance, and data lifecycle settings from API on mount
- NotificationContext persists notification preferences to backend settings API
- RepositoryView fetches and displays RepositoryDetail (license, description, default_branch)
- SyncItemListView enhanced with search query, status filter, and type filter
- DashboardView redesigned: merged duplicate recent activity lists, fixed misleading navigation buttons, added health indicator and donut chart, capped max width for ultra-wide screens
- SettingsView re-tabbed from unbalanced 3 tabs to balanced 4 tabs (General, Sync, Advanced, About) with Theme Editor moved to General and Performance Tuning moved to Sync
- RepositoryView merged Storage tab into Overview tab (4→3 tabs)
- Unified loading/error/empty states across SettingsView and StorageStatsView using CircularProgress, Alert+Retry, and EmptyState components
- Replaced 24+ hardcoded English strings with i18n t() calls in RepositoryView, SyncItemListView, TaskHistoryView, App.tsx, and SettingsView
- Dashboard recent tasks deduplicated by repo_name (shows only most recent task per repo)
- Theme Editor color pickers now always visible in General tab (disabled when theme is not Custom)

### Fixed

- Sidebar useMemo hook violation causing white screen in browser (React Rules of Hooks)
- Repository detail endpoint now returns persisted license/description/default_branch instead of None
- SettingsView removed unsafe type casting workaround for settings update
- Scheduler interval (scheduler_interval_secs) now persisted to settings API instead of being silently dropped
- Data Lifecycle "Never" option (0 seconds) no longer rejected by backend validation
- Merged dual log settings UI (retention period + data lifecycle) into single dropdown
- Settings fields can now be cleared (empty string) instead of being ignored by `value || undefined` pattern
- Custom theme colors now applied via CSS variable injection on save
- Settings import now updates all derived UI states (theme colors, performance, etc.) via extracted applySettings() function
- Theme color reset now persists default colors to backend and updates UI state
- Round 2 audit: removed unwrap() calls, added catch-all error handling, fixed hardcoded ports and paths
- Dashboard recent tasks no longer shows duplicate repo entries (deduplicated by repo_name)
- Theme Editor color pickers visible regardless of selected theme (previously hidden unless theme=custom)
- LLM settings helpText strings (API request URL, AI-assisted exception analysis) now translated
- Keyboard shortcuts dialog "Close dialogs" now translated

## [0.3.0] - 2026-09-17

### Added

- Core sync engine with multi-destination support (sync to multiple local paths per source)
- Async task manager with real-time progress tracking and cancellation
- Release filter with checksum protection for GitHub/GitLab release assets
- Scheduler engine with per-dock toggle and configurable intervals
- Storage dashboard with usage statistics, trend charts, and platform breakdown
- Containerized deployment support (Dockerfile with multi-stage build)
- Background daemon/tray mode for Windows desktop integration
- Inno Setup installer for Windows (portable + installer variants)
- CI/CD pipeline with multi-OS testing (Ubuntu + Windows, Rust + frontend)
- Bilingual documentation (English + Chinese) following Diátaxis framework
- Runtime config snapshot system for task history audit trail
- Rule-based error classification with exclusion patterns
- Disk space protection with threshold-based sync blocking
- Git platform abstraction layer (GitHub + GitLab + self-hosted GitLab)
- Platform quota tracking and rate-limit awareness
- URL-driven routing with react-router-dom (HashRouter)
- Interactive URL/path components with click-to-open support
- Delete-preview endpoint with cascade impact visualization
- Settings API for default landing page, font size, and theme preferences

### Changed

- Migrated frontend UI from Radix UI to Material UI (MUI) v6 design system
- Replaced CSS variable theme system with MUIThemeProvider and CssBaseline
- Unified all rectangular elements to consistent border radius
- Replaced recharts ResponsiveContainer with custom useContainerWidth hook
- Refactored StorageStatsView, RepositoryView, SettingsView, and TaskHistoryView into MUI components
- Merged 4-tab layout into 2-tab layout with 6-section overview
- Config schema migrated from v3 to v4 with multi-destination support

### Fixed

- Sparse-checkout path normalization on Windows
- SQLite multi-alter migration compatibility
- Stats routes returning zeros on empty cache
- formatSize negative value crash
- Emotion insertionPoint NotFoundError white screen
- react-is v19 incompatibility with React 18
- Inno Setup PChar type errors and LoadStringFromFile type mismatches
- CSRF origin validation and URL scheme guard hardening
- Path::starts_with security validation for filesystem access

### Security

- Redacted credentials from git stderr output
- Added path validation and CSRF protection on POST /api/fs/open endpoint
- Parameterized sea-orm queries to prevent SQL injection in platform management

## [0.2.0] - 2026-08-20

### Added

- Storage space analysis feature (disk usage endpoint, DiskUsageBar component)
- Storage stats page with donut chart, stat cards, and dock details
- Source/release breakdown in storage statistics
- Size sort and filter on list endpoints
- Disk space threshold setting in Settings Program tab
- Storage snapshot collection with tiered architecture
- Frontend interaction foundation (DashboardView, InteractiveUrl, InteractivePath)
- Repository list UX redesign with five-column aggregated table
- Hover action buttons (sync/stop, pause/resume, delete)
- Cascade delete with file-level impact preview
- SyncItem `paused` field and scheduler skip logic
- TaskHistoryView with sub-components, pagination, and error states
- StatusCell, FileChangesCell, ErrorCell, SortableHeader, ConfigSnapshotCell components
- RuntimeConfigSnapshot model for task audit trail
- POST /api/fs/open endpoint with path validation
- GET /api/dashboard/summary aggregation endpoint
- URL query parameter support for filter and task_id

### Changed

- Replaced conditional rendering with Routes and HashRouter
- Refactored Sidebar to use NavLink for URL-driven navigation
- Decomposed RepositoryView into focused sub-components
- Removed app-layer sort in favor of SQL ORDER BY

### Fixed

- Dock editing and file migration with path overlap detection
- Dock-level scheduler toggle and task cancellation
- Release cleanup confirmation with two-phase sync and manifest exclusion
- Sync item modify/delete guidance with move_files parameter
- Naming strategy validation with path separator normalization

## [0.1.0] - 2026-08-14

### Added

- Three-crate Rust workspace (core, server, desktop) with Vite frontend
- Error types and domain models for core crate
- Path resolution and license type identification
- Config model with v3 to v4 migration and validation
- SQLite schema and repository traits
- SqliteRepository with full CRUD operations
- Git CLI wrapper with shallow clone and sparse checkout support
- Sync engine with compare_trees, apply_sync, and exception detection
- Axum HTTP server with state management and CLI entry point
- Repository design document and Git conventions guide
- OpenSpec change workflow for core sync engine

[Unreleased]: https://github.com/lh-hkust/RepoHarbor/compare/v1.10.0...HEAD
[1.10.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.9.0...v1.10.0
[1.9.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.8.0...v1.9.0
[1.8.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.7.0...v1.8.0
[1.7.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.6.0...v1.7.0
[1.6.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.5.0...v1.6.0
[1.5.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.4.0...v1.5.0
[1.4.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.3.0...v1.4.0
[1.3.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/lh-hkust/RepoHarbor/compare/v1.0.1...v1.1.0
[1.0.1]: https://github.com/lh-hkust/RepoHarbor/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.11.1...v1.0.0
[0.11.1]: https://github.com/lh-hkust/RepoHarbor/compare/v0.11.0...v0.11.1
[0.11.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/lh-hkust/RepoHarbor/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.6.2...v0.7.0
[0.6.2]: https://github.com/lh-hkust/RepoHarbor/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/lh-hkust/RepoHarbor/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/lh-hkust/RepoHarbor/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/lh-hkust/RepoHarbor/releases/tag/v0.1.0
