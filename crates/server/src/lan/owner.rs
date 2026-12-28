//! The owner endpoints of LAN access on the local control plane
//! (`/api/lan/*`).
//!
//! Every endpoint is loopback-only and passes the admission triple
//! (INV-LAN-32): the `X-RepoHarbor-Control: 1` header, a loopback `Host`
//! with a matching `Origin`, and a `Sec-Fetch-Site` that is not
//! `cross-site`. The router never sets a fallback and registers nothing
//! outside `/api/lan`.
//!
//! The router takes no state: its handlers get the LAN context from
//! [`lan::context::get`](crate::lan::context::get) at request time. A missing
//! or sealed context makes every endpoint answer `503 lan_unavailable`.

use std::net::IpAddr;
use std::sync::Mutex;

use axum::body::Body;
use axum::extract::Path;
use axum::http::{header, HeaderMap, HeaderName, Method, Request, StatusCode};
use axum::middleware::{from_fn, Next};
use axum::response::Response;
use axum::routing::{delete, get, post};
use axum::Router;
use chrono::Utc;

use crate::lan::audit;
use crate::lan::config::{env_lan_access, LanEnvOverride};
use crate::lan::context;
use crate::lan::context::LanContext;
use crate::lan::dto::{
    self, CertificateFingerprintResponse, CreateInviteResponse, DecidePendingResponse,
    DisableLanResponse, EnableLanResponse, InviteListResponse, InviteSummary, LanAddressFamily,
    LanErrorCode, LanInterface, LanInterfacesResponse, LanStatusResponse, LanStoppedBy,
    ResignCertificateResponse, RevokeAllSessionsResponse, RevokeSessionResponse,
    SessionListResponse, CA_MEDIA_TYPE, CONTROL_HEADER, OWNER_CERT_CA_PATH,
    OWNER_CERT_FINGERPRINT_PATH, OWNER_CERT_RESIGN_PATH, OWNER_DISABLE_PATH, OWNER_ENABLE_PATH,
    OWNER_INTERFACES_PATH, OWNER_INVITES_PATH, OWNER_PENDING_PATH, OWNER_RENAME_PENDING_PATH,
    OWNER_RENAME_SESSION_PATH, OWNER_SESSIONS_PATH, OWNER_SETTINGS_PATH, OWNER_STATUS_PATH,
    PAIRING_PAGE_PATH,
};
use crate::lan::pairing;
use crate::lan::pairing::PendingState;
use crate::lan::state_store::InvalidateReason;
use crate::lan::tls;
use crate::middleware::require_localhost;

/// The process-wide mutex that serializes read-modify-write sequences on
/// `lan-config.json` (E8). Every owner endpoint that updates the
/// configuration takes this lock before reading the file and holds it
/// through the write.
static CONFIG_LOCK: Mutex<()> = Mutex::new(());

/// Builds the router of the owner endpoints.
///
/// The router takes no arguments and never sets a fallback. It is merged
/// into the local control plane on `8427` by `main.rs`, inside the CORS
/// layer and the `TraceLayer`.
pub fn router() -> axum::Router {
    Router::new()
        .route(OWNER_SETTINGS_PATH, get(get_settings).put(put_settings))
        .route(OWNER_STATUS_PATH, get(get_status))
        .route(OWNER_INTERFACES_PATH, get(get_interfaces))
        .route(OWNER_ENABLE_PATH, post(enable_lan))
        .route(OWNER_DISABLE_PATH, post(disable_lan))
        .route(OWNER_CERT_FINGERPRINT_PATH, get(cert_fingerprint))
        .route(OWNER_CERT_CA_PATH, get(cert_ca))
        .route(OWNER_CERT_RESIGN_PATH, post(cert_resign))
        .route(OWNER_INVITES_PATH, post(create_invite).get(list_invites))
        .route(
            &format!("{}/:id", OWNER_INVITES_PATH),
            delete(revoke_invite),
        )
        .route(OWNER_PENDING_PATH, get(list_pending))
        .route(
            &format!("{}/:id/approve", OWNER_PENDING_PATH),
            post(approve_pending),
        )
        .route(
            &format!("{}/:id/reject", OWNER_PENDING_PATH),
            post(reject_pending),
        )
        .route(OWNER_SESSIONS_PATH, get(list_sessions))
        .route(
            &format!("{}/:id", OWNER_SESSIONS_PATH),
            delete(revoke_session),
        )
        .route(
            &format!("{}/revoke-all", OWNER_SESSIONS_PATH),
            post(revoke_all_sessions),
        )
        .route(OWNER_RENAME_SESSION_PATH, post(rename_session))
        .route(OWNER_RENAME_PENDING_PATH, post(rename_pending))
        .layer(axum::extract::DefaultBodyLimit::max(64 * 1024))
        .layer(from_fn(admission_check))
        .layer(from_fn(require_localhost::require_localhost))
}

// ---------------------------------------------------------------------------
// Admission triple (INV-LAN-32)
// ---------------------------------------------------------------------------

/// The admission triple middleware: every `/api/lan/*` request has to pass
/// it, on top of `require_localhost`.
async fn admission_check(req: Request<Body>, next: Next) -> Response {
    let method = req.method().clone();
    let path = req.uri().path().to_string();
    let headers = req.headers().clone();

    // 1. X-RepoHarbor-Control: 1
    if !has_control_header(&headers) {
        audit::control_plane_refused(
            method.as_str(),
            &path,
            origin(&headers),
            "missing_control_header",
        );
        return lan_error(LanErrorCode::Forbidden);
    }

    // 2. Host must be a loopback literal
    let host = match single_header(&headers, header::HOST) {
        Some(h) => h.to_string(),
        None => {
            audit::control_plane_refused(method.as_str(), &path, origin(&headers), "missing_host");
            return lan_error(LanErrorCode::Forbidden);
        }
    };
    let host_part = host.split(':').next().unwrap_or("");
    if !is_loopback_host(host_part) {
        audit::control_plane_refused(method.as_str(), &path, origin(&headers), "rebinding_host");
        return lan_error(LanErrorCode::Forbidden);
    }

    // Origin check: present must match http://<host>:<port>
    if let Some(origin_val) = single_header(&headers, header::ORIGIN) {
        let origin_val = origin_val.to_string();
        if !origin_matches_host(&origin_val, &host) {
            audit::control_plane_refused(
                method.as_str(),
                &path,
                Some(&origin_val),
                "origin_mismatch",
            );
            return lan_error(LanErrorCode::Forbidden);
        }
    } else if !is_idempotent(&method) {
        // Non-idempotent requests require Origin
        audit::control_plane_refused(method.as_str(), &path, None, "missing_origin");
        return lan_error(LanErrorCode::Forbidden);
    }

    // 3. Sec-Fetch-Site: cross-site or same-site => 403;
    //    missing = unknown (GET/HEAD allowed, non-idempotent rejected)
    let fetch_site = single_header(&headers, HeaderName::from_static("sec-fetch-site"));
    match fetch_site {
        Some("cross-site") | Some("same-site") => {
            audit::control_plane_refused(
                method.as_str(),
                &path,
                origin(&headers),
                "cross_site_fetch",
            );
            return lan_error(LanErrorCode::Forbidden);
        }
        Some("same-origin") | Some("none") => {}
        _ => {
            // Missing = unknown: GET/HEAD allowed, non-idempotent rejected
            if !is_idempotent(&method) {
                audit::control_plane_refused(
                    method.as_str(),
                    &path,
                    origin(&headers),
                    "missing_fetch_site",
                );
                return lan_error(LanErrorCode::Forbidden);
            }
        }
    }

    next.run(req).await
}

fn has_control_header(headers: &HeaderMap) -> bool {
    headers.get(CONTROL_HEADER).is_some_and(|v| v == "1")
}

fn is_loopback_host(host: &str) -> bool {
    let h = host.trim_end_matches('.');
    h.eq_ignore_ascii_case("127.0.0.1")
        || h.eq_ignore_ascii_case("localhost")
        || h.eq_ignore_ascii_case("[::1]")
}

fn is_idempotent(method: &Method) -> bool {
    matches!(*method, Method::GET | Method::HEAD)
}

fn origin(headers: &HeaderMap) -> Option<&str> {
    single_header(headers, header::ORIGIN)
}

fn single_header(headers: &HeaderMap, name: HeaderName) -> Option<&str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?;
    if values.next().is_some() {
        return None;
    }
    value.to_str().ok()
}

fn origin_matches_host(origin: &str, host_header: &str) -> bool {
    let Some(rest) = origin.strip_prefix("http://") else {
        return false;
    };
    // origin = http://<host>:<port> — must match the Host header exactly
    rest.eq_ignore_ascii_case(host_header)
}

// ---------------------------------------------------------------------------
// Error helpers
// ---------------------------------------------------------------------------

fn lan_error(code: LanErrorCode) -> Response {
    let status = code.http_status();
    let body = dto::LanErrorBody::new(code).to_json();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(body))
        .unwrap()
}

/// Builds an error response with a human-readable `detail` field.
fn lan_error_with_detail(code: LanErrorCode, detail: impl Into<String>) -> Response {
    let status = code.http_status();
    let body = dto::LanErrorBody::with_detail(code, detail).to_json();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(body))
        .unwrap()
}

// ---------------------------------------------------------------------------
// Context helpers
// ---------------------------------------------------------------------------

/// Gets the context or returns 503.
fn require_context() -> Result<&'static LanContext, Response> {
    match context::get() {
        Some(ctx) if !ctx.is_sealed() => Ok(ctx),
        _ => Err(lan_error(LanErrorCode::LanUnavailable)),
    }
}

/// Gets the credential store or returns 503.
fn require_store() -> Result<std::sync::Arc<pairing::LanCredentialStore>, Response> {
    match pairing::get() {
        Some(store) => Ok(store),
        None => Err(lan_error(LanErrorCode::LanUnavailable)),
    }
}

// ---------------------------------------------------------------------------
// Endpoints
// ---------------------------------------------------------------------------

/// Auto-selects the best bind address for one-click LAN enable.
///
/// Calls [`tls::enumerate_local_addresses`] and returns the first IPv4
/// address. IPv4 is preferred over IPv6 because most LANs use IPv4 and it is
/// easier for users to type. `enumerate_local_addresses` already excludes
/// loopback and link-local addresses.
fn auto_select_bind_address() -> Option<String> {
    let addresses = tls::enumerate_local_addresses();
    addresses
        .into_iter()
        .find(|addr| matches!(addr, IpAddr::V4(_)))
        .map(|addr| addr.to_string())
}

/// Builds the access URL (`https://<address>:<port>`) a remote device should
/// visit. When `bind_all_interfaces` is `true`, the recommended auto-selected
/// address is used so the user still has a concrete URL to share.
fn access_url_for(
    bind_address: Option<&str>,
    bind_all_interfaces: bool,
    port: u16,
) -> Option<String> {
    let addr = if bind_all_interfaces {
        auto_select_bind_address()
    } else {
        bind_address.map(|s| s.to_string())
    };
    addr.map(|a| format!("https://{}:{}", a, port))
}

/// Builds the share link of an invite: the access URL of the LAN listener,
/// the pairing page path, and the invite code as the `invite` query
/// parameter. A device that opens the link lands on the pairing page,
/// which redeems the code automatically and is paired at once.
///
/// `None` when the access URL is `None`, which happens when no LAN address
/// is known; the owner then hands out the code by hand.
#[must_use]
pub fn share_link(access_url: Option<&str>, code: &str) -> Option<String> {
    access_url.map(|base| format!("{base}{PAIRING_PAGE_PATH}?invite={code}"))
}

async fn get_settings() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    let config = match ctx.config.load() {
        Ok(config) => config,
        Err(_) => return lan_error(LanErrorCode::LanUnavailable),
    };

    let response = dto::LanSettingsResponse::from(&config);
    json_response(StatusCode::OK, &response)
}

async fn put_settings(body: axum::body::Bytes) -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    let request: dto::UpdateLanSettingsRequest = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(_) => return lan_error(LanErrorCode::InvalidRequest),
    };

    let _guard = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let mut config = match ctx.config.load() {
        Ok(config) => config,
        Err(_) => return lan_error(LanErrorCode::LanUnavailable),
    };
    request.apply(&mut config, Utc::now());
    if config.validate().is_err() {
        return lan_error(LanErrorCode::InvalidLanConfig);
    }
    if ctx.config.save(&config).is_err() {
        return lan_error(LanErrorCode::LanUnavailable);
    }
    audit::control_plane_write("PUT", OWNER_SETTINGS_PATH);

    let response = dto::LanSettingsResponse::from(&config);
    json_response(StatusCode::OK, &response)
}

async fn get_status() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let config = match ctx.config.load() {
        Ok(config) => config,
        Err(_) => return lan_error(LanErrorCode::LanUnavailable),
    };

    let runtime_status = ctx.runtime.status();
    let now = Utc::now();

    let env = env_lan_access().unwrap_or(LanEnvOverride::Persisted);
    let stopped_by = if runtime_status.listening {
        None
    } else if matches!(env, LanEnvOverride::ForceOff) {
        Some(LanStoppedBy::EnvOff)
    } else if !config.enabled {
        Some(LanStoppedBy::LanDisabled)
    } else if runtime_status.last_error.is_some() {
        Some(LanStoppedBy::StartFailed)
    } else {
        None
    };

    let port = runtime_status
        .listen_addr
        .map(|addr| addr.port())
        .unwrap_or(config.port);

    let store_clone = store.clone();
    let counts = tokio::task::spawn_blocking(move || {
        store_clone
            .counts(now)
            .map(|c| (c.sessions, c.pending))
            .unwrap_or((0, 0))
    })
    .await
    .unwrap_or((0, 0));

    let response = LanStatusResponse {
        enabled: config.enabled,
        listening: runtime_status.listening,
        bind_address: config.bind_address.clone(),
        bind_all_interfaces: config.bind_all_interfaces,
        port,
        stopped_by,
        last_error: runtime_status.last_error,
        last_error_at: runtime_status.last_error_at,
        san: config.tls.san.clone(),
        cert_fingerprint_sha256: config.tls.cert_fingerprint_sha256.clone(),
        sessions_count: counts.0,
        pending_count: counts.1,
        access_url: if runtime_status.listening {
            access_url_for(
                config.bind_address.as_deref(),
                config.bind_all_interfaces,
                port,
            )
        } else {
            None
        },
    };

    json_response(StatusCode::OK, &response)
}

async fn get_interfaces() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    let config = match ctx.config.load() {
        Ok(config) => config,
        Err(_) => return lan_error(LanErrorCode::LanUnavailable),
    };

    let addresses = tls::enumerate_local_addresses();
    let san_values: Vec<String> = config.tls.san.iter().map(|e| e.value.clone()).collect();
    let recommended = auto_select_bind_address();

    let interfaces: Vec<LanInterface> = addresses
        .into_iter()
        .map(|addr| {
            let addr_str = addr.to_string();
            let family = match addr {
                IpAddr::V4(_) => LanAddressFamily::Ipv4,
                IpAddr::V6(_) => LanAddressFamily::Ipv6,
            };
            LanInterface {
                address: addr_str.clone(),
                family,
                in_san: san_values.contains(&addr_str),
                recommended: recommended.as_ref() == Some(&addr_str),
            }
        })
        .collect();

    let response = LanInterfacesResponse {
        interfaces,
        recommended,
    };
    json_response(StatusCode::OK, &response)
}

async fn enable_lan() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    // Check env override first (E6)
    let env = env_lan_access().unwrap_or(LanEnvOverride::Persisted);
    if matches!(env, LanEnvOverride::ForceOff) {
        return lan_error(LanErrorCode::ForcedOffByEnv);
    }

    // Scope the config lock to synchronous operations only (E8).
    // The guard is not Send, so it must be dropped before any .await.
    let cert_fp_for_response = {
        let _guard = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut config = match ctx.config.load() {
            Ok(config) => config,
            Err(_) => return lan_error(LanErrorCode::LanUnavailable),
        };

        if !config.enabled {
            // Auto-select a bind address when none is configured so the user
            // can enable LAN access with one click, without first picking an
            // interface address in the settings form.
            let has_bind_target = config.bind_address.is_some() || config.bind_all_interfaces;
            if !has_bind_target {
                match auto_select_bind_address() {
                    Some(addr) => {
                        config.bind_address = Some(addr);
                    }
                    None => {
                        return lan_error_with_detail(
                            LanErrorCode::InvalidLanConfig,
                            "No network interface address available. \
                             Set a bind address manually in advanced settings.",
                        );
                    }
                }
            }
            config.enabled = true;
            if config.validate().is_err() {
                return lan_error(LanErrorCode::InvalidLanConfig);
            }
            if ctx.config.save(&config).is_err() {
                return lan_error(LanErrorCode::LanUnavailable);
            }
        }

        // Ensure cert material exists (E10)
        let hostname = tls::local_hostname();
        let ensured =
            match tls::ensure_material(&ctx.data_dir, &config, hostname.as_deref(), Utc::now()) {
                Ok(material) => material,
                Err(e) => {
                    return match e.code() {
                        "cert_expired" => lan_error(LanErrorCode::CertExpired),
                        "cert_san_mismatch" => lan_error(LanErrorCode::CertSanMismatch),
                        "cert_invalid" => lan_error(LanErrorCode::InvalidRequest),
                        "cert_missing" => lan_error(LanErrorCode::CertMissing),
                        _ => lan_error(LanErrorCode::LanUnavailable),
                    };
                }
            };

        // If material was generated, record the summary in config
        if ensured.generated {
            let mut config = ctx.config.load().unwrap_or_default();
            ensured.material.summary.apply_to(&mut config.tls);
            if ctx.config.save(&config).is_err() {
                return lan_error(LanErrorCode::LanUnavailable);
            }
        }

        // Read the fingerprint and bind target for the response while we
        // hold the lock.
        let config_after = ctx.config.load().ok();
        let cert_fp = config_after
            .as_ref()
            .and_then(|c| c.tls.cert_fingerprint_sha256.clone());
        let bind_address_for_url = config_after.as_ref().and_then(|c| c.bind_address.clone());
        let bind_all_for_url = config_after
            .as_ref()
            .map(|c| c.bind_all_interfaces)
            .unwrap_or(false);
        let port_for_url = config_after.map(|c| c.port).unwrap_or(config.port);
        (
            cert_fp,
            bind_address_for_url,
            bind_all_for_url,
            port_for_url,
        )
    };

    // Start the listener (lock released).
    match ctx.runtime.start().await {
        Ok(()) => {
            audit::control_plane_write("POST", OWNER_ENABLE_PATH);
            audit::lan_enabled();
            let status = ctx.runtime.status();
            let response = EnableLanResponse {
                listening: status.listening,
                listen_addr: status.listen_addr,
                cert_fingerprint_sha256: cert_fp_for_response.0,
                access_url: access_url_for(
                    cert_fp_for_response.1.as_deref(),
                    cert_fp_for_response.2,
                    cert_fp_for_response.3,
                ),
            };
            json_response(StatusCode::OK, &response)
        }
        Err(e) => {
            let code = e.code();
            let last_error = ctx.runtime.status().last_error;
            // Map fine-grained error codes from last_error (E9)
            if let Some(ref le) = last_error {
                match le.as_str() {
                    "cert_expired" => return lan_error(LanErrorCode::CertExpired),
                    "cert_san_mismatch" => return lan_error(LanErrorCode::CertSanMismatch),
                    "cert_missing" => return lan_error(LanErrorCode::CertMissing),
                    _ => {}
                }
            }
            match code {
                "port_in_use" => lan_error(LanErrorCode::PortInUse),
                _ => lan_error(LanErrorCode::LanUnavailable),
            }
        }
    }
}

async fn disable_lan() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    // Scope the config lock to synchronous file operations only (E8).
    {
        let _guard = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let mut config = match ctx.config.load() {
            Ok(config) => config,
            Err(_) => return lan_error(LanErrorCode::LanUnavailable),
        };
        config.enabled = false;
        let _ = ctx.config.save(&config);
    }

    // Invalidate all sessions (lock released).
    let store_clone = store.clone();
    let revoked = tokio::task::spawn_blocking(move || {
        store_clone
            .revoke_all(InvalidateReason::LanDisabled, Utc::now())
            .unwrap_or(0)
    })
    .await
    .unwrap_or(0);

    // Stop the listener
    let _ = ctx.runtime.stop().await;

    audit::control_plane_write("POST", OWNER_DISABLE_PATH);
    audit::lan_disabled();

    let response = DisableLanResponse {
        revoked_sessions: revoked,
    };
    json_response(StatusCode::OK, &response)
}

async fn cert_fingerprint() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    match tls::server_certificate_fingerprint(&ctx.data_dir) {
        Ok(fp) => {
            let response = CertificateFingerprintResponse {
                cert_fingerprint_sha256: Some(fp),
            };
            json_response(StatusCode::OK, &response)
        }
        Err(e) => match e.code() {
            "cert_missing" => lan_error(LanErrorCode::CertMissing),
            _ => lan_error(LanErrorCode::LanUnavailable),
        },
    }
}

async fn cert_ca() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    match tls::export_ca_pem(&ctx.data_dir) {
        Ok(pem) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, CA_MEDIA_TYPE)
            .header(header::CACHE_CONTROL, "no-store")
            .body(Body::from(pem))
            .unwrap(),
        Err(e) => match e.code() {
            "cert_missing" => lan_error(LanErrorCode::CertMissing),
            _ => lan_error(LanErrorCode::LanUnavailable),
        },
    }
}

async fn cert_resign() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };

    // Scope the config lock to synchronous file operations only (E8).
    let summary = {
        let _guard = CONFIG_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let config = match ctx.config.load() {
            Ok(config) => config,
            Err(_) => return lan_error(LanErrorCode::LanUnavailable),
        };

        let target = match tls::IssueTarget::from_config(&config) {
            Ok(t) => t,
            Err(_) => return lan_error(LanErrorCode::InvalidLanConfig),
        };

        let hostname = tls::local_hostname();
        let summary = match tls::resign_material(
            &ctx.data_dir,
            &target,
            hostname.as_deref(),
            Utc::now(),
            ctx.invalidator.as_ref(),
        ) {
            Ok(s) => s,
            Err(_) => return lan_error(LanErrorCode::LanUnavailable),
        };

        // Record the new summary in config
        let mut config = ctx.config.load().unwrap_or_default();
        summary.apply_to(&mut config.tls);
        if ctx.config.save(&config).is_err() {
            return lan_error(LanErrorCode::LanUnavailable);
        }
        summary
    };

    audit::control_plane_write("POST", OWNER_CERT_RESIGN_PATH);
    audit::certificate_reissued(&summary.cert_fingerprint_sha256);

    let response = ResignCertificateResponse {
        cert_fingerprint_sha256: summary.cert_fingerprint_sha256,
        generated_at: summary.generated_at,
        not_after: summary.not_after,
        san: summary.san,
        sessions_invalidated: true,
    };
    json_response(StatusCode::OK, &response)
}

async fn create_invite() -> Response {
    let ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let config = match ctx.config.load() {
        Ok(config) => config,
        Err(_) => return lan_error(LanErrorCode::LanUnavailable),
    };

    // The share link needs the address and port the listener is known by:
    // the running port while it listens, the configured one otherwise.
    let port = ctx
        .runtime
        .status()
        .listen_addr
        .map(|addr| addr.port())
        .unwrap_or(config.port);
    let access_url = access_url_for(
        config.bind_address.as_deref(),
        config.bind_all_interfaces,
        port,
    );

    let pairing_config = config.pairing;
    let store_clone = store.clone();
    let result =
        tokio::task::spawn_blocking(move || store_clone.create_invite(&pairing_config, Utc::now()))
            .await;

    match result {
        Ok(Ok(created)) => {
            audit::control_plane_write("POST", OWNER_INVITES_PATH);
            let code = created.code.display();
            let response = CreateInviteResponse {
                id: created.id,
                seq: created.seq,
                code: code.clone(),
                share_url: share_link(access_url.as_deref(), &code),
                expires_at: created.expires_at,
            };
            json_response(StatusCode::OK, &response)
        }
        Ok(Err(e)) => match e.error_code() {
            LanErrorCode::InviteLimitReached => lan_error(LanErrorCode::InviteLimitReached),
            _ => lan_error(LanErrorCode::LanUnavailable),
        },
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

async fn list_invites() -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let invites = tokio::task::spawn_blocking(move || store_clone.list_invites(Utc::now()))
        .await
        .unwrap_or(Ok(Vec::new()))
        .unwrap_or_default();

    let response = InviteListResponse {
        invites: invites
            .into_iter()
            .map(|s| InviteSummary {
                id: s.id,
                seq: s.seq,
                created_at: s.created_at,
                expires_at: s.expires_at,
            })
            .collect(),
    };
    json_response(StatusCode::OK, &response)
}

async fn revoke_invite(Path(id): Path<String>) -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let id_clone = id.clone();
    let result =
        tokio::task::spawn_blocking(move || store_clone.revoke_invite(&id_clone, Utc::now())).await;

    match result {
        Ok(Ok(true)) => {
            audit::control_plane_write("DELETE", &format!("{OWNER_INVITES_PATH}/{id}"));
            json_response(StatusCode::OK, &serde_json::json!({"revoked": true}))
        }
        Ok(Ok(false)) | Ok(Err(_)) => lan_error(LanErrorCode::NotFound),
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

async fn list_pending() -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let pending = tokio::task::spawn_blocking(move || store_clone.list_pending(Utc::now()))
        .await
        .unwrap_or(Ok(Vec::new()))
        .unwrap_or_default();

    let response = dto::PendingListResponse {
        pending: pending
            .into_iter()
            .map(|p| dto::PendingRequestSummary {
                id: p.id,
                device_name: p.device_name,
                peer_ip: p.peer_ip,
                requested_at: p.requested_at,
                expires_at: p.expires_at,
                invite_seq: p.invite_seq,
                state: pending_state_to_pairing(p.state),
                decided_at: p.decided_at,
                client: p.client,
            })
            .collect(),
    };
    json_response(StatusCode::OK, &response)
}

fn pending_state_to_pairing(state: PendingState) -> dto::PairingState {
    match state {
        PendingState::Pending => dto::PairingState::Pending,
        PendingState::Approved => dto::PairingState::Approved,
        PendingState::Rejected => dto::PairingState::Rejected,
    }
}

async fn approve_pending(Path(id): Path<String>) -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let id_clone = id.clone();
    let result =
        tokio::task::spawn_blocking(move || store_clone.approve(&id_clone, Utc::now())).await;

    match result {
        Ok(Ok(true)) => {
            audit::control_plane_write("POST", &format!("{OWNER_PENDING_PATH}/{id}/approve"));
            let response = DecidePendingResponse {
                state: dto::PairingState::Approved,
            };
            json_response(StatusCode::OK, &response)
        }
        Ok(Ok(false)) | Ok(Err(_)) => lan_error(LanErrorCode::NotFound),
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

async fn reject_pending(Path(id): Path<String>) -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let id_clone = id.clone();
    let result =
        tokio::task::spawn_blocking(move || store_clone.reject(&id_clone, Utc::now())).await;

    match result {
        Ok(Ok(true)) => {
            audit::control_plane_write("POST", &format!("{OWNER_PENDING_PATH}/{id}/reject"));
            let response = DecidePendingResponse {
                state: dto::PairingState::Rejected,
            };
            json_response(StatusCode::OK, &response)
        }
        Ok(Ok(false)) | Ok(Err(_)) => lan_error(LanErrorCode::NotFound),
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

async fn list_sessions() -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let sessions = tokio::task::spawn_blocking(move || store_clone.list_sessions(Utc::now()))
        .await
        .unwrap_or(Ok(Vec::new()))
        .unwrap_or_default();

    let response = SessionListResponse {
        sessions: sessions
            .into_iter()
            .map(|s| dto::SessionSummary {
                id: s.id,
                device_name: s.device_name,
                authority: s.authority,
                issued_at: s.issued_at,
                expires_at: s.expires_at,
                last_seen_at: s.last_seen_at,
                client: s.client,
                peer_ip: s.peer_ip,
                hostname: s.hostname,
                user_name: s.user_name,
            })
            .collect(),
    };
    json_response(StatusCode::OK, &response)
}

async fn revoke_session(Path(id): Path<String>) -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let id_clone = id.clone();
    let result =
        tokio::task::spawn_blocking(move || store_clone.revoke_session(&id_clone, Utc::now()))
            .await;

    match result {
        Ok(Ok(true)) => {
            audit::control_plane_write("DELETE", &format!("{OWNER_SESSIONS_PATH}/{id}"));
            let response = RevokeSessionResponse { revoked: true };
            json_response(StatusCode::OK, &response)
        }
        Ok(Ok(false)) | Ok(Err(_)) => lan_error(LanErrorCode::NotFound),
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

async fn revoke_all_sessions() -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let store_clone = store.clone();
    let result = tokio::task::spawn_blocking(move || {
        store_clone.revoke_all(InvalidateReason::OwnerRevokeAll, Utc::now())
    })
    .await
    .unwrap_or(Ok(0));

    let revoked = result.unwrap_or(0);
    audit::control_plane_write("POST", &format!("{OWNER_SESSIONS_PATH}/revoke-all"));
    let response = RevokeAllSessionsResponse {
        revoked_sessions: revoked,
    };
    json_response(StatusCode::OK, &response)
}

/// `POST /api/lan/sessions/{id}/rename`: renames a session.
///
/// The new name is sanitized through `sanitize_device_name`, the same
/// cleaning the redeem path uses, and the change is recorded in the audit
/// log. The endpoint reuses the admission triple and the rate limit of the
/// other owner endpoints.
async fn rename_session(Path(id): Path<String>, body: axum::body::Bytes) -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let request: dto::RenameRequest = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(_) => return lan_error(LanErrorCode::InvalidRequest),
    };

    let store_clone = store.clone();
    let id_clone = id.clone();
    let new_name = request.device_name;
    let result = tokio::task::spawn_blocking(move || {
        store_clone.rename_session(&id_clone, &new_name, Utc::now())
    })
    .await;

    match result {
        Ok(Ok(summary)) => {
            audit::control_plane_write("POST", &format!("{OWNER_SESSIONS_PATH}/{id}/rename"));
            let response = dto::RenameResponse {
                id: summary.id,
                device_name: summary.device_name,
            };
            json_response(StatusCode::OK, &response)
        }
        Ok(Err(error)) => lan_error(error.error_code()),
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

/// `POST /api/lan/pending/{id}/rename`: renames a pending pairing request.
async fn rename_pending(Path(id): Path<String>, body: axum::body::Bytes) -> Response {
    let _ctx = match require_context() {
        Ok(ctx) => ctx,
        Err(resp) => return resp,
    };
    let store = match require_store() {
        Ok(s) => s,
        Err(resp) => return resp,
    };

    let request: dto::RenameRequest = match serde_json::from_slice(&body) {
        Ok(req) => req,
        Err(_) => return lan_error(LanErrorCode::InvalidRequest),
    };

    let store_clone = store.clone();
    let id_clone = id.clone();
    let new_name = request.device_name;
    let result = tokio::task::spawn_blocking(move || {
        store_clone.rename_pending(&id_clone, &new_name, Utc::now())
    })
    .await;

    match result {
        Ok(Ok(pending)) => {
            audit::control_plane_write("POST", &format!("{OWNER_PENDING_PATH}/{id}/rename"));
            let response = dto::RenameResponse {
                id: pending.id,
                device_name: pending.device_name,
            };
            json_response(StatusCode::OK, &response)
        }
        Ok(Err(error)) => lan_error(error.error_code()),
        Err(_) => lan_error(LanErrorCode::LanUnavailable),
    }
}

fn json_response<T: serde::Serialize>(status: StatusCode, value: &T) -> Response {
    let body = serde_json::to_string(value).unwrap_or_default();
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store")
        .body(Body::from(body))
        .unwrap()
}
