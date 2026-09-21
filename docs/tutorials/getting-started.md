# Getting Started

## System Requirements

| Requirement | Details |
|------|------|
| **OS** | Windows 10+ (64-bit), Linux (x64/arm64), or macOS (x64/arm64) |
| **Git** | Must be installed and available in `PATH` |
| **Network** | Access to `github.com` |
| **Disk** | ~20MB for the app + space for mirrored repositories |

## Download & Install

Go to the [Releases page](../../releases) to download (or run `scripts/build-release.ps1` / `scripts/build-release.sh` to build locally).

### Windows

Three artifacts to choose from:

- `repoharbor-v0.4.0-windows-x64-setup.exe` — Installation wizard with shortcuts, protocol associations, and auto-start
- `repoharbor-v0.4.0-windows-x64-portable.exe` — Single-file executable, just double-click to run
- `repoharbor-v0.4.0-windows-x64-portable.zip` — ZIP archive with launch scripts

**Installer:** Run setup.exe and follow the wizard. The installer auto-detects fresh/upgrade mode and reuses the previous path on upgrade. It checks for port 8427 conflicts before installation, and offers "Run now" and "View instructions" options when done. No administrator privileges required.
**Portable:** Extract the ZIP and run `start.bat`, or directly run the portable `.exe`.

### Linux

Two artifacts to choose from:

- `repoharbor-v0.4.0-linux-x64.tar.gz` — Tarball with binary, launch scripts, and .desktop desktop file
- `repoharbor-v0.4.0-linux-x64-portable.zip` — ZIP archive with binary and launch scripts

Extract and run `./start.sh`.

## Launch

Open `http://localhost:8427` in your browser.

## Private Repository Configuration

Ensure your local Git is already authenticated (SSH keys or credential helper). RepoHarbor does not store any tokens.

## Next Steps

- [Basic Usage](basic-usage.md) — Learn the full workflow from creating docks to adding repositories and syncing
