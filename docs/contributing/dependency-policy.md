# Dependency Governance Policy

This policy defines RepoHarbor's dependency upgrade guardrails and analysis
flow: the rules every dependency change must pass, the analyze → decide →
execute loop that drives upgrade decisions, and the report tool that feeds
both. It is deliberately an **analyzer with guardrails, not a gate** —
dependency health never enters `./scripts/check.sh` and never gates a task.

## 1. Purpose and Scope

This policy covers every dependency declaration in the repository:

- the Rust workspace — the shared `[workspace.dependencies]` table of the
  root `Cargo.toml` and the crate-specific declarations of the member
  crates (`crates/core`, `crates/server`, `scripts`), together with their
  resolved state in `Cargo.lock`;
- the npm frontend — `frontend/package.json` (dependencies and
  devDependencies, including `overrides`) and
  `frontend/package-lock.json`.

Out of scope: choosing which library a feature uses (that is a design
decision), and vendoring code into the tree.

The existing automation stays as-is: Dependabot
(`.github/dependabot.yml`) opens weekly upgrade PRs for the cargo, npm and
github-actions ecosystems, and the CI `security-scan` job runs
`cargo audit` and `npm audit` on pushes and PRs to main. This policy adds
what those do not provide: a periodic analysis view, an upgrade cadence,
and a written merge discipline.

## 2. Upgrade Guardrails

### 2.1 One dependency per change

Every upgrade change touches exactly one dependency: the declaration edit
(`Cargo.toml` or `frontend/package.json`) and the corresponding lockfile
change (`Cargo.lock` or `frontend/package-lock.json`) land in the same
commit. Use the `deps` commit scope, for example
`chore(deps): bump chrono to the latest 0.4 patch`. Never bundle two
dependencies into one change — a regression then cannot be attributed —
and never smuggle a bump into an unrelated change.

### 2.2 Major-version upgrades get their own review

A major-version jump — including 0.x minor jumps, which behave like major
jumps (for example axum `0.7 → 0.8` or `@mui/material` `6 → 9`) — gets
its own PR with a short migration note covering breaking API changes,
feature-flag changes and behavior changes. Patch and minor upgrades never
ride along in the same PR.

### 2.3 Full check after every upgrade

Every upgrade runs `./scripts/check.sh` locally (all 7 steps) and waits
for green CI before merging. On Windows, the local `CARGO_BUILD_JOBS=4`
cap is applied by `check.sh` automatically.

### 2.4 Yanked versions are handled the same day

A yanked version in a lockfile — surfaced by `cargo build` or
`cargo audit` warnings — is a P1: replace it the same day with the
nearest unaffected version, passing the §2.1–§2.3 guardrails on the way.

### 2.5 Deprecation warnings trend to zero

The `use of deprecated` warnings from `cargo check` and the
`npm warn deprecated` lines during npm installs may only decrease, never
increase; the trend target is zero. The data sources are the deps-report
output and the `check.sh` logs. An upgrade that adds a deprecation
warning is incomplete until it removes the deprecated usage.

### 2.6 Exact pins and overrides are reviewed quarterly

Exact pins (currently `driver.js`) and npm `overrides` (currently
`react-is`) are re-reviewed once a quarter so that "pinned" does not
silently become "forgotten": each review confirms whether the pin or
override is still needed and records what upstream changed since.

## 3. Analyze, Decide, Execute

### 3.1 Analyze (scripts/deps-report.sh)

Run `bash scripts/deps-report.sh` for the human report, or
`bash scripts/deps-report.sh --json` for machine output. The offline core
always completes: Rust declarations, dead declarations, Cargo.lock
multi-version drift, and the npm lock table with exact-pin detection. The
online probes (crates.io latest versions, `npm audit`) are best-effort
and degrade with a note when the network is unavailable — a degraded
report is still a complete report. See §5 for the full tool reference.

### 3.2 Decide (triage)

Triage findings in this order:

1. security vulnerabilities, by criticality — critical before high, high
   before moderate;
2. major-version drift — a locked major far behind the latest stable;
3. semver-compatible drift — locked behind, but compatible with the
   declared range.

During the current zero-upgrade phase, findings are registered in the
legacy backlog (§4) instead of being upgraded.

### 3.3 Execute (dependabot PRs or manual upgrades)

Execution goes through Dependabot PRs or manual changes — either way
every change passes the §2 guardrails. Dependabot already exists as the
upgrade executor; this policy does not add a second one.

## 4. Current Known State

Live state always comes from `scripts/deps-report.sh` output — this
document deliberately does not hardcode current version numbers. The
registry below is a frozen backlog captured once, during the 2026-12-15
dependency audit (dependency audit A3 of the sync-feedback governance
wave); it is not refreshed when this document updates, and upgrade
decisions must use the live deps-report output, not this list.

Legacy backlog (frozen snapshot, 2026-12-15):

- npm audit: 17 vulnerabilities — critical 3, high 4, moderate 10 — all
  with a fix available; representative items: vitest (critical), vite
  (high), react-router-dom (moderate);
- outdated Top5: thiserror 1→2, @mui/material 6→9, vitest 2→5, vite 5→8,
  jsdom 25→31;
- exact pin: driver.js pinned to 1.4.0.

Upgrading this backlog is a follow-up project outside this policy wave:
each item queues as its own change and follows §2 once started.

## 5. Tool Reference (scripts/deps-report.sh)

Usage: `bash scripts/deps-report.sh [--offline] [--json] [--help]`.

- `--offline` skips the online probes entirely; the four offline sections
  always run, online or not.
- `--json` prints a single machine-readable JSON object (top-level keys:
  `generated_at`, `mode`, `git`, `rust`, `npm`, `online`, `warnings`)
  instead of the human report.
- Exit codes — the analyzer is not a gate: `0` = report generated, and
  finding stale dependencies, vulnerabilities or dead declarations is
  explicitly not a failure (dependency health never enters task
  acceptance, and a report that exits non-zero on findings would train
  its users to ignore it); `1` = script error (missing repository file,
  internal failure); `2` = usage error.
- Online degradation: each dependency is probed once (no retry);
  three consecutive failures skip the remaining probes with
  a note, and the total online budget is 120 seconds; `npm audit`
  findings make the tool itself exit non-zero by design, so the report
  parses the JSON payload and never treats findings as failures;
  `npm outdated` is never invoked (its per-package packument endpoint
  does not survive proxy environments) — run `npm view <pkg> version`
  interactively on a connected machine instead.
- Windows Git Bash: only bash, coreutils, curl and node are required;
  JSON parsing uses node only (no jq); the script never invokes cargo,
  never builds and never writes repository files.
- A weekly CI job (`.github/workflows/deps-report-weekly.yml`, Mondays
  03:00 UTC plus manual dispatch) archives the human and JSON reports as
  90-day artifacts; the job never gates pushes or PRs.
