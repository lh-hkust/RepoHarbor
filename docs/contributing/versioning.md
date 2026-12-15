# Release and Versioning Protocol

This protocol governs who may cut a RepoHarbor release and how. It replaces the
absolute ban that `RELEASING.md` previously placed on coding agents with
**protocol-gated authorization**: an agent that satisfies every gate below may
execute a release autonomously; anything else must stop and ask the maintainer.
This document is the normative source. [RELEASING.md](../../RELEASING.md) is
the step-by-step companion, [AGENTS.md](../../AGENTS.md) carries a short
summary, and this bilingual pair (`versioning.md` / `versioning.zh-CN.md`) must
stay technically identical.

## 1. Scope and Authorization Model

**Who is covered.** Any agent — or human maintainer — performing a release for
this repository. RepoHarbor ships as one unit: the three workspace crates
(`repoharbor-core`, `repoharbor-server`, `generate-mock-trend`) and the
frontend share a single version and are released together.

**Authorization model (three branches):**

1. **Every gate condition holds** (the six red lines in §2) **and the version
   criteria are unambiguous** (§3) → the agent may execute the full release
   sequence (§6) autonomously, with no human confirmation. The repository owner
   has explicitly delegated the release plan to the AI agent; this protocol is
   the boundary of that delegation.
2. **Any gate condition fails** → do not release. Fix the cause or wait. A
   maintainer may issue an explicit exemption; the exemption must be recorded
   in the task log.
3. **The version criteria or the release scope is ambiguous, or this protocol
   conflicts with an explicit maintainer instruction** → stop, write down the
   reason, and ask the maintainer. Never assume an interpretation and proceed
   (stop-condition discipline).

**Permission boundaries.** An explicit maintainer instruction may override this
protocol, but the override must be recorded. Nothing in this protocol authorizes
force-push, rewriting a published tag, or editing a published GitHub Release.

## 2. No-Release Red Lines

Check all six, in order; the first failure stops the release. The order is
cheapest-first — the expensive `check.sh` gate runs last (§5).

1. **Both bilingual CHANGELOG `[Unreleased]` sections have substantive
   entries.** An empty shell — or a section reduced to link definitions — does
   not count. Check `CHANGELOG.md` and `CHANGELOG.zh-CN.md` separately.
2. **No in-flight work.** The tracked working tree is clean (`git status
   --porcelain` shows nothing apart from pre-existing untracked garbage); there
   is no active Comet change and no unfinished wave task.
3. **Local `main` matches `origin/main`.** After `git fetch origin`, both
   `git log main..origin/main` and `git log origin/main..main` are empty.
4. **The target tag `vX.Y.Z` does not exist.** `git tag -l vX.Y.Z` is empty
   **and** `git ls-remote --tags origin vX.Y.Z` is empty (local and remote both
   checked). The tag will point at the pushed `origin/main` HEAD — a tag never
   points at a commit that `main` does not contain.
5. **The version criteria are clear.** §3 must yield exactly one of
   MAJOR / MINOR / PATCH; if the rules cannot decide uniquely, this line is not
   satisfied.
6. **`./scripts/check.sh` is all green — re-run at release time.** A green run
   from an earlier moment does not count. Archiving: see §5.

## 3. Version Derivation Rules (MAJOR / MINOR / PATCH)

> Priority order — first match decides:
>
> 1. **MAJOR** — any entry is a breaking change: an incompatible change to the
>    public API, CLI, configuration, or database schema, or the removal of
>    external behavior/compatibility users could rely on.
> 2. **MINOR** — any entry adds a user-visible capability (Added), or makes a
>    user-visible improvement to existing behavior (Changed, and not an
>    internal implementation detail).
> 3. **PATCH** — everything else: bug fixes (Fixed/Security) and purely
>    internal changes (Changed/Removed entries with no user-visible impact —
>    internal cleanup, dead-code/dead-key removal, toolchain adjustments).

**Decision procedure.** Scan every category under `[Unreleased]` in **both**
CHANGELOG files → apply the priority order → if the two languages lead to
different levels, the criteria are unclear. Unclear criteria (the
"user-visible" impact cannot be determined, or the two files disagree) fail red
line §2-5 and take branch 3 of §1: stop and ask the maintainer.

**Removed is not automatically MAJOR.** Only removing external behavior, API,
or configuration that users could depend on is MAJOR. Internal cleanup — a
write path with no reader left, a copy key no code references — is PATCH.

**Worked example** (the repository at the time this protocol was written): the
current `[Unreleased]` holds a `check.sh` invocation hardening (Changed), a
dock `path_size` write removal plus dead-key removal (Removed), and two fixes
(Fixed). No MAJOR trigger, no Added → **PATCH (v1.2.1)**.

## 4. Version-Bearing Positions (15 Explicit + Hidden)

The version appears in 15 explicit positions across 8 files. The line numbers
below are the v1.2.0 baseline — re-locate them at release time (the
`release-bump.mjs` tool works by content, not by line).

| # | File | Position (v1.2.0 baseline) | Form |
|---|------|----------------------------|------|
| 1 | `Cargo.toml` | :6 | `[workspace.package] version = "1.2.0"`; workspace members (crates/core, crates/server, scripts) inherit via `version.workspace = true` — member files carry no literal version |
| 2 | `Cargo.lock` | :1555 | `generate-mock-trend` entry (name line at :1554) |
| 3 | `Cargo.lock` | :3163 | `repoharbor-core` entry (name line at :3162) |
| 4 | `Cargo.lock` | :3195 | `repoharbor-server` entry (name line at :3194) |
| 5 | `frontend/package.json` | :4 | `"version": "1.2.0"` |
| 6 | `frontend/package-lock.json` | :3 | root project version |
| 7 | `frontend/package-lock.json` | :9 | `packages.""` version (only these two are the root project version; the ~35 other `1.2.0` occurrences are third-party coincidences) |
| 8 | `README.md` | :10 | badge `version-1.2.0-green` |
| 9 | `README.md` | :14 | `**v1.2.0** · MIT License …` |
| 10 | `README.zh-CN.md` | :10 | badge |
| 11 | `README.zh-CN.md` | :14 | `**v1.2.0** · MIT 许可证 …` |
| 12 | `CHANGELOG.md` | :25 (created at release) | `## [X.Y.Z] - YYYY-MM-DD` heading |
| 13 | `CHANGELOG.md` | :784-785 (rewritten at release) | link region: `[Unreleased]` moved forward + new `[X.Y.Z]` line |
| 14 | `CHANGELOG.zh-CN.md` | :25 (created at release) | same as #12 |
| 15 | `CHANGELOG.zh-CN.md` | :704-705 (rewritten at release) | same as #13 |

`Cargo.lock` carries **three** workspace entries (`generate-mock-trend`,
`repoharbor-core`, `repoharbor-server`) — an earlier internal record said two;
committing a lockfile with only two entries updated would be inconsistent.

**Hidden positions — reverse grep (the `repoharbor.iss:11` lesson).** Forward
grep (searching for the *new* version number) can never find stale fallbacks
left behind by earlier releases. After the bump is complete and before the tag
is created — when `git describe --tags --abbrev=0` still returns the previous
tag — run:

```bash
git grep -n "$(git describe --tags --abbrev=0 | sed 's/v//')"
```

Triage the hits: CHANGELOG history sections and the link region = expected;
lockfile third-party coincidences = expected; UI mockup fake data
(`docs/comet/changes/**/mockups/*.html`) = expected; **any other hit = inspect
one by one.** A stale fallback can lag several versions behind (the `.iss:6`
Usage comment still references 0.7.1), so a strengthened variant loops over the
last few tags:

```bash
for t in $(git tag --sort=-creatordate | head -5); do git grep -n "${t#v}" || true; done
```

**Known hidden positions** (reported by `release-bump.mjs --verify` as
warnings, kept for manual cross-check): `scripts/installer/repoharbor.iss:11`
(`#define Version "1.1.0"` fallback), `scripts/build-release.ps1:57` (fallback
`0.6.2`), `scripts/build-release.sh:35` (fallback `0.6.0`), plus the `.iss:6`
Usage comment (0.7.1). They only take effect on non-CI paths (the CI path
overrides the version via `build-release.ps1` `/DVersion`) and have not tracked
any release since the v0.6/v0.7 era — fixing them is a separate cleanup task,
not a release gate.

**Optional hygiene (not a gate):** the README test-count badge (`596 + 266`)
is stale; check it opportunistically at release time.

**Tooling.** `node scripts/release-bump.mjs` covers the 15 explicit positions
with fail-fast once semantics (each replacement target must appear exactly
once). `--dry-run` previews the plan; `--verify` checks all 15 positions plus
the hidden ones (hidden mismatches are warnings, not failures — rationale in
the script header).

## 5. Pre-Release Gate

- Re-run `./scripts/check.sh` **at release time** in the release worktree and
  require `All checks passed (7/7)` — the gate of red line §2-6 is a
  release-time re-run, not an earlier green.
- **Archive the output**: save the full stdout outside the repository (the
  wave audit directory or the task record). `*.log` files are on the AGENTS.md
  Do-NOT-Commit list and must never be committed.
- Red → no tag, no push. Discard the uncommitted bump changes with
  `git restore .`, fix the cause, then restart the sequence.

## 6. Release Sequence

The order is fixed; steps may not be reordered or skipped.

0. **Scope check.** `git log $(git describe --tags --abbrev=0)..main --oneline`
   — every commit since the last tag must be covered by `[Unreleased]` entries.
   A commit no entry covers (e.g. a closeout commit landed after v1.2.0) is a
   scope ambiguity: stop and ask the maintainer.
1. **Version number.** `node scripts/release-bump.mjs X.Y.Z <previous>
   <YYYY-MM-DD>` (preview with `--dry-run` first). Manual alternative: edit the
   15 positions per the §4 table, then run `cargo build` to regenerate
   `Cargo.lock` (three workspace entries).
2. **Bilingual CHANGELOG promotion** (the tool does it; the manual path):
   insert a `## [X.Y.Z] - YYYY-MM-DD` section right after the
   `## [Unreleased]` heading, keep the new empty `[Unreleased]` shell (its
   category subsections move under the new heading), update two lines in each
   link region (move `[Unreleased]` forward, add the `[X.Y.Z]` line), and drop
   stale duplicate `[Unreleased]` link lines — the rule applies to both files;
   the zh file has the historical precedent.
3. **Reverse grep** (per §4) + `node scripts/release-bump.mjs --verify`.
4. **Commit.** Stage exactly the eight version-bearing files — never
   `git add .`:

   ```bash
   git add Cargo.toml Cargo.lock frontend/package.json frontend/package-lock.json CHANGELOG.md CHANGELOG.zh-CN.md README.md README.zh-CN.md
   ```

   Message: `chore(releases): bump version to X.Y.Z for <one-line theme>`
   (English, imperative, ≤72 chars, no trailing period).
5. **Annotated tag.** `git tag -a vX.Y.Z -m "vX.Y.Z: <theme>"` — first line
   `vX.Y.Z: <theme>`, optionally followed by a few bullet lines (the v1.2.0
   precedent: one subject line plus three bullets). A lightweight tag does not
   match the repository's existing tags.
6. **Re-verify main sync.** `git fetch origin`, then `git log main..origin/main`
   must be empty. The gate takes roughly eight minutes and `origin/main` may
   advance in that window; if it did, apply the §8 "push of main rejected" row
   (rebase onto the new `origin/main`, redo the §5 gate) before continuing.
7. **Push main first.** `git push origin main` — the tag's target commit must
   be reachable on the remote before the tag exists there.
8. **Push the tag.** `git push origin vX.Y.Z` (triggers the Build Release
   Artifacts workflow when the CI platform is reachable — conditional, §7).

## 7. Post-Release Verification

Two levels: local mechanical verification is mandatory and unconditional; CI
platform verification is conditional on the platform being confirmed reachable
(the repository's origin is hosted on Huawei CodeHub — whether the GitHub-side
workflow actually runs has not been confirmed).

**Local mechanical verification (mandatory — all four passing constitutes the
release completion criterion):**

1. Version consistency: `cargo metadata --no-deps --format-version 1 | jq
   '.packages[].version'` — all three crates at X.Y.Z. `jq` is a CI
   prerequisite, not a local one; without it,
   `node scripts/release-bump.mjs --verify` is the jq-free equivalent.
2. Tag alignment: `git rev-parse vX.Y.Z^{}` equals `git rev-parse origin/main`.
3. Dual CHANGELOG promotion check: the `[X.Y.Z]` section exists, the new
   `[Unreleased]` empty shell is kept, the link-region lines are updated, and
   no duplicate `[Unreleased]` link line remains.
4. `node scripts/release-bump.mjs --verify` returns PASS.

**CI platform verification (conditional — only when the platform is confirmed
reachable):** the tag's Build Release Artifacts workflow is green
(test → build-windows / build-linux → release) and the artifacts check out;
red → §8. Until the platform is confirmed, this does not block the release
completion determination, but the release record must state
"CI platform unconfirmed — artifact-level verification skipped".

**Optional, manual runtime smoke:** `curl http://localhost:8427/api/health`
reports X.Y.Z.

## 8. Failure and Rollback Paths

| Scenario | Handling |
|---|---|
| Pre-release gate (`check.sh`) red | No tag, no push; `git restore .` discards the uncommitted bump changes; fix the cause and restart §6 |
| Bump committed locally, not pushed | `git reset --hard HEAD~1` is allowed (purely local — the no-remote-rewrite rule is untouched) |
| Bump pushed to `main`, tag not pushed | Intermediate state (version on `main`, no tag). Trivial error → append a fix commit to `main`, then tag; the version number itself is wrong → commit a revert of the bump and let the next release correct it. **No force-push to `main`** |
| Push of `main` rejected (non-fast-forward) | `git fetch origin`, rebase onto the new `origin/main`, **redo the §5 pre-release gate** (no force-push), then continue |
| Tag push failed (network/permission) | Retry `git push origin vX.Y.Z` |
| Same-name tag already on the remote (race) | Stop; check where the remote tag points. **Never `git push --force` over a tag** |
| Tag pushed, CI red, build failed — GitHub Release not yet created (the release job needs both build jobs) *(CI conditional)* | Safe tag removal: `git push origin :refs/tags/vX.Y.Z` + `git tag -d vX.Y.Z`; fix `main` and re-run the whole protocol. Applies only when the CI platform is confirmed reachable |
| Defect found after the GitHub Release was created *(CI conditional)* | The tag and the Release stay untouched (history is immutable); fix on `main` and release X.Y.Z+1 per the protocol; a known-issues note may be appended to the Release notes. Applies only when the CI platform is confirmed reachable |
| Wrong version number, tag already created | Do not rewrite the tag; forward-fix (the next release corrects it) and record the mistake in the wave report |
