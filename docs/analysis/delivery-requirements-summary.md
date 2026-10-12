# RepoHarbor Delivery Requirements Summary

> Consolidated from: `RepoHarbor-交付要求.md`, `RepoHarbor-1.0发布.md`, `RepoHarbor-1.0缺陷挖掘.md`

---

## 1. Delivery Requirements

### 1.1 Branch Naming & Workspace Management

| Rule | Detail |
|------|--------|
| Branch names | **No dates/timestamps** in branch names — use descriptive feature-based names |
| Worktree directories | Place under `.worktree/` in the project root; **no dates/timestamps** in directory names (allows reuse across non-parallel changes) |
| Source branch retention | **Do NOT delete** source branches after merge — keep them for reference |
| Merge strategy | Squash merge into `main`; push to remote; **no PR creation** — direct merge |
| Cross-branch sync | Before merging into `main`, fetch and merge latest `main` into the current feature branch first |
| Temporary files | Clean up all temporary files before commit; work only in current workspace or `TEMP` env directory — never create files in arbitrary directories |

### 1.2 Commit Conventions

- Follow conventional commit format: `<type>(<scope>): <subject>`
- Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`
- Scopes: `core`, `server`, `desktop`, `frontend`, `config`, `sync`, `releases`, `db`, `api`, `docs`, `deps`, `ui`, `mui`, `installer`, `stats`, `workflow`, `scripts`
- English ONLY, imperative mood, lowercase first letter, max 72 chars, no trailing period
- No merge commits — use squash merge
- Stage specific files only: `git add <file1> <file2>` — **never** `git add .`

### 1.3 Development Workflow (Subagent-Based)

1. **Isolation**: Use worktree + new branch for each change/task
2. **Development**: Dispatch subagents for implementation (including pre-review)
3. **White-box review**: Use independent subagent to audit code completeness against original spec
4. **Integration testing**: Run 2 rounds — API-based and browser/page-based (use `localhost` not `127.0.0.1` to avoid proxy interception)
5. **Regression testing**: Cover new features AND previously implemented features; update regression test cases for newly found typical issues
6. **Issue tracking**: Register each problem as an Issue ticket; output test reports grouped by change
7. **Manual E2E**: Only output E2E test cases for human execution when scenarios truly require manual testing
8. **Documentation**: After all tests pass, refresh README and relevant docs; mark Roadmap items as complete
9. **Rebuild & restart**: After each defect-fix round, correctly build and restart the service

### 1.4 Cross-Review Protocol

- Organize subagents to cross-review from multiple angles:
  - **Frontend**: interaction, visual, usability
  - **Backend**: resource consumption, efficiency, stability, data model, process communication
  - **DevOps**: CI/CD build
  - **Edge cases**: exceptions, boundary conditions
- Design phase: cross-review rationality, completeness, logical self-consistency, consistency, technical feasibility
- Implementation phase: cross-review completeness, defects, data consistency, technical feasibility
- Large-scope defects: require agent mutual review before decision; escalate to human only when unresolvable

### 1.5 Defect Handling

- Dispatch subagents to fix defects; **review all fix results**
- For large-scope defects needing decisions: agents review each other, select best approach, escalate to human only when truly stuck
- After each defect-fix round: rebuild and restart service
- Continuously maintain regression test cases — evaluate whether human-found issues should be added to regression suite
- Record complex optimization items separately (e.g., in Roadmap) to avoid losing track; analyze against original requirements (requirements are "visions" not "demands" — synthesize and analyze)

---

## 2. Release Process & Version Numbering

### 2.1 Version Planning

- Iterate through milestone versions (e.g., `0.7.0` → `0.9.0` → `0.10.0` → `0.11.1`) toward a `1.0.0` release
- Assess readiness: when core features and necessary auxiliary features are basically complete, publish a formal version (`1.0.0`)
- Original concept documents located at: `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\original-concept\`

### 2.2 Release Artifacts

- **GitHub About content**: Consider length, content (slogan), bilingual needs, mainstream project conventions
- **Promotional copy**: Output to `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\popularize\`
  - Sources: project docs (design philosophy, usage docs), UX audit reports
  - Angles: feature dimension, pain-point solving, excellent UX highlights
  - Platforms: Xiaohongshu (text in images + body, tags, topics), Douyin (minimal text, tags), V2EX, GitHub-based promotion spaces (e.g., `https://github.com/ruanyf/weekly/issues`)

### 2.3 Pre-Release Checklist

1. All integration tests pass (API + browser)
2. All regression tests pass
3. README and docs updated with new feature descriptions
4. Roadmap items marked as complete
5. Service correctly built and restarted
6. Commit conventions verified (pre-commit hook: `cargo fmt --check && cargo clippy -- -D warnings`)
7. No secrets, debug statements, commented-out code in staged changes

---

## 3. Defect Mining Approach & Methodology

### 3.1 Continuous Flywheel Loop

Design a **self-driving loop** that continuously discovers defects/requirements and iterates:

```
Select audit angle (defect / UX experience / value breakpoint / new feature)
    ↓
Mine defects → Output audit report
    ↓
Assign dev team to fix (via Comet workflow)
    ↓
Review scope & design rationality/completeness during process
    ↓
Loop until all defects fixed
    ↓
Publish defect-fix version per version spec
    ↓
Discover UX optimization items → Form optimization requirements
    ↓
Assign dev team to deliver (via Comet workflow)
    ↓
Review requirement solutions during process
    ↓
Loop until optimization requirements delivered
    ↓
Publish feature version per version spec
    ↓
Independently evaluate efficiency (development + audit)
    ↓
Reorganize subagent teams if needed; summarize lessons learned
```

### 3.2 Team Composition

The self-driving team should include these roles/functions:

1. **Defect mining** — systematic discovery of bugs and issues
2. **UX & experience audit** — divergent thinking, cross-domain analogy, borrowing, critique
3. **Delivery review** — assess completion quality
4. **Code & architecture design review** — structural assessment
5. **Decision/think-tank** — spec completeness, solution rationality, necessary research, plan feasibility, acceptance coverage
6. **Human escalation** — only when the team cannot decide, escalate to human engineer

### 3.3 Audit Sources & References

- Audit reports: `D:\GitRepo\l00511986\RepoHarbor-audit\docs\audit\` and `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\`
- Historical human input: `RepoHarbor-0.7.0UX审计.md`, `RepoHarbor-混合同步策略与进度感知.md`, `RepoHarbor-0.7.0缺陷审计.md`
- Lessons learned from high-performing teams: `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\lessons-learned\`
- Historical session IDs: `0.9.0` = `ses_ffe5ee4aace08ffe4MUf38LDzWCMjs`, `0.10.0` = `ses_ffe5edfe32fbcffeljvS9zWqfgV8Wo`

### 3.4 Analysis of Recurring Issues

- High-frequency problems indicate systemic issues in audit clarity or phase splitting
- Multi-round fix-audit cycles may indicate: unclear audit reports, unreasonable phase splitting, or dev team "head-not-tail" approach — unclear solutions, insufficient root-cause analysis, unconsidered关联影响 (correlated impact)
- Continuously evaluate and improve audit methods

### 3.5 Tooling & Knowledge Sediment

- Use `skill-creator` to sediment experience into skills (follow progressive disclosure principle — only sediment high-value content)
- Install necessary & effective tools: skills, MCP, API docs
- Sediment utility scripts generated during audits
- Fully utilize available tools: internet search, open-source projects (clone to `D:\OpenSource`, organized as `owner/repo`)
- Prefer official documentation and community Q&A over local source code for framework API understanding

---

## 4. Quality Gates & Acceptance Criteria

### 4.1 Pre-Commit Gates (Automated)

| Gate | Command | Enforced By |
|------|---------|-------------|
| Format check | `cargo fmt --check` | pre-commit hook |
| Lint | `cargo clippy -- -D warnings` | pre-commit hook |
| Commit message | Conventional format, English-only, no CJK, no trailing period | commit-msg hook |

### 4.2 Pre-Merge Gates (Manual)

| Gate | Description |
|------|-------------|
| Unit tests | `cargo test` — must pass before PR |
| Frontend build | `cd frontend && npm ci && npm run build` — if frontend changed |
| Frontend tests | `cd frontend && npm test` |
| Code review | Subagent cross-review of completeness, defects, data consistency |
| Integration tests | 2 rounds: API-based + browser-based |
| Regression tests | New features + previously implemented features |
| Staged diff check | No secrets, debug statements, commented-out code, `console.log`/`dbg!`/`println!`/`eprintln!` |

### 4.3 Browser UI Verification

- `start_browser_session` → open page
- `get_browser_logs` → check for runtime JS errors
- `query_dom_and_metrics` → health probe for missing/overlapping elements
- **Zero console errors AND zero health probe anomalies** required before declaring success
- If errors found: analyze root cause (data format mismatch, lifecycle issue, CSS conflict), fix source, re-verify

### 4.4 Acceptance Flow

1. Subagent develops (with pre-review)
2. Independent subagent white-box reviews code against spec → push to 100% completion
3. 2 rounds integration testing (API + browser)
4. Register issues as Issue tickets; output test reports
5. If manual testing needed: output E2E test cases with feature scope description
6. Test reports and manual test cases stored in separate directory, grouped by change
7. All tests pass → refresh docs → mark Roadmap complete
8. Archive change; merge latest `main` into branch; squash merge into `main`; push both; clean worktree build cache

---

## 5. Version Planning & Release Rules

### 5.1 Milestone Progression

- Versions progress through iterative milestones (`0.7.0` → `0.9.0` → `0.10.0` → `0.11.1` → `1.0.0`)
- Each milestone: develop → review → test → fix loop → publish
- Defect-fix versions: released after all defects from audit are resolved
- Feature versions: released after UX optimization requirements are delivered
- `1.0.0`: published when core features and necessary auxiliary features are basically ready

### 5.2 Archive & Merge Flow

1. Complete archiving of the change
2. Merge latest `main` branch into current feature branch
3. Squash merge feature branch into `main`
4. Push both branches to remote (feature branch NOT deleted)
5. Do NOT create PR — direct merge
6. Clean worktree build cache
7. For parallel work: other teams' work in other worktree branches should be fetched and merged before merging into `main`

### 5.3 Data Preservation During Testing

- When testing from initial state: backup or export existing program data (not synced files) first
- After verification: re-import the data
- Test execution reports: **NOT committed** to repo (see Test Artifacts Policy in AGENTS.md)

---

## 6. Experience Summary & Lessons Learned

- First delivery round typically has low completion rate — many omissions and defects found
- Second delivery round performs better
- Teams with more review rounds may have workflow issues — analyze causes
- Compare across milestones for quality/efficiency differences
- Output lessons-learned briefs to `D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\lessons-learned\`
- Reports should be concise but indicate the source of experience (e.g., "progress-perception requirement")
- Must be inspiring — should help other feature development, maintain or exceed current efficiency
- Consider: team role definition, subagent collaboration, acceptance mechanisms

---

## 7. Key Principles

1. **Isolation**: worktree + branch per change; no dates in names
2. **Squash merge**: into `main` only; no PRs; source branches retained
3. **Cross-review**: multiple subagent perspectives before, during, and after development
4. **Two-round testing**: API + browser, covering new and regression
5. **Continuous flywheel**: self-driving defect discovery → fix → release loop
6. **Human escalation**: only for decisions the agent team truly cannot make
7. **Knowledge sediment**: lessons learned → skills (progressive disclosure, high-value only)
8. **Control theory**: like k8s — gradually converge toward consistency, eventually consistent
