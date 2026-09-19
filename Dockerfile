# Stage 1: Frontend build
FROM node:20-bookworm-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package*.json frontend/.npmrc ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Rust compilation
FROM rust:1.94-bookworm AS rust-builder
WORKDIR /app
COPY Cargo.toml Cargo.lock ./
COPY crates/ ./crates/
COPY scripts/ ./scripts/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist
RUN cargo build --no-default-features --features headless --release --bin repoharbor-server

# Stage 3: Runtime
FROM debian:bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends \
    git curl ca-certificates && \
    rm -rf /var/lib/apt/lists/*
RUN groupadd -r repoharbor -g 1000 && \
    useradd -r -g repoharbor -u 1000 -m -d /home/repoharbor repoharbor
WORKDIR /app
COPY --from=rust-builder /app/target/release/repoharbor-server ./
RUN mkdir -p /data/repoharbor && chown -R repoharbor:repoharbor /data /app
USER repoharbor
ENV REPOHARBOR_DATA_DIR=/data/repoharbor
ENV RUST_LOG=repoharbor_server=info,tower_http=info
EXPOSE 8427
CMD ["./repoharbor-server"]
