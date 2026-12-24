# LAN Access Guide

This guide explains how to enable, configure and manage LAN (local area network) access in RepoHarbor. LAN access lets devices on the same network use RepoHarbor over HTTPS with the **same permissions** as the local host.

> **Risk acknowledgment:** a paired device has the **same privileges as the host administrator**. It can change all settings (including `git_path`, `llm_endpoint`, `default_proxy`, `listen_port`), read and write platform tokens, import and export the configuration, browse the file system, open local folders, restart the server, run a factory reset, and clear the cache. Enable LAN access only on networks you trust, and revoke devices you do not recognize.

## Prerequisites

- RepoHarbor is running and reachable at `http://127.0.0.1:8427`.
- The machine has at least one non-loopback network interface (Ethernet or Wi-Fi).
- Port **8428** is free. A port collision **fails closed** — the listener never moves to another port.
- The firewall allows inbound HTTPS on port 8428 from the LAN.

## How to enable LAN access

1. Open the settings page at `http://127.0.0.1:8427` and find the **LAN Access** panel.
2. Click **Enable** to start the setup wizard.
3. Choose a **bind address** from the list of detected interfaces, or select **bind all interfaces** (requires a second confirmation and carries a warning about wider exposure).
4. Keep the default port **8428** or enter a different one (must differ from 8427).
5. Click **Save and enable**. The server generates a self-signed CA and server certificate if none exists, starts the HTTPS listener, and displays the **SHA-256 fingerprint** of the server certificate.
6. **Copy the fingerprint** for out-of-band verification (see below).

## Fingerprint verification (first connection)

The first time a device connects to `https://<bind-address>:8428`, the browser shows a certificate warning because the certificate is self-signed.

1. Compare the fingerprint shown by the browser with the one displayed in the owner panel.
2. The fingerprint is also obtainable via `GET /api/lan/cert/fingerprint` (loopback only, requires the `X-RepoHarbor-Control: 1` header).
3. Verify the fingerprint through a **different channel** (in person, phone, chat) — this is the **only** protection against a man-in-the-middle on the first connection.

> **Honest boundary:** fingerprint verification is the sole defense against a first-connection MITM. RepoHarbor does not protect against a compromised local administrator or a malicious system CA.

## Inviting a device

1. In the LAN Access panel, click **Generate invite**.
2. A **one-time invite code** appears, formatted as five-character groups separated by hyphens (26 base32 characters). The code is valid for 5 minutes.
3. Copy the code and send it to the device through any channel. Only **one** valid invite can exist at a time.
4. The device enters the code on the pairing page at `https://<bind-address>:8428/lan/pairing` and submits a device name.

> The invite code is a bearer secret. Anyone who has it can start pairing. Short TTL and single-use limit the risk, but do not share it on public channels.

## Approving a device

1. After the device submits the invite code, a **pending request** appears in the LAN Access panel.
2. The request shows the device name, the source IP, the request time and the invite sequence number.
3. **Device names can be forged** — identify the device by the invite sequence number, source IP and time, not by the name.
4. Click **Approve** or **Reject**.

The device then polls `POST /lan/pairing/status` with its `poll_token`. When it receives `approved`, the server issues the session and CSRF cookies, and the device enters the full SPA with the same permissions as the local host.

> The `poll_token` is **single-use**. If the response to `status` is lost (network error, page refresh), the device must pair again from the beginning.

## Downloading the CA certificate

The CA certificate is available through the owner panel or via `GET /api/lan/cert/ca` (loopback only, requires the `X-RepoHarbor-Control: 1` header). Install it on devices that need to trust the self-signed CA.

## Revoking a device

1. In the **Paired devices** list, find the session you want to revoke.
2. Click **Revoke** for a single session, or **Revoke all** to invalidate every session.
3. Revocation takes effect **immediately**: the next request from that session returns `401`, and all of that session's open connections are aborted within 1 second.
4. The paired device is redirected to the pairing page on its next request.

## Disabling LAN access

Click **Disable** in the LAN Access panel. This:

- Stops the HTTPS listener on port 8428.
- Invalidates **all** sessions (every paired device must pair again).
- Aborts all open connections.
- Writes an audit log entry.

After disabling, the owner can re-enable LAN at any time. Disabling does not delete the configuration or the certificate material.

## After a host pause

When the host is paused (via `POST /api/server/pause`), LAN access stops and all sessions are invalidated. After the host resumes, **LAN access does not restart automatically**. The owner must explicitly re-enable it from the settings page.

## After a restart

When the server restarts (via `POST /api/settings/restart` or a normal process restart), LAN access **resumes automatically** if `enabled` was `true` in `lan-config.json`. Paired devices **do not need to pair again** — sessions survive the restart.

If the restart causes a bind failure (for example, the address is no longer available), LAN fails closed: `8427` keeps working, the status endpoint reports `last_error`, and the owner can re-enable without re-pairing.

## After a factory reset

A factory reset deletes all LAN material: `lan-config.json`, `lan-state.json` and the `lan-tls/` directory. LAN access is fully off afterwards. To use it again, the owner must reconfigure the bind address and re-enable from scratch.

## Windows private key access control

On Windows, the private keys in `<data_dir>/lan-tls/` have an access control list that grants access **only to the current user**. This means:

- **Backup agents** cannot read the private keys.
- **Switching the running account** (for example, from a service account to a different user) makes the existing certificate material unreadable. You need to re-issue the certificate (`POST /api/lan/cert/resign`) or delete the `lan-tls/` directory and re-enable LAN.

## Using curl with the control plane

Every call to `/api/lan/*` on `127.0.0.1:8427` must carry the admission triple:

1. The `X-RepoHarbor-Control: 1` header.
2. A loopback `Host` (`127.0.0.1`, `localhost` or `[::1]`) with a matching `Origin`.
3. A `Sec-Fetch-Site` that is not `cross-site`.

Example — generate an invite:

```bash
curl -i -X POST http://127.0.0.1:8427/api/lan/invites \
  -H 'X-RepoHarbor-Control: 1' \
  -H 'Origin: http://127.0.0.1:8427' \
  -H 'Sec-Fetch-Site: same-origin'
```

Example — approve a pending request:

```bash
curl -i -X POST http://127.0.0.1:8427/api/lan/pending/<id>/approve \
  -H 'X-RepoHarbor-Control: 1' \
  -H 'Origin: http://127.0.0.1:8427' \
  -H 'Sec-Fetch-Site: same-origin'
```

## Security regression matrix

The following matrix maps each security invariant (INV-LAN-*) to the test or evidence item that verifies it.

| Invariant | Test / Evidence |
|-----------|----------------|
| INV-LAN-01 — Default off, persists after explicit enable | A4 (`default_is_disabled`, `env_off_does_not_rewrite_persisted_config`), A7 (`startup_auto_enables_lan_when_persisted`), B1, B14 |
| INV-LAN-02 — Fail closed on TLS/bind/config errors | A4, A5, A7 + B9 |
| INV-LAN-03 — Port 8428 conflict fails closed, no fallback | A7 (`port_conflict_fails_closed`), B9 |
| INV-LAN-04 — No HTTP downgrade, ALPN http/1.1 only | B3, A5 (`alpn_is_http11_only`) |
| INV-LAN-05 — Public surface exactly 5 endpoints | A7 (`public_surface_is_exactly_five`, `unauthenticated_non_public_paths_return_401`), B6 |
| INV-LAN-06 — Control plane unreachable on LAN | A7 (`control_plane_is_403_on_lan`), A10 (`owner_endpoints_all_have_require_localhost`), B7 |
| INV-LAN-07 — Remote = local (parity) | A7 (`parity_reuses_create_router`), existing tests |
| INV-LAN-08 — `LanAuthenticated` marker not client-injectable | A3 (`lan_marker_is_not_injectable_by_client`, `missing_connect_info_is_rejected`), A7 (`lan_marker_is_injected_only_after_auth`, `lan_requests_always_carry_connect_info`) |
| INV-LAN-09 — Credentials stored as digests only | A6 (`invite_stores_only_digest`, `poll_token_stores_only_hash`, `session_stores_only_hash`) |
| INV-LAN-10 — Constant-time comparison | A6 (`constant_time_compare_used`) |
| INV-LAN-11 — Invite single-use, short TTL, limited | A6 (`invite_is_single_use`, `expired_invite_is_rejected`, `only_one_valid_invite`) |
| INV-LAN-12 — Approval only from loopback control plane | A10 (`approve_requires_loopback`), INV-LAN-06 |
| INV-LAN-13 — Poll token bound to redeemer, single-use | A6 (`status_requires_poll_token`, `poll_token_is_single_use`, `status_without_token_never_sets_cookie`) |
| INV-LAN-14 — Revocation immediate | A7 (`revoked_session_fails_next_request`, `revoked_session_connection_is_aborted_without_reader`, `revoked_session_stream_is_terminated`, `revoke_all_terminates_all_streams`), B8 |
| INV-LAN-15 — Session absolute expiry, no renewal | A6 (`absolute_expiry_is_enforced`, `no_renewal_path_exists`) |
| INV-LAN-16 — Authority set covered by SAN | A5 (`san_covers_authority_set`, `san_drift_fails_closed`), A7 (`authority_set_is_explicit`, `new_address_not_in_san_is_rejected_403`) |
| INV-LAN-17 — Invalidation triggers | A5 (`rotate_calls_session_invalidator`), A6 (`authority_change_invalidates_all`, `sessions_survive_process_restart`), A10 (`disable_revokes_all`, `factory_reset_clears_lan_material`), A7 (`pause_stops_lan_and_revokes_all`) |
| INV-LAN-18 — Host/Origin/Sec-Fetch-Site enforcement | A7 (`host_mismatch_is_rejected`, `origin_mismatch_is_rejected`, `cross_site_is_rejected_for_authenticated`, `pairing_page_navigation_allows_cross_site`, `get_without_origin_is_allowed`, `missing_fetch_metadata_on_non_idempotent_is_rejected`) |
| INV-LAN-19 — CSRF double-submit | A7 (`csrf_token_required_for_state_change`, `csrf_is_constant_time`), A12 (`lan_csrf_header_injected`, `lan_csrf_injection_keeps_content_type`, `lan_loopback_requests_unchanged`) |
| INV-LAN-20 — Cookie attributes | A7 (`cookie_attributes_are_strict`, `cookie_path_is_root`, `cookie_is_host_only`) |
| INV-LAN-21 — LAN rate limit scope and source | A7 (`authenticated_requests_bypass_lan_rate_limit`), A6 (`xff_is_ignored`, `missing_connect_info_is_rejected`, `global_limit_caps_ip_rotation`, `no_long_lockout`, `status_has_own_bucket`) |
| INV-LAN-22 — Uniform error bodies | A6 (`invalid_invite_variants_are_indistinguishable`) |
| INV-LAN-23 — No secrets in logs | A9 (`no_secrets_in_logs`) |
| INV-LAN-24 — Export excludes LAN secrets | A4 (`export_excludes_lan_secrets`) |
| INV-LAN-25 — Source IP/device name is not identity | A7 (`loopback_source_still_requires_session`) |
| INV-LAN-26 — Untrusted strings sanitized, pairing page reflects no input | A6 (`device_name_is_sanitized`), A7 (`pairing_page_reflects_no_user_input`), A12 (`lan_device_name_rendered_as_text`) |
| INV-LAN-27 — Local host zero regression | A1, A3 (`fs_open_keeps_loopback_guard`), A12 (`lan_loopback_requests_unchanged`) |
| INV-LAN-28 — Test flag is not a security boundary | A10 (source scan) |
| INV-LAN-29 — Revocation by connection abort | A7 (`revoked_session_connection_is_aborted_without_reader`, `revoked_session_stream_is_terminated`, `only_sse_responses_are_wrapped`) |
| INV-LAN-30 — Runtime lifecycle linkage | A7 (`pause_stops_lan_and_revokes_all`, `resume_does_not_auto_restart_lan`, `startup_auto_enables_lan_when_persisted`), A10 (`restart_stops_lan_gracefully_before_spawn`, `factory_reset_clears_lan_material`) |
| INV-LAN-31 — Independent storage, no DB migration | A4 (`state_store_atomic_write_roundtrip`, `state_store_corrupt_file_fails_closed`) |
| INV-LAN-32 — Control plane admission triple | A10 (`control_plane_rejects_cross_origin_simple_post`, `control_plane_rejects_missing_custom_header`, `control_plane_rejects_rebinding_host`, `control_plane_accepts_loopback_origin_with_header`, `control_plane_rejects_cross_site_fetch_metadata`), B11, B12 |
| INV-LAN-33 — LAN app excludes control plane routes | A7 (`lan_router_does_not_merge_owner_router`, `no_api_lan_route_registered_on_lan_app`), A10 (`owner_router_has_no_fallback`, `owner_router_registers_only_api_lan_paths`, `owner_router_merges_into_create_router_without_panic`) |
| INV-LAN-34 — Pairing page reflects no user input | A7 (`pairing_page_reflects_no_user_input`, `pairing_page_has_csp`) |
