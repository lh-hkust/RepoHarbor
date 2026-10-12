# Consolidated Lessons Learned: Subagent Engineering, Audit Methodology & Delivery Quality

> **Source documents**:
> 1. `progress-perception-subagent-lessons.md` — 11-round code audit of `feature-progress-perception` (138 issues found)
> 2. `ux-audit-methodology-sop.zh-CN.md` — 8-round UX delivery audit with 22 audit reports (136 issues, ~92% fix rate)
> 3. `ux-milestone-delivery-quality-retrospective.md` — 3-milestone delivery retrospective (v0.9.0 → v0.10.0 → v0.11.0)
>
> **Date**: 2026-10-12
> **Scope**: Any feature development using AI subagent parallel development + audit loop

---

## 1. Executive Summary

Three independent retrospectives covering 11+8+3 = **22 audit rounds**, **274+ total issues found**, and **3 version milestones** converge on the same core finding: **subagent execution capability is strong; the bottleneck is work methodology, not technical skill.** When scope is clear and verification is structured, 6 parallel subagents can complete 45 fixes + 20 tests in a single session. When scope is confused or verification is shallow, first-round completion rates drop to 22%.

---

## 2. Key Lessons Learned

### 2.1 What Worked

| Practice | Evidence | Source |
|----------|----------|--------|
| **6-7 parallel subagent source code audit** | ~8 issues found per round; core detection method | UX Audit SOP |
| **`cargo check` as first gate** | Caught 1 CRITICAL per run; near-zero cost, infinite ROI | UX Audit SOP |
| **Inno Setup script line-by-line analysis** | 18 issues in one pass | UX Audit SOP |
| **User real-device feedback** | 25 issues detected — highest discovery rate of any method | UX Audit SOP |
| **Batch parallel file reading** | Prevents "association omission" by keeping all context in one cognitive window | Subagent Lessons |
| **Explicit event design over heuristic patching** | R10 broke the R6-R9 fix-regress cycle by switching to `TaskStarted` event | Subagent Lessons |
| **Domain-method encapsulation in Context/Store** | Eliminates 34+ scattered `Map clone` patterns | Subagent Lessons |
| **Second-round efficiency when scope is clear** | v0.11.0 R2: 22% → 86% in one session with 6 parallel subagents | Delivery Retrospective |
| **Test-伴随 (test-accompanying) rule** | v0.11.0 R2 delivered 20 tests alongside 45 fixes | Delivery Retrospective |

### 2.2 What Didn't Work

| Anti-pattern | Evidence | Source |
|--------------|----------|--------|
| **"Done" declaration without verification** | v0.9.0: claimed done, `cargo check` FAILED; v0.11.0: claimed done, actual 22% | Delivery Retrospective |
| **Source code audit ≠ runtime verification** | v0.10.0: deep audit passed, user install crashed (3 CRITICAL + 7 HIGH missed) | UX Audit SOP |
| **i18n audit stopped at `t()` call existence** | ISL file existed but content was all English (409 lines) | Delivery Retrospective |
| **Fix-regress恶性循环** | R6-R9: each fix introduced a new defect; 4 consecutive cycles | Subagent Lessons |
| **"Fake fix" — marked fixed but not actually fixed** | 8/136 items (~6%) marked "fixed" but incomplete; 3 caught by user testing | UX Audit SOP |
| **Parallel silos — duplicate components** | Two `StatusDot` components with incompatible APIs; `DockBar` reimplemented `DockIcon` logic | Delivery Retrospective |
| **Zero tests in first two milestones** | v0.9.0: 0 tests; v0.10.0: 0 tests; debt paid in v0.11.0 R2 | Delivery Retrospective |
| **Knowledge not transferred across milestones** | v0.10.0's ISL lesson reappeared in v0.11.0 as new CRITICAL | Delivery Retrospective |
| **Architecture debt deferred across rounds** | I15/I7/A5 persisted from R3 to R11 (9 rounds); Map clone grew from 17 → 43 sites | Subagent Lessons |

---

## 3. Audit Methodology and SOP Patterns

### 3.1 Six-Dimension Audit Framework

| Dimension | Focus | Coverage Achieved | Key Gap |
|-----------|-------|-------------------|---------|
| D1 Code Quality | Compile, types, lint, dead code | 80% | `clippy pedantic` not run |
| D2 Functional Correctness | Completeness, boundaries, error handling, API contracts | 75% | Frontend-backend contract not verified |
| D3 Experience Quality | i18n real-device, responsive, a11y, interaction intuition | **25%** | i18n real-device, installer real-device all missed |
| D4 Engineering Standards | Build scripts, dependencies, logging | **0%** | Build scripts, deprecated deps all missed |
| D5 Delivery Completeness | Version, CHANGELOG, docs, .gitignore | 90% | Basically covered |
| D6 Security | Auth, injection, XSS, sensitive info | 10% | Not systematized |

**Critical finding**: D3 and D4 were the two biggest blind spots. All 6 user-reported missed issues fell in these dimensions.

### 3.2 Six-Layer Audit Depth Model

| Layer | Name | Coverage | Breakthrough Action |
|-------|------|----------|---------------------|
| L0 | Compile pass | ✅ Full | Add `cargo clippy -W pedantic` |
| L1 | Code existence | ✅ Full | Semantic search + AST analysis |
| L2 | Code correctness | ✅ Full | Understand runtime behavior |
| L3 | Interaction experience | ❌ Severely lacking | **Real-device run + browser simulation** |
| L4 | Engineering completeness | ❌ Completely missing | **Execute full build chain** |
| L5 | User scenario verification | ❌ Completely missing | **E2E automated testing** |

**Core lesson**: No matter how thorough L2 is, it cannot find L3-L5 problems. `t()` call exists ≠ language switch actually works; `.iss` syntax correct ≠ installer runs without crashing.

### 3.3 Three-Phase Progressive Audit SOP

```
Phase 1: Quick Gate (30 min)
  6 Gates — any failure = reject, no subagent audit launched
  G1: cargo check | G2: npm run build | G3: npm test
  G4: version consistency | G5: CHANGELOG bilingual | G6: build-release.ps1 execution
          │ All pass
          ▼
Phase 2: Module Deep Audit (2-4 h)
  9 parallel subagents:
  M1-M6: Per-module fix verification (file path + line + logic)
  X1: Cross-module consistency (duplicate components, i18n symmetry, color compliance, dead code)
  X2: Engineering standards (dependency audit, logging, Git history)
  X3: Installer full chain (.iss line-by-line + .isl content + real-device simulation)
          │ CRITICAL=0 and HIGH=0
          ▼
Phase 3: Real-Device Verification (1-2 h)
  V1: Installer real-device (language select → wizard → install → changelog → done)
  V2: i18n real-device (switch language → verify all pages)
  V3: Responsive real-device (3 viewports → verify layout)
  V4: Build chain verification (full build → analyze warnings → check artifacts)
```

### 3.4 Audit Tool Discovery Rate Ranking

| Rank | Method | Discovery Rate | ROI |
|------|--------|---------------|-----|
| 1 | User real-device feedback | 25 items/time | Infinite (passive, zero cost) |
| 2 | `cargo check` compile | 1 CRITICAL/run | Extremely high (1 command) |
| 3 | Inno Setup script line analysis | 18 items/time | High |
| 4 | 7-path parallel subagent source review | ~8 items/round | Medium |
| 5 | Cross-module consistency scan | 5 items/round | Medium |
| 6 | Color compliance scan | 1 item/time | Medium |
| 7 | i18n key symmetry check | 4 items/time | Medium |
| 8-9 | `npm run build` / `npm test` | 0 items | Confidence gate (still valuable) |

---

## 4. Delivery Quality Patterns

### 4.1 Milestone Comparison

| Metric | v0.9.0 (P0×19) | v0.10.0 (P1×35) | v0.11.0 (P2/P3×58) |
|--------|---------------|-----------------|---------------------|
| First-round completion | 63% | 77% | **22%** |
| Final completion | 95% | 89% | 86% |
| Audit rounds | 2 | 3-4 | 2 |
| First-round CRITICAL | 1 (compile block) | 0 | 1 (ISL all English) |
| New defects introduced | 8 | 12 | 9 |
| Tests added | 0 | 0 | 20 (R2 only) |
| Subagent count | 6 | 7 | 6 (R2) |

### 4.2 Why v0.11.0 First Round Was Only 22%

**Root cause**: Not scale or complexity — it was **scope confusion**. The dev team treated "fixing last round's audit leftovers" as "completing this round's milestone." 39 of 58 P2/P3 items were never touched.

### 4.3 Why v0.11.0 Second Round Jumped to 86%

1. **Scope clear**: 60 concrete tasks (15 deep review + 45 unfixed)
2. **6 parallel subagents**: 8-10 items each
3. **Four-layer verification**: tsc + vitest + cargo check + npm build
4. **Test-accompanying**: 20 tests delivered with fixes

**Insight**: Execution capability is not the bottleneck. Scope management and verification mechanism are.

### 4.4 Five-Layer Verification Protocol

| Layer | Method | Applicable When |
|-------|--------|-----------------|
| L1 Compile | `cargo check` + `tsc --noEmit` | All Rust/TS changes |
| L2 Test | `vitest run` + `cargo test` | All logic changes |
| L3 Build | `npm run build` + `cargo build --release` | Before release |
| L4 Content | i18n key scan + file content sampling | i18n/installer/config changes |
| L5 Runtime | Installer real-device + browser manual test | Installer/desktop/cross-component |

---

## 5. Subagent Team Organization Insights

### 5.1 Role Model

| Role | Responsibility | Boundary |
|------|---------------|---------|
| **Main Agent** | Task decomposition, implementation, verification, commit | Never black-box delegate code changes; all edits done by main agent |
| **Exploration Agent** | Deep information gathering, pattern recognition | Read-only, returns structured data |
| **Audit Agent** | Independent quality review | Never sees implementation process; only reviews code results |
| **Integration Agent** (new) | Cross-module consistency, shared component registry, pre-merge full verification | Scans for duplicates, checks adoption rate, runs full build |

### 5.2 Information Flow

```
User instructions
  ↓
Main Agent: Decompose → Todo list
  ↓
Main Agent: Batch parallel read all related files (global cognition)
  ↓ (optional: complex analysis)
Exploration Agent: Deep analysis → structured data
  ↓
Main Agent: Implement based on complete information
  ↓
Main Agent: Full verification (L1-L5 as needed)
  ↓
Main Agent: Commit + push
  ↓ (optional: quality gate)
Audit Agent: Independent review
  ↓
Integration Agent: Cross-module scan + consistency check
```

### 5.3 Optimal Subagent Configuration

**9-path parallel** (beyond 9, no additional benefit):
- M1-M6: Per-module fix verification
- X1: Cross-module consistency
- X2: Engineering standards
- X3: Installer full chain

### 5.4 Key Principles

1. **Main agent never outsources code changes** — context breaks when subagent edits code
2. **Exploration agent is read-only** — prevents parallel modification conflicts
3. **Audit agent is physically isolated from development** — prevents confirmation bias
4. **Todo is a contract, not a memo** — each item must pass verification before marking complete
5. **"Search before build" rule** — before creating a new component, search for existing similar ones

---

## 6. Recurring Problems and Anti-Patterns

### 6.1 Anti-Pattern Quick Reference

| Anti-Pattern | Symptom | Detection | Prevention |
|--------------|---------|-----------|------------|
| **Scope confusion** | First-round completion < 50% | Task coverage diff | Task batching protocol |
| **Compile-blind commit** | CRITICAL compile error | `cargo check` / `tsc` | L1 verification gate |
| **Content fake-fix** | File exists but content wrong | Content sampling | L4 verification |
| **Parallel silos** | Duplicate components/logic | Cross-module scan | Integration subagent |
| **Audit ceiling** | Runtime issues missed | Real-device test | L5 verification |
| **Test debt** | Zero tests added | Coverage gate | Test-accompanying rule |
| **Mockup violation** | Hardcoded colors/spacing | Design system diff | Mockup checklist |
| **Knowledge fracture** | Same error type repeats | Prior-lesson compliance check | Milestone startup checklist |
| **Fix-regress cycle** | Each fix introduces new defect | Regression testing | Full verification after fix |
| **Architecture debt deferral** | Tech debt grows across rounds | Debt tracking per round | At least 1 debt item per round |
| **Heuristic patching** | Same problem fixed 3+ times | Issue recurrence tracking | Redesign after 3rd recurrence |
| **"Done" without evidence** | Claimed done, actually not | Evidence-based verification | Self-verify protocol |

### 6.2 Root Cause Distribution (from 11-round audit, 138 issues)

```
Design flaws      24%  ████████████████████████  ← Most fatal: architecture not thought through
Incomplete fix    14%  ██████████████            ← Fixed symptom, not root cause
Copy-paste        14%  ██████████████            ← Duplicate code → sync modification missed
Test missing      14%  ██████████████            ← No tests = no confidence
Concurrency blind 12%  ████████████              ← SSE/WebSocket races ignored
Association miss  10%  ██████████                ← Changed API, missed consumers
Shallow analysis   8%  ████████                  ← Didn't understand data model
Verification miss  6%  ██████                    ← Didn't run compile before commit
```

**Core diagnosis**: Not lack of ability, but **methodology deficiency** — start coding without building global cognition; commit after one change without verifying associated impact.

---

## 7. Recommendations for Future Iterations

### 7.1 Seven Transferable Engineering Principles

1. **Build dependency graph before, verify residue after** — `grep` all references before changing; `grep` old API after changing to confirm zero residue
2. **Breaking change consumers are first priority** — API change + consumer update + test mock update in same batch
3. **Batch parallel reading for global cognition** — read all related files in one tool call to keep them in the same cognitive window
4. **Domain encapsulation over raw state exposure** — Context/Store exposes domain methods (`updateTaskProgress(id, val)`), not raw setters (`setTaskProgress(prev => ...)`)
5. **Synchronous read for race guards** — use Ref/direct reference, not useState values, for check-then-act patterns
6. **Todo is a contract** — completion requires: code modified + compile pass + test pass + grep zero residue
7. **Full verification chain, none skippable** — format → lint → compile → test → manual review

### 7.2 Recommended Workflow for All Feature Development

```
Phase 0: Scope Confirmation (pre-work)
  - Input: milestone requirements + prior audit leftovers
  - Output: task batch table (① leftover fixes ② new requirements ③ consistency hardening)
  - Gate: task coverage ≥ 90%, subagent confirms acceptance criteria per item

Phase 1: Parallel Implementation (6 subagents)
  - Each: read tasks + "search before build" + implement + write tests + self-verify (tsc + vitest)

Phase 2: Integration Verification (7th subagent)
  - Cross-module duplicate scan + shared component adoption + i18n symmetry + full build + content validation

Phase 3: Audit Loop (independent audit subagent)
  - Source review + compile + content check + runtime verification + cross-module scan + prior-lesson compliance

Phase 4: Fix + Re-audit
  - Fix all blocking + suggestion items → full verification → re-audit → confirm completion
```

### 7.3 CI Automated Gate Checklist

```yaml
ci_gates:
  - cargo_check (block)
  - cargo_clippy -- -D warnings -W clippy::pedantic (block)
  - npm_ci_and_build (block)
  - npm_test (block)
  - npm_audit --audit-level=high (block)
  - cargo_audit (block)
  - build_release_ps1 (warn, not block)
  - version_consistency_check (block)
  - changelog_bilingual_check (block)
```

### 7.4 Efficiency Optimization Targets

| Metric | Current | Target | Path |
|--------|---------|--------|------|
| Convergence rounds | 8 | ≤4 | Pre-gates + self-verify |
| First-round fix rate | 22%-77% | ≥80% | Self-verify protocol |
| Per-round discovery | ~8 items | ≥15 items | Add dimensions + tools |
| Miss rate | 6 items | ≤1 item | Real-device + build chain |
| Regression rate | 34%-42% | ≤10% | Post-fix regression testing |
| Fake-fix rate | ~6% | ≤1% | Evidence-based verification |
| Dimension coverage | 38% (D1+D2) | ≥90% | Include D3-D6 |
| Depth coverage | L0-L2 | L0-L5 | Add L3-L5 |
| Real-device verification | 0% (all passive) | ≥80% | Active real-device process |

### 7.5 Knowledge Management

1. **Milestone startup checklist**: Each new milestone must read and confirm prior milestone's lessons (this document)
2. **Lesson tracking mechanism**: Each lesson should be tracked in subsequent audit reports — "prior lesson compliance check" section
3. **Blind spot library**: Continuously accumulate known blind spots and breakthrough strategies; load before each audit
4. **Pattern library**: Common defect patterns (fake fix, component duplication, etc.) injected into subagent prompts
5. **Regression library**: Fix-regress history data to evaluate fix risk and prioritize regression testing

---

## 8. The "Three-Strike" Rule

> When a problem has been "fixed" 3 times and still recurs, **stop patching and redesign.**

Evidence: The `sync_progress` event chain was patched from R1 to R9 (6 rounds) without resolution. It was only fixed in R10 by abandoning heuristic conditions and adopting an architecturally correct solution (explicit `TaskStarted` event variant).

This applies to:
- API mismatches (key type confusion: `task_id` vs `item_id`)
- Concurrency guards (useState vs useRef)
- State management (raw setter vs domain method)
- Any recurring defect pattern

---

## 9. Conclusion

The three retrospectives paint a consistent picture:

1. **Subagent execution capability is strong** — when scope is clear, 6 parallel agents can deliver 45 fixes + 20 tests in one session
2. **The bottleneck is methodology, not technology** — design flaws (24%), incomplete fixes (14%), and copy-paste errors (14%) are all preventable with structured workflows
3. **Audit depth determines delivery quality ceiling** — source code audit (L2) found 112 issues but missed installer crashes, i18n failures, and build script warnings
4. **User feedback is the highest-efficiency audit method** (25 items/time) but is passive and lagging — active real-device verification must replace it
5. **Knowledge must transfer across milestones** — without explicit handoff, each milestone repeats the previous one's mistakes
6. **Pre-gates + self-verify can cut convergence rounds by 50%** (8 → 4) and reduce miss rate by 80%
7. **Architecture debt is compound interest** — every new consumer adds another `Map clone`; every deferred refactor makes the next change harder

> **The goal for the next feature: reduce audit rounds from 11 to ≤3, first-round completion from 22% to ≥80%, and user-reported misses from 6 to ≤1.**
