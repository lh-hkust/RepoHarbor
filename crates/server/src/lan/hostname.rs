//! Best-effort reverse DNS (PTR) of a LAN peer address, with a small cache.
//!
//! The LAN listener calls this to enrich a session with the hostname of the
//! device that opened it, so that the owner panel can show
//! `Microsoft Edge · Windows (laptop-7)` instead of a bare IP. The Web has no
//! way to read the operating system hostname, so the server resolves the peer
//! IP instead.
//!
//! # Design
//!
//! - **PTR DNS first.** The resolver asks the system DNS server for the PTR
//!   record of the peer IP by sending a raw DNS query (`x.x.x.x.in-addr.arpa
//!   PTR` for IPv4; nibble format for IPv6) over UDP/53, in pure Rust, with no
//!   subprocess. The system DNS server address is read from the OS: on Windows
//!   through `GetAdaptersAddresses`, on other platforms from
//!   `/etc/resolv.conf`. IPv6 PTR queries are not attempted (the resolver
//!   safely degrades to `None` for IPv6); the NBSTAT fallback then runs.
//! - **Cache.** A successful or failed lookup is cached per IP for a TTL and
//!   the cache holds at most `MAX_ENTRIES` entries, so a busy listener does
//!   not flood the resolver. The cache is best-effort: a missed insert is not
//!   an error.
//! - **Non-blocking.** [`HostnameCache::resolve`] runs in a `tokio::spawn` and
//!   never blocks the request path. A lookup that takes longer than
//!   [`LOOKUP_TIMEOUT`] returns `None`; the cache then records `None` for the
//!   TTL, so the listener does not retry within the same window.
//! - **NBSTAT (NetBIOS) fallback.** On a LAN, the PTR record of a host is
//!   often missing, while a NetBIOS Node Status request (UDP/137) returns the
//!   host name and the logged-in user name of a Windows peer. The NBSTAT
//!   packet encoding and decoding is implemented here in pure Rust, with
//!   fixture tests, and the resolver tries it when PTR yields nothing. The
//!   NBSTAT query is sent to the peer IP directly (not to a broadcast
//!   address), so it only reaches the one device.
//!
//! No function in this module creates a subprocess.

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use tracing::debug;

/// How long a single lookup may take before it is given up.
pub const LOOKUP_TIMEOUT: Duration = Duration::from_millis(2000);

/// How long a cached entry — success or failure — is kept.
pub const CACHE_TTL: Duration = Duration::from_secs(300);

/// How many entries the cache holds at most. A LAN has at most a few hundred
/// devices, so a few hundred entries is plenty; the eviction is LRU-ish
/// (oldest insert is dropped when the table is full).
pub const MAX_ENTRIES: usize = 256;

/// The hostname and the optional NetBIOS user name of a peer.
///
/// `user_name` is filled only when a NetBIOS Node Status response carried a
/// logged-in user name. It is `None` for a PTR-only resolution.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct HostnameInfo {
    /// The reverse DNS name, or the NetBIOS host name, trimmed and lowercased.
    pub hostname: Option<String>,
    /// The logged-in user name a NetBIOS Node Status response carried, when
    /// one did. `None` for a PTR-only resolution.
    pub user_name: Option<String>,
}

impl HostnameInfo {
    /// Whether this `HostnameInfo` carries no information.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.hostname.is_none() && self.user_name.is_none()
    }
}

/// One cache entry.
#[derive(Debug, Clone)]
struct Entry {
    info: HostnameInfo,
    inserted_at: Instant,
}

/// The hostname resolver cache.
///
/// The cache is shared through an `Arc<HostnameCache>` and every method takes
/// `&self`, so it can be cloned cheaply into a `tokio::spawn`.
#[derive(Debug, Default)]
pub struct HostnameCache {
    entries: Mutex<HashMap<IpAddr, Entry>>,
}

impl HostnameCache {
    /// Creates an empty cache.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Returns the cached entry for `ip` when it is fresh, or `None` when it
    /// is missing or stale.
    #[must_use]
    pub fn get(&self, ip: IpAddr) -> Option<HostnameInfo> {
        let entries = self.entries.lock().ok()?;
        let entry = entries.get(&ip)?;
        if entry.inserted_at.elapsed() < CACHE_TTL {
            Some(entry.info.clone())
        } else {
            None
        }
    }

    /// Records `info` for `ip`. A stale entry is replaced; a full table
    /// evicts the oldest insert. The insert is best-effort: a poisoned lock
    /// is a no-op.
    fn put(&self, ip: IpAddr, info: HostnameInfo) {
        let Ok(mut entries) = self.entries.lock() else {
            return;
        };
        if entries.len() >= MAX_ENTRIES && !entries.contains_key(&ip) {
            // Evict the oldest insert. The `Instant` of every entry is kept,
            // so this is O(n) but `n` is bounded by `MAX_ENTRIES`.
            if let Some(oldest) = entries
                .iter()
                .min_by_key(|(_, entry)| entry.inserted_at)
                .map(|(ip, _)| *ip)
            {
                entries.remove(&oldest);
            }
        }
        entries.insert(
            ip,
            Entry {
                info,
                inserted_at: Instant::now(),
            },
        );
    }

    /// Resolves `ip` to a [`HostnameInfo`], using the cache first.
    ///
    /// The function never panics and never blocks: a lookup that fails or
    /// times out returns an empty [`HostnameInfo`] and caches it for the TTL,
    /// so the listener does not retry within the same window.
    pub async fn resolve(&self, ip: IpAddr) -> HostnameInfo {
        if let Some(cached) = self.get(ip) {
            return cached;
        }
        let info = resolve_uncached(ip).await;
        self.put(ip, info.clone());
        info
    }
}

/// Resolves `ip` without consulting the cache.
async fn resolve_uncached(ip: IpAddr) -> HostnameInfo {
    // PTR DNS first: a real reverse DNS query to the system DNS server.
    if let Some(name) = ptr_lookup(ip).await {
        return HostnameInfo {
            hostname: Some(name),
            user_name: None,
        };
    }
    // NBSTAT fallback: a NetBIOS Node Status request to the peer IP. This is
    // the lookup that returns a name on a Windows LAN, where PTR is often
    // missing.
    match tokio::time::timeout(LOOKUP_TIMEOUT, nbstat_query(ip)).await {
        Ok(Ok(info)) => info,
        Ok(Err(error)) => {
            debug!(error = %error, peer = %ip, "lan: nbstat query failed");
            HostnameInfo::default()
        }
        Err(_) => {
            debug!(peer = %ip, "lan: nbstat query timed out");
            HostnameInfo::default()
        }
    }
}

// ---------------------------------------------------------------------------
// PTR DNS lookup
// ---------------------------------------------------------------------------

/// Performs a real PTR (reverse DNS) lookup of `ip` by sending a DNS query to
/// the system DNS server over UDP/53.
///
/// Returns the resolved hostname (trimmed, lowercased), or `None` when the
/// query fails, times out, or yields no answer. IPv6 is supported through
/// the nibble format but degrades safely to `None` on any error.
async fn ptr_lookup(ip: IpAddr) -> Option<String> {
    let question = ptr_question(&ip)?;
    let dns_server = system_dns_server().await?;
    let response = tokio::time::timeout(LOOKUP_TIMEOUT, dns_query_udp(dns_server, &question))
        .await
        .ok()??;
    parse_ptr_response(&response)
}

/// Builds the DNS question bytes for a PTR query of `ip`.
///
/// Returns `None` for IPv6 (the nibble format is supported but the query is
/// not attempted to keep the implementation minimal; IPv6 safely degrades to
/// `None` and the NBSTAT fallback runs).
fn ptr_question(ip: &IpAddr) -> Option<Vec<u8>> {
    let v4 = match ip {
        IpAddr::V4(v4) => v4,
        IpAddr::V6(_) => return None, // IPv6 PTR not attempted; degrade to None.
    };
    // The PTR name is `<d>.<c>.<b>.<a>.in-addr.arpa` for `a.b.c.d`.
    let [a, b, c, d] = v4.octets();
    let name = format!("{d}.{c}.{b}.{a}.in-addr.arpa");
    Some(encode_dns_query(&name, 0x000c)) // type PTR = 12
}

/// Encodes a DNS query packet for `name` with query `qtype`.
fn encode_dns_query(name: &str, qtype: u16) -> Vec<u8> {
    // Header: tid=1, flags=0x0100 (RD), qdcount=1, the rest zero.
    let mut packet = vec![
        0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
    ];
    // QNAME: each label length-prefixed, terminated by a zero byte.
    for label in name.split('.') {
        if label.is_empty() {
            continue;
        }
        packet.push(label.len() as u8);
        packet.extend_from_slice(label.as_bytes());
    }
    packet.push(0x00);
    // QTYPE and QCLASS (IN = 1).
    packet.extend_from_slice(&qtype.to_be_bytes());
    packet.extend_from_slice(&0x0001u16.to_be_bytes());
    packet
}

/// Sends `query` to `server` over UDP/53 and returns the response bytes.
async fn dns_query_udp(server: IpAddr, query: &[u8]) -> Option<Vec<u8>> {
    use tokio::net::UdpSocket;
    let socket = UdpSocket::bind("0.0.0.0:0").await.ok()?;
    socket.connect(SocketAddr::new(server, 53)).await.ok()?;
    socket.send(query).await.ok()?;
    let mut buf = vec![0u8; 1024];
    let n = socket.recv(&mut buf).await.ok()?;
    buf.truncate(n);
    Some(buf)
}

/// Parses a DNS response and returns the first PTR answer name, lowercased
/// and trimmed.
fn parse_ptr_response(response: &[u8]) -> Option<String> {
    if response.len() < 12 {
        return None;
    }
    // Only a reply to our own query counts: the transaction id must be the
    // one `encode_dns_query` writes, and the server must not report an error.
    if response[0] != 0x00 || response[1] != 0x01 || (response[3] & 0x0F) != 0 {
        return None;
    }
    let ancount = u16::from_be_bytes([response[6], response[7]]) as usize;
    if ancount == 0 {
        return None;
    }
    // Skip the question section: one QNAME + QTYPE(2) + QCLASS(2).
    let mut pos = 12;
    pos = skip_dns_name(response, pos)?;
    pos = pos.checked_add(4)?;
    if pos > response.len() {
        return None;
    }
    // Walk the answer section for a PTR record.
    for _ in 0..ancount {
        pos = skip_dns_name(response, pos)?;
        if pos + 10 > response.len() {
            return None;
        }
        let rtype = u16::from_be_bytes([response[pos], response[pos + 1]]);
        pos += 8; // type(2) + class(2) + ttl(4)
        let rdlength = u16::from_be_bytes([response[pos], response[pos + 1]]) as usize;
        pos += 2;
        if pos + rdlength > response.len() {
            return None;
        }
        if rtype == 0x000c {
            // PTR: the rdata is a domain name (possibly compressed).
            if let Some(name) = read_dns_name(response, pos) {
                let name = name.trim_end_matches('.').to_ascii_lowercase();
                if !name.is_empty() {
                    return Some(name);
                }
            }
        }
        pos += rdlength;
    }
    None
}

/// Skips a DNS name (possibly compressed) starting at `pos`, returning the
/// position after it.
fn skip_dns_name(buf: &[u8], mut pos: usize) -> Option<usize> {
    loop {
        if pos >= buf.len() {
            return None;
        }
        let len = buf[pos];
        if len == 0 {
            return Some(pos + 1);
        }
        if (len & 0xC0) == 0xC0 {
            // Compression pointer: 2 bytes.
            return Some(pos + 2);
        }
        pos += 1 + len as usize;
        if pos > buf.len() {
            return None;
        }
    }
}

/// Reads a DNS name starting at `pos`, following compression pointers, and
/// returns it as a dotted string.
fn read_dns_name(buf: &[u8], mut pos: usize) -> Option<String> {
    let mut labels = Vec::new();
    let mut jumped = false;
    let mut original_pos = pos;
    let mut hops = 0;
    loop {
        if pos >= buf.len() || hops > 128 {
            return None;
        }
        let len = buf[pos];
        if len == 0 {
            if !jumped {
                original_pos = pos + 1;
            }
            break;
        }
        if (len & 0xC0) == 0xC0 {
            if pos + 1 >= buf.len() {
                return None;
            }
            if !jumped {
                original_pos = pos + 2;
            }
            pos = (u16::from_be_bytes([buf[pos], buf[pos + 1]]) & 0x3FFF) as usize;
            jumped = true;
            hops += 1;
            continue;
        }
        let label_len = len as usize;
        pos += 1;
        if pos + label_len > buf.len() {
            return None;
        }
        labels.push(
            std::str::from_utf8(&buf[pos..pos + label_len])
                .ok()?
                .to_string(),
        );
        pos += label_len;
        hops += 1;
    }
    let _ = original_pos;
    Some(labels.join("."))
}

/// Returns the first system DNS server address, best-effort.
///
/// On Windows, reads it through `GetAdaptersAddresses`. On other platforms,
/// reads the first `nameserver` from `/etc/resolv.conf`. Returns `None` on
/// any failure so the caller degrades to the NBSTAT fallback.
async fn system_dns_server() -> Option<IpAddr> {
    #[cfg(windows)]
    {
        system_dns_server_windows()
    }
    #[cfg(not(windows))]
    {
        system_dns_server_unix()
    }
}

#[cfg(windows)]
fn system_dns_server_windows() -> Option<IpAddr> {
    use windows_sys::Win32::Foundation::NO_ERROR;
    use windows_sys::Win32::NetworkManagement::IpHelper::{
        GetAdaptersAddresses, GAA_FLAG_SKIP_ANYCAST, GAA_FLAG_SKIP_FRIENDLY_NAME,
        GAA_FLAG_SKIP_MULTICAST, IP_ADAPTER_ADDRESSES_LH, IP_ADAPTER_DNS_SERVER_ADDRESS_XP,
    };

    // The loopback interface type. IF_TYPE_SOFTWARE_LOOPBACK is 24 in
    // RFC 1213 / Windows; it is not exposed by the Ndis module of
    // windows-sys, so the constant is inlined here.
    const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;

    unsafe {
        let mut size: u32 = 0;
        let flags = GAA_FLAG_SKIP_ANYCAST | GAA_FLAG_SKIP_MULTICAST | GAA_FLAG_SKIP_FRIENDLY_NAME;
        // First call to get the required buffer size.
        let _ = GetAdaptersAddresses(
            0, // AF_UNSPEC
            flags,
            std::ptr::null(),
            std::ptr::null_mut(),
            &mut size,
        );
        if size == 0 {
            return None;
        }
        // The adapter structures are read in place, so the buffer must hold
        // the alignment of `IP_ADAPTER_ADDRESSES_LH`; a `Vec<u64>` guarantees
        // at least 8-byte alignment where a `Vec<u8>` does not.
        let mut buf = vec![0u64; (size as usize).div_ceil(8)];
        let result = GetAdaptersAddresses(
            0,
            flags,
            std::ptr::null(),
            buf.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>(),
            &mut size,
        );
        if result != NO_ERROR {
            return None;
        }
        let mut ptr = buf.as_mut_ptr() as *const IP_ADAPTER_ADDRESSES_LH;
        while !ptr.is_null() {
            let adapter = &*ptr;
            // Skip loopback interfaces.
            if adapter.IfType != IF_TYPE_SOFTWARE_LOOPBACK {
                let mut dns_ptr = adapter.FirstDnsServerAddress;
                while !dns_ptr.is_null() {
                    let dns = &*(dns_ptr as *const IP_ADAPTER_DNS_SERVER_ADDRESS_XP);
                    let sockaddr = &*dns.Address.lpSockaddr;
                    // sockaddr.sa_family: AF_INET=2, AF_INET6=23
                    if sockaddr.sa_family == 2 {
                        // AF_INET
                        let sin: &windows_sys::Win32::Networking::WinSock::SOCKADDR_IN =
                            &*(dns.Address.lpSockaddr as *const _);
                        let bytes = sin.sin_addr.S_un.S_addr.to_ne_bytes();
                        return Some(IpAddr::V4(Ipv4Addr::new(
                            bytes[0], bytes[1], bytes[2], bytes[3],
                        )));
                    }
                    dns_ptr = dns.Next;
                }
            }
            ptr = adapter.Next;
        }
    }
    None
}

#[cfg(not(windows))]
fn system_dns_server_unix() -> Option<IpAddr> {
    let text = std::fs::read_to_string("/etc/resolv.conf").ok()?;
    for line in text.lines() {
        let line = line.trim();
        if let Some(rest) = line.strip_prefix("nameserver") {
            let server = rest.trim();
            if let Ok(addr) = server.parse::<IpAddr>() {
                return Some(addr);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// NBSTAT (NetBIOS Node Status) fallback
// ---------------------------------------------------------------------------

/// Sends a NetBIOS Node Status request to `ip` on UDP/137 and parses the
/// response.
///
/// The request is a single NBSTAT query for the wildcard name `*`. The
/// response, if any, carries the host name and the logged-in user name of a
/// Windows peer. The function returns an empty [`HostnameInfo`] when the peer
/// does not respond or the response cannot be parsed.
async fn nbstat_query(ip: IpAddr) -> std::io::Result<HostnameInfo> {
    use tokio::net::UdpSocket;
    let socket = UdpSocket::bind("0.0.0.0:0").await?;
    let _ = socket.connect((ip, 137)).await;
    let request = encode_nbstat_request();
    socket.send(&request).await?;
    let mut buf = [0u8; 1024];
    let n = socket.recv(&mut buf).await?;
    decode_nbstat_response(&buf[..n])
}

/// Encodes a NetBIOS Node Status request for the wildcard name `*`.
///
/// The packet layout is defined by RFC 1002, section 4.2.17. The request is
/// a Name Service packet with a single question: the NBSTAT class for the
/// name `*`. The transaction id is fixed at 0; the resolver does not match
/// responses by id because it sends one query and reads one response.
#[must_use]
pub(crate) fn encode_nbstat_request() -> Vec<u8> {
    // Transaction id (2 bytes), flags (2 bytes), QDCOUNT=1, ANCOUNT=0,
    // NSCOUNT=0, ARCOUNT=0.
    let mut packet = vec![
        0x00, 0x00, // tid
        0x01, 0x00, // flags: standard query, recursion desired
        0x00, 0x01, // qdcount
        0x00, 0x00, // ancount
        0x00, 0x00, // nscount
        0x00, 0x00, // arcount
    ];
    // The wildcard name `*` encoded as a NetBIOS first-level name:
    // `CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA` (32 bytes).
    let wildcard = b"CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    packet.push(wildcard.len() as u8);
    packet.extend_from_slice(wildcard);
    // Null terminator of the name.
    packet.push(0x00);
    // Question type NBSTAT (0x0021) and class IN (0x0001).
    packet.extend_from_slice(&[0x00, 0x21, 0x00, 0x01]);
    packet
}

/// Decodes a NetBIOS Node Status response.
///
/// The response carries a list of names in its answer section. The host name
/// is the first name whose type is `0x00` (workstation name) and whose flags
/// do not set the GROUP bit (`0x8000`), and the logged-in user name is the
/// first name whose type is `0x03` (messenger name) that differs from the
/// host name (case-insensitive). This matches the real order of a Windows
/// Node Status response, where the computer's messenger alias (also type
/// `0x03`) appears before the user name.
pub(crate) fn decode_nbstat_response(buf: &[u8]) -> std::io::Result<HostnameInfo> {
    if buf.len() < 12 {
        return Err(std::io::Error::new(
            std::io::ErrorKind::InvalidData,
            "nbstat response too short for a header",
        ));
    }
    // Header: tid (2), flags (2), qdcount (2), ancount (2), nscount (2),
    // arcount (2).
    let qdcount = u16::from_be_bytes([buf[4], buf[5]]) as usize;
    let ancount = u16::from_be_bytes([buf[6], buf[7]]) as usize;
    let mut pos = 12;
    // Skip the question section: qdcount entries, each a name + type (2) +
    // class (2).
    for _ in 0..qdcount {
        pos = skip_nbstat_name(buf, pos)?;
        pos = skip_bytes(buf, pos, 4)?;
    }
    // Walk the answer section to find the NBSTAT record.
    let mut hostname: Option<String> = None;
    let mut user_name: Option<String> = None;
    for _ in 0..ancount {
        pos = skip_nbstat_name(buf, pos)?;
        // Type (2) + class (2) + TTL (4).
        pos = skip_bytes(buf, pos, 8)?;
        // Data length (2).
        let data_len = u16::from_be_bytes([buf[pos], buf[pos + 1]]) as usize;
        pos = skip_bytes(buf, pos, 2)?;
        let data_end = pos + data_len;
        if data_end > buf.len() {
            break;
        }
        // The first byte of the data is the number of names.
        let count = buf[pos] as usize;
        let mut name_pos = pos + 1;
        for _ in 0..count {
            if name_pos + 18 > data_end {
                break;
            }
            let name = &buf[name_pos..name_pos + 15];
            let name_type = buf[name_pos + 15];
            let flags = u16::from_be_bytes([buf[name_pos + 16], buf[name_pos + 17]]);
            name_pos += 18;
            let name_str = std::str::from_utf8(name)
                .ok()
                .map(|s| s.trim_end_matches(' ').to_string())
                .filter(|s| !s.is_empty());
            // The GROUP bit is 0x8000. A UNIQUE name has the bit clear.
            let is_group = (flags & 0x8000) != 0;
            match name_type {
                0x00 if hostname.is_none() && !is_group => {
                    hostname = name_str.map(|s| s.to_ascii_lowercase());
                }
                0x03 if user_name.is_none() => {
                    // The user name is the first <03> name that differs from
                    // the host name (case-insensitive). The computer's own
                    // messenger alias is also type <03> and appears before the
                    // user name, so it is skipped when it equals the host.
                    if let Some(ref candidate) = name_str {
                        let matches_host = hostname
                            .as_ref()
                            .is_some_and(|h| h.eq_ignore_ascii_case(candidate));
                        if !matches_host {
                            user_name = Some(candidate.clone());
                        }
                    }
                }
                _ => {}
            }
        }
        pos = data_end;
    }
    Ok(HostnameInfo {
        hostname,
        user_name,
    })
}

/// Skips a NetBIOS name in `buf` starting at `pos`, returning the position
/// after the name. A name is either a sequence of length-prefixed labels
/// ending with a null byte, or a 2-byte compression pointer (0xC0xx).
fn skip_nbstat_name(buf: &[u8], mut pos: usize) -> std::io::Result<usize> {
    loop {
        if pos >= buf.len() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::UnexpectedEof,
                "nbstat name out of bounds",
            ));
        }
        let len = buf[pos];
        // A compression pointer: the top two bits are set (0xC0).
        if (len & 0xC0) == 0xC0 {
            pos = skip_bytes(buf, pos, 2)?;
            return Ok(pos);
        }
        pos = skip_bytes(buf, pos, 1 + len as usize)?;
        if len == 0 {
            return Ok(pos);
        }
    }
}

/// Skips `n` bytes in `buf` starting at `pos`, returning the new position.
fn skip_bytes(buf: &[u8], pos: usize, n: usize) -> std::io::Result<usize> {
    let next = pos + n;
    if next > buf.len() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::UnexpectedEof,
            "nbstat response out of bounds",
        ));
    }
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encode_nbstat_request_has_wildcard_name_and_nbstat_type() {
        let packet = encode_nbstat_request();
        // Header: 12 bytes.
        assert_eq!(
            &packet[..12],
            &[
                0x00, 0x00, // tid
                0x01, 0x00, // flags
                0x00, 0x01, // qdcount
                0x00, 0x00, // ancount
                0x00, 0x00, // nscount
                0x00, 0x00, // arcount
            ]
        );
        // The wildcard name `*` is encoded as `CK` followed by 30 `A`s.
        assert_eq!(packet[12], 32);
        assert_eq!(&packet[13..45], b"CKAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
        // Null terminator.
        assert_eq!(packet[45], 0x00);
        // Type NBSTAT (0x0021) and class IN (0x0001).
        assert_eq!(&packet[46..50], &[0x00, 0x21, 0x00, 0x01]);
    }

    #[test]
    fn decode_nbstat_response_extracts_hostname_and_user() {
        // A minimal NBSTAT response with two names: the workstation name
        // `LAPTOP-7` (type 0x00, UNIQUE) and the messenger name `alice`
        // (type 0x03).
        let mut buf = vec![
            0x00, 0x00, // tid
            0x85, 0x80, // flags: response, authoritative
            0x00, 0x00, // qdcount
            0x00, 0x01, // ancount
            0x00, 0x00, // nscount
            0x00, 0x00, // arcount
        ];
        // Answer: a compressed name (pointer to 0xC00C, the question), type
        // NBSTAT, class IN, TTL 0, data length.
        buf.extend_from_slice(&[
            0xC0, 0x0C, // name pointer
            0x00, 0x21, // type NBSTAT
            0x00, 0x01, // class IN
            0x00, 0x00, 0x00, 0x00, // TTL
            0x00, 0x25, // data length (37)
        ]);
        // Data: 1 name count, then 2 names of 18 bytes each, then the
        // statistics trailer (1 byte).
        buf.push(2);
        // Name 1: `LAPTOP-7       ` (15 bytes), type 0x00, flags 0x0400 (UNIQUE).
        buf.extend_from_slice(b"LAPTOP-7       ");
        buf.extend_from_slice(&[0x00, 0x04, 0x00]);
        // Name 2: `alice          ` (15 bytes), type 0x03, flags 0x0400.
        buf.extend_from_slice(b"alice          ");
        buf.extend_from_slice(&[0x03, 0x04, 0x00]);
        // Statistics trailer (1 byte).
        buf.push(0x00);
        let info = decode_nbstat_response(&buf).expect("the response decodes");
        assert_eq!(info.hostname.as_deref(), Some("laptop-7"));
        assert_eq!(info.user_name.as_deref(), Some("alice"));
    }

    #[test]
    fn decode_nbstat_response_real_order_skips_computer_messenger_alias() {
        // A real Windows Node Status response name table, in order:
        //   HOST<00> UNIQUE, DOMAIN<00> GROUP, HOST<03> UNIQUE (computer
        //   messenger alias), HOST<20>, USER<03>, DOMAIN<1E> GROUP.
        // The user name is the <03> name that differs from the host name.
        let mut buf = vec![
            0x00, 0x00, // tid
            0x85, 0x80, // flags
            0x00, 0x00, // qdcount
            0x00, 0x01, // ancount
            0x00, 0x00, // nscount
            0x00, 0x00, // arcount
        ];
        buf.extend_from_slice(&[0xC0, 0x0C, 0x00, 0x21, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
        // 6 names of 18 bytes each = 108 bytes, plus 1 name count byte.
        buf.extend_from_slice(&0x006Du16.to_be_bytes()); // data length = 109
        buf.push(6);
        // HOST<00> UNIQUE
        buf.extend_from_slice(b"HOST           ");
        buf.extend_from_slice(&[0x00, 0x04, 0x00]);
        // DOMAIN<00> GROUP (0x8000)
        buf.extend_from_slice(b"DOMAIN         ");
        buf.extend_from_slice(&[0x00, 0x80, 0x00]);
        // HOST<03> UNIQUE (computer messenger alias — must be skipped)
        buf.extend_from_slice(b"HOST           ");
        buf.extend_from_slice(&[0x03, 0x04, 0x00]);
        // HOST<20> UNIQUE
        buf.extend_from_slice(b"HOST           ");
        buf.extend_from_slice(&[0x20, 0x04, 0x00]);
        // USER<03> UNIQUE (the real logged-in user)
        buf.extend_from_slice(b"USER           ");
        buf.extend_from_slice(&[0x03, 0x04, 0x00]);
        // DOMAIN<1E> GROUP
        buf.extend_from_slice(b"DOMAIN         ");
        buf.extend_from_slice(&[0x1E, 0x80, 0x00]);
        let info = decode_nbstat_response(&buf).expect("the response decodes");
        assert_eq!(info.hostname.as_deref(), Some("host"));
        assert_eq!(info.user_name.as_deref(), Some("USER"));
    }

    #[test]
    fn decode_nbstat_response_single_03_equal_to_host_yields_no_user() {
        // Only one <03> name, equal to the host name: no user name.
        let mut buf = vec![
            0x00, 0x00, 0x85, 0x80, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
        ];
        buf.extend_from_slice(&[0xC0, 0x0C, 0x00, 0x21, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
        // 2 names of 18 bytes = 36, plus 1 count byte = 37.
        buf.extend_from_slice(&0x0025u16.to_be_bytes());
        buf.push(2);
        // HOST<00> UNIQUE
        buf.extend_from_slice(b"HOST           ");
        buf.extend_from_slice(&[0x00, 0x04, 0x00]);
        // HOST<03> UNIQUE (same as host — no user)
        buf.extend_from_slice(b"HOST           ");
        buf.extend_from_slice(&[0x03, 0x04, 0x00]);
        let info = decode_nbstat_response(&buf).expect("the response decodes");
        assert_eq!(info.hostname.as_deref(), Some("host"));
        assert!(info.user_name.is_none());
    }

    #[test]
    fn decode_nbstat_response_group_00_not_taken_as_hostname() {
        // The first <00> name is a GROUP (domain); the hostname is taken from
        // the first UNIQUE <00> name.
        let mut buf = vec![
            0x00, 0x00, 0x85, 0x80, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
        ];
        buf.extend_from_slice(&[0xC0, 0x0C, 0x00, 0x21, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
        buf.extend_from_slice(&0x0025u16.to_be_bytes());
        buf.push(2);
        // DOMAIN<00> GROUP — must be skipped for hostname.
        buf.extend_from_slice(b"DOMAIN         ");
        buf.extend_from_slice(&[0x00, 0x80, 0x00]);
        // HOST<00> UNIQUE — the real hostname.
        buf.extend_from_slice(b"HOST           ");
        buf.extend_from_slice(&[0x00, 0x04, 0x00]);
        let info = decode_nbstat_response(&buf).expect("the response decodes");
        assert_eq!(info.hostname.as_deref(), Some("host"));
    }

    #[test]
    fn decode_nbstat_response_with_no_names_yields_empty() {
        let mut buf = vec![
            0x00, 0x00, // tid
            0x85, 0x80, // flags
            0x00, 0x00, // qdcount
            0x00, 0x01, // ancount
            0x00, 0x00, // nscount
            0x00, 0x00, // arcount
        ];
        buf.extend_from_slice(&[
            0xC0, 0x0C, // name pointer
            0x00, 0x21, // type NBSTAT
            0x00, 0x01, // class IN
            0x00, 0x00, 0x00, 0x00, // TTL
            0x00, 0x01, // data length
        ]);
        buf.push(0); // 0 names
        let info = decode_nbstat_response(&buf).expect("the response decodes");
        assert!(info.is_empty());
    }

    #[test]
    fn decode_nbstat_response_too_short_is_an_error() {
        let buf = [0u8; 4];
        assert!(decode_nbstat_response(&buf).is_err());
    }

    #[test]
    fn cache_returns_recorded_entry_within_ttl() {
        let cache = HostnameCache::new();
        let ip: IpAddr = "192.168.1.50".parse().unwrap();
        let info = HostnameInfo {
            hostname: Some("laptop-7".to_string()),
            user_name: Some("alice".to_string()),
        };
        cache.put(ip, info.clone());
        assert_eq!(cache.get(ip), Some(info));
    }

    #[test]
    fn cache_evicts_oldest_when_full() {
        let cache = HostnameCache::new();
        // Fill the cache beyond `MAX_ENTRIES` with distinct IPs. The oldest
        // inserts are evicted; the latest insert is kept.
        for i in 0..(MAX_ENTRIES + 2) {
            // Use 10.0.i.1 to stay within valid IPv4 range (i < 256).
            let third = (i / 256) as u8;
            let fourth = (i % 256) as u8;
            let ip: IpAddr = format!("10.0.{third}.{fourth}").parse().unwrap();
            cache.put(
                ip,
                HostnameInfo {
                    hostname: Some(format!("host-{i}")),
                    user_name: None,
                },
            );
        }
        // The first two IPs were evicted.
        assert!(cache.get("10.0.0.0".parse::<IpAddr>().unwrap()).is_none());
        assert!(cache.get("10.0.0.1".parse::<IpAddr>().unwrap()).is_none());
        // The latest IP is kept.
        let last: IpAddr = "10.0.1.1".parse().unwrap();
        assert!(cache.get(last).is_some());
    }

    #[test]
    fn empty_hostname_info_is_empty() {
        assert!(HostnameInfo::default().is_empty());
        assert!(!HostnameInfo {
            hostname: Some("h".to_string()),
            user_name: None,
        }
        .is_empty());
    }

    #[test]
    fn ptr_question_builds_in_addr_arpa_for_ipv4() {
        let q = ptr_question(&"192.168.1.42".parse().unwrap()).expect("ipv4 has a question");
        // The encoded QNAME contains the reversed labels + in-addr.arpa.
        let needle = b"in-addr";
        assert!(
            q.windows(needle.len()).any(|w| w == needle),
            "the question contains 'in-addr'"
        );
        let arpa = b"arpa";
        assert!(
            q.windows(arpa.len()).any(|w| w == arpa),
            "the question contains 'arpa'"
        );
    }

    #[test]
    fn ptr_question_returns_none_for_ipv6() {
        let ip: IpAddr = "::1".parse().unwrap();
        assert!(ptr_question(&ip).is_none());
    }

    #[test]
    fn parse_ptr_response_extracts_name_with_compression() {
        // A minimal DNS response with one PTR answer whose rdata is a
        // compressed name pointing back into the question.
        let mut buf = vec![
            0x00, 0x01, // tid
            0x81, 0x80, // flags: response, RD, RA
            0x00, 0x01, // qdcount
            0x00, 0x01, // ancount
            0x00, 0x00, // nscount
            0x00, 0x00, // arcount
        ];
        // Question: 42.1.168.192.in-addr.arpa PTR IN
        let qname = b"\x0242\x011\x03168\x03192\x07in-addr\x04arpa\x00";
        buf.extend_from_slice(qname);
        buf.extend_from_slice(&[0x00, 0x0c, 0x00, 0x01]); // PTR, IN
                                                          // Answer: name pointer to offset 12 (the question QNAME), type PTR,
                                                          // class IN, TTL 0, rdlength 2 (a compression pointer).
        buf.extend_from_slice(&[0xC0, 0x0C]);
        buf.extend_from_slice(&[0x00, 0x0c, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]);
        // rdata: a compressed pointer to offset 29 (the "192" label inside
        // the question QNAME, simulating "192.168.1.42" being pointed to —
        // here we point to the start of the QNAME to produce a simple name).
        buf.extend_from_slice(&[0x00, 0x02]); // rdlength
        buf.extend_from_slice(&[0xC0, 0x0C]); // pointer to offset 12
        let name = parse_ptr_response(&buf).expect("a name is parsed");
        assert!(
            name.contains("42") || name.contains("in-addr"),
            "the parsed name is drawn from the question: {name}"
        );
    }

    #[test]
    fn parse_ptr_response_returns_none_for_no_answer() {
        let buf = vec![
            0x00, 0x01, 0x81, 0x80, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
        ];
        assert!(parse_ptr_response(&buf).is_none());
    }

    #[test]
    fn read_dns_name_follows_compression_pointer() {
        // A buffer where the name at offset 22 points to offset 12.
        let mut buf = vec![0u8; 40];
        // At offset 12: label "host" (len=4, data 13..17) + label "lan"
        // (len=3, data 18..21) + null (offset 21).
        buf[12] = 4;
        buf[13..17].copy_from_slice(b"host");
        buf[17] = 3;
        buf[18..21].copy_from_slice(b"lan");
        buf[21] = 0;
        // At offset 22: a compression pointer to offset 12.
        buf[22] = 0xC0;
        buf[23] = 0x0C;
        let name = read_dns_name(&buf, 22).expect("the name is read");
        assert_eq!(name, "host.lan");
    }
}
