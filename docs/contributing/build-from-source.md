# Build from Source

## Prerequisites

- **Rust** 1.75+ (including `cargo`)
- **Node.js** 18+ (including `npm`)
- **Git** — installed and in your `PATH`

## Manual Build

```bash
# 1. Build the frontend (output to frontend/dist/)
cd frontend
npm install
npm run build
cd ..

# 2. Build the server (frontend embedded via rust-embed)
cargo build --release -p repoharbor-server

# 3. Run the server (default port 8427)
cargo run --release -p repoharbor-server

# Or specify a custom port:
cargo run --release -p repoharbor-server -- --port 3000
```

## Building Release Packages

Use the build scripts to create distributable artifacts for end users:

```bash
# Windows (PowerShell) — produces 3 artifacts:
#   1. Portable exe (renamed binary)
#   2. Portable ZIP (binary + start.bat + README.txt)
#   3. Installer exe (Inno Setup, requires ISCC.exe)
.\scripts\build-release.ps1

# Linux (Bash) — produces 2 artifacts:
#   1. .tar.gz archive (binary + start.sh + .desktop + README.txt)
#   2. Portable ZIP (binary + start.sh + README.txt)
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# Custom version and port:
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000

# Skip Inno Setup installer (Windows):
.\scripts\build-release.ps1 -SkipInstaller
```

Artifacts are output to the `dist/` directory with the naming convention: `repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

### Windows Prerequisites

- [Inno Setup 6](https://jrsoftware.org/isdl.php) — required to generate `setup.exe` (optional, automatically skipped if not detected)

### Linux Prerequisites

- `zip` command or Python 3 (either one suffices)

## Development Mode

Frontend development supports hot reloading:

```bash
# Terminal 1: Start the Rust API server
cargo run -p repoharbor-server

# Terminal 2: Start the Vite dev server (API requests proxied to :8427)
cd frontend
npm run dev
```

Open the Vite dev URL (typically `http://localhost:5173`) to edit the UI in real time.

## Running Tests

```bash
# All Rust unit tests
cargo test

# Frontend type checking
cd frontend && npx tsc --noEmit
```

## Contributing Guidelines

See the [Contributing Guide](contributing.md).
