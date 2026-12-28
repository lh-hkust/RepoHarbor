//! LAN access: a second, TLS-only listener that serves the regular
//! application to devices the owner has paired.
//!
//! The module list is fixed. Each later task replaces the content of the
//! placeholders it owns and leaves this file alone:
//!
//! - [`config`], [`state_store`] and [`context`] hold the persisted
//!   configuration, the atomic state store and the process-wide context
//!   (task T1.2).
//! - [`tls`] manages the certificate material (task T2.1).
//! - [`pairing`], [`session`], [`rate_limit`], [`audit`] and [`dto`] hold
//!   the pairing flow, the sessions and their contracts (task T2.2).
//! - [`listener`], [`middleware`], [`router`], [`sse`] and [`runtime`] hold
//!   the listener and its request pipeline (task T2.3).
//! - [`owner`] holds the owner endpoints of the local control plane
//!   (task T2.4).

pub mod audit;
pub mod client_info;
pub mod config;
pub mod context;
pub mod dto;
pub mod hostname;
pub mod listener;
pub mod middleware;
pub mod owner;
pub mod pairing;
pub mod rate_limit;
pub mod router;
pub mod runtime;
pub mod session;
pub mod sse;
pub mod state_store;
pub mod tls;
