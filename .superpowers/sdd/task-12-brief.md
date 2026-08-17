# Task 12: Static File Embedding and SPA Fallback

## Context

You are working in a Cargo workspace at `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`.

The server crate has all API routes implemented (Tasks 9-11). This task adds static file serving with rust-embed and SPA fallback.

## Files

- **Modify**: `crates/server/src/embed.rs` (currently empty stub from Task 9)
- **Modify**: `crates/server/src/routes/mod.rs` (add fallback route)
- **Create**: `frontend/dist/.gitkeep` and `frontend/dist/index.html` (placeholder)

## Implementation

### Step 1: Write `crates/server/src/embed.rs`

```rust
use axum::{
    body::Body,
    http::{header, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use rust_embed::Embed;

#[derive(Embed)]
#[folder = "frontend/dist/"]
struct FrontendAssets;

pub async fn serve_static(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');

    if path.is_empty() || path == "index.html" {
        return serve_index().await;
    }

    match FrontendAssets::get(path) {
        Some(asset) => {
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            (
                StatusCode::OK,
                [(header::CONTENT_TYPE, mime.as_ref())],
                Body::from(asset.data.into_owned()),
            ).into_response()
        }
        None => serve_index().await,
    }
}

async fn serve_index() -> Response {
    match FrontendAssets::get("index.html") {
        Some(asset) => (
            StatusCode::OK,
            [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
            Body::from(asset.data.into_owned()),
        ).into_response(),
        None => (StatusCode::NOT_FOUND, "Frontend not built").into_response(),
    }
}
```

### Step 2: Add fallback route in `routes/mod.rs`

Add `.fallback(crate::embed::serve_static)` before `.with_state(state)` in the `create_router` function.

### Step 3: Create placeholder frontend/dist files

```bash
mkdir -p frontend/dist
echo "" > frontend/dist/.gitkeep
echo "<!DOCTYPE html><html><head><title>RepoMirror</title></head><body>Build frontend first</body></html>" > frontend/dist/index.html
```

### Step 4: Verify compilation

Run: `cargo build`
Expected: Compiles

### Step 5: Commit

```bash
git add crates/server/src/embed.rs crates/server/src/routes/mod.rs frontend/dist/
git commit -m "feat: add rust-embed static file serving with SPA fallback"
```

## Key Notes

1. `rust-embed` is already in the server crate's Cargo.toml dependencies
2. The `#[folder = "frontend/dist/"]` attribute tells rust-embed to embed files from that directory at compile time
3. The placeholder `index.html` is needed so rust-embed can find at least one file
4. SPA fallback: any non-API, non-static-file route returns `index.html` (for client-side routing)
5. Do NOT add any comments to the code

## Risk Signal Self-Report

After completing the task, report which risk signals apply.
