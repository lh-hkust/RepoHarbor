# Task 15: Integration — Build Pipeline and E2E Verification

## Objective
Modify `main.tsx` to mount the App component, verify the full build pipeline (frontend + server), and commit. E2E tests (Steps 4-10) are deferred to manual testing since they require a running server, browser interaction, and real git operations.

## Context
- Working directory: `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`
- Branch: `feature/20260817/core-sync-engine`
- Base commit: 6eca770

## Current main.tsx (placeholder)
```tsx
import React from 'react'
import ReactDOM from 'react-dom/client'

function App() {
  return <div>RepoMirror</div>
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
```

## Step 1: Modify frontend/src/main.tsx
Replace the placeholder with:
```tsx
import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>
);
```

## Step 2: Build frontend
Run: `cd frontend && npm run build`
Expected: `frontend/dist/` contains `index.html` and `assets/` with JS and CSS bundles.
Note: `frontend/dist/` currently has placeholder files (index.html, .gitkeep) that were force-tracked for rust-embed. The build will overwrite index.html with the real Vite output.

## Step 3: Build server (release)
Run: `cargo build --release -p repomirror-server`
Expected: Binary at `target/release/repomirror-server.exe` (Windows)

## Steps 4-10: E2E Tests — DEFERRED
These steps require:
- A running server process (`./target/release/repomirror-server.exe --port 8080`)
- Browser interaction (clicking buttons, entering URLs)
- Real git operations (cloning from GitHub)
- Manual verification of file system changes

These will be performed manually after the build phase completes.

## Step 11: Commit
```bash
git add frontend/src/main.tsx frontend/dist/
git commit -m "feat: complete core sync engine with build pipeline verification"
```

Note: `frontend/dist/` files are force-tracked (`.gitignore` has `dist/` rule). Use `git add -f` if needed.

## Verification
1. `cd frontend && npx tsc --noEmit` — expect no errors
2. `cd frontend && npm run build` — expect successful Vite build
3. `cargo build --release -p repomirror-server` — expect successful Rust release build
4. `cargo test` — expect 46/46 tests pass

## Rules
- NO comments in code
- Do NOT modify any files except `frontend/src/main.tsx`
- Do NOT delete or modify any existing frontend component files
- If the Vite build overwrites `frontend/dist/index.html`, that's expected — the new content is the real SPA bundle
