# Task 1: Project Scaffolding

**Files:**
- Create: `Cargo.toml`, `crates/core/Cargo.toml`, `crates/core/src/lib.rs`
- Create: `crates/server/Cargo.toml`, `crates/server/src/main.rs`
- Create: `crates/desktop/Cargo.toml`, `crates/desktop/src/main.rs`
- Create: `frontend/package.json`, `frontend/vite.config.ts`, `frontend/index.html`, `frontend/src/main.tsx`
- Create: stub module files for all `crates/core/src/*.rs`

**Interfaces:**
- Produces: workspace structure that all subsequent tasks build upon

- [ ] **Step 1: Create workspace root Cargo.toml**

```toml
[workspace]
members = ["crates/core", "crates/server", "crates/desktop"]
resolver = "2"

[workspace.dependencies]
tokio = { version = "1", features = ["full"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
sqlx = { version = "0.8", features = ["runtime-tokio", "sqlite", "macros", "migrate"] }
axum = "0.7"
tower = "0.5"
tower-http = { version = "0.6", features = ["fs", "cors"] }
thiserror = "1"
anyhow = "1"
uuid = { version = "1", features = ["v4", "serde"] }
chrono = { version = "0.4", features = ["serde"] }
walkdir = "2"
tempfile = "3"
dirs = "5"
rust-embed = "8"
async-trait = "0.1"
mime_guess = "2"
```

- [ ] **Step 2: Create crates/core/Cargo.toml**

```toml
[package]
name = "repomirror-core"
version = "0.1.0"
edition = "2021"

[dependencies]
tokio = { workspace = true }
serde = { workspace = true }
serde_json = { workspace = true }
sqlx = { workspace = true }
thiserror = { workspace = true }
anyhow = { workspace = true }
uuid = { workspace = true }
chrono = { workspace = true }
walkdir = { workspace = true }
tempfile = { workspace = true }
dirs = { workspace = true }
async-trait = { workspace = true }
```

- [ ] **Step 3: Create crates/core/src/lib.rs with module declarations**

```rust
pub mod config;
pub mod db;
pub mod error;
pub mod git;
pub mod license;
pub mod models;
pub mod paths;
pub mod repository;
pub mod sync;
```

- [ ] **Step 4: Create crates/server/Cargo.toml**

```toml
[package]
name = "repomirror-server"
version = "0.1.0"
edition = "2021"

[dependencies]
repomirror-core = { path = "../core" }
tokio = { workspace = true }
serde = { workspace = true }
serde_json = { workspace = true }
sqlx = { workspace = true }
axum = { workspace = true }
tower = { workspace = true }
tower-http = { workspace = true }
thiserror = { workspace = true }
anyhow = { workspace = true }
uuid = { workspace = true }
chrono = { workspace = true }
rust-embed = { workspace = true }
mime_guess = { workspace = true }
async-trait = { workspace = true }

[dev-dependencies]
tempfile = { workspace = true }
reqwest = { version = "0.12", features = ["json"] }
```

- [ ] **Step 5: Create crates/server/src/main.rs (minimal)**

```rust
fn main() {
    println!("repomirror-server placeholder");
}
```

- [ ] **Step 6: Create crates/desktop/Cargo.toml + main.rs**

```toml
[package]
name = "repomirror-desktop"
version = "0.1.0"
edition = "2021"
```

```rust
fn main() {
    println!("repomirror-desktop placeholder — Phase 5");
}
```

- [ ] **Step 7: Create stub module files for core (empty modules so workspace compiles)**

Create each file as empty: `config.rs`, `models.rs`, `repository.rs`, `db.rs`, `sync.rs`, `git.rs`, `license.rs`, `error.rs`, `paths.rs`

- [ ] **Step 8: Verify cargo build succeeds**

Run: `cargo build`
Expected: Compiles with no errors

- [ ] **Step 9: Initialize frontend**

Run: `npm create vite@latest frontend -- --template react-ts`

Edit `frontend/package.json` to ensure react 18 deps. Then run: `cd frontend && npm install`

- [ ] **Step 10: Configure vite.config.ts with API proxy**

```typescript
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api': { target: 'http://localhost:8080', changeOrigin: true },
    },
  },
  build: { outDir: 'dist' },
})
```

- [ ] **Step 11: Verify npm run dev starts**

Run: `cd frontend && npm run dev`
Expected: Vite dev server starts on http://localhost:5173

- [ ] **Step 12: Commit**

```bash
git add Cargo.toml crates/ frontend/
git commit -m "feat: scaffold 3-crate workspace and Vite frontend"
```
