# Contributing to RepoHarbor

The full contribution guide — including Git commit conventions, branch management,
code comment rules, pre-commit checklist, and AI coding agent guidelines — has moved to:

**[docs/contributing/contributing.md](docs/contributing/contributing.md)**

## Quick Reference

- Commit format: `<type>(<scope>): <subject>` (Conventional Commits)
- Branch naming: `<type>/<kebab-case-description>`
- All commits and comments must be in English
- Pre-commit: `cargo fmt --check && cargo clippy -- -D warnings (cargo test is manual, run before PR)`
- Release protocol: [docs/contributing/versioning.md](docs/contributing/versioning.md) — version bumps only under its gates

See the full guide for details.
