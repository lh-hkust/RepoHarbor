//! Parsing of client metadata from HTTP request headers.
//!
//! The LAN pairing page has no way to read the operating system hostname,
//! the browser profile directory or the browser login account: no Web API
//! exposes them. What the page *can* offer, together with the headers a
//! browser sends, is enough to build a device name that is more informative
//! than `<Platform> browser`:
//!
//! - **Browser name and version**: `Sec-CH-UA` (Chromium-based browsers) or
//!   the `User-Agent` header (Firefox, Safari and everything else).
//! - **Operating system**: `Sec-CH-UA-Platform` (Chromium) or the `User-Agent`
//!   header.
//! - **Mobile**: `Sec-CH-UA-Mobile` (Chromium) or the `User-Agent` header.
//! - **Language**: `Accept-Language`.
//!
//! Every field is optional: a header that is missing or cannot be parsed
//! yields `None`, and the caller falls back to a less informative name. No
//! parsing step ever panics.
//!
//! The module is pure: it reads a [`HeaderMap`] and returns a [`ClientInfo`].
//! It does no I/O, holds no state and creates no subprocess.

use axum::http::{header, HeaderMap, HeaderName};
use serde::{Deserialize, Serialize};

/// The client metadata extracted from the request headers of a LAN device.
///
/// Every field is optional. A `None` field means the header was missing or
/// could not be parsed; the caller falls back to a less informative value.
/// The fields are kept small and printable, so they can be persisted in
/// `lan-state.json` and shown in the owner panel without further cleaning.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ClientInfo {
    /// The browser display name, for example `Microsoft Edge` or
    /// `Google Chrome`. `None` when no browser could be identified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser: Option<String>,

    /// The browser major version, for example `120`. `None` when the version
    /// could not be parsed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub browser_version: Option<String>,

    /// The operating system display name, for example `Windows`, `macOS`,
    /// `Linux`, `Android`, `iOS`, `iPadOS` or `Chrome OS`. `None` when the
    /// operating system could not be identified.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,

    /// Whether the device is a mobile device. `false` when the header that
    /// carries it is missing or not `?1`.
    #[serde(default)]
    pub mobile: bool,

    /// The preferred language tag, for example `en-US` or `zh-CN`. `None`
    /// when `Accept-Language` is missing or empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
}

impl ClientInfo {
    /// A device name built from the browser and the operating system, the
    /// two fields the owner panel shows as the title of a session.
    ///
    /// The format is `<Browser> · <OS>` when both are known, `<Browser>`
    /// when only the browser is known, and `<OS> device` when only the
    /// operating system is known. `None` when neither is known: the caller
    /// then keeps the name the device supplied, or falls back to the legacy
    /// `<Platform> browser` form.
    #[must_use]
    pub fn default_device_name(&self) -> Option<String> {
        let browser = self
            .browser
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let os = self.os.as_deref().map(str::trim).filter(|s| !s.is_empty());
        match (browser, os) {
            (Some(browser), Some(os)) => Some(format!("{browser} · {os}")),
            (Some(browser), None) => Some(browser.to_string()),
            (None, Some(os)) => Some(format!("{os} device")),
            (None, None) => None,
        }
    }

    /// Whether this `ClientInfo` carries no information at all.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.browser.is_none()
            && self.browser_version.is_none()
            && self.os.is_none()
            && !self.mobile
            && self.language.is_none()
    }
}

/// Parses [`ClientInfo`] from `headers`.
///
/// The function never panics: a header that is missing, malformed or too
/// long yields `None` for the field it would have filled. The order is
/// `Sec-CH-UA` first (the Chromium Client Hints), then the `User-Agent`
/// fallback, then `Sec-CH-UA-Mobile`, then `Sec-CH-UA-Platform`, then
/// `Accept-Language`.
#[must_use]
pub fn parse_client_info(headers: &HeaderMap) -> ClientInfo {
    let (browser, browser_version) = parse_browser(headers);
    let os = parse_os(headers);
    let mobile = parse_mobile(headers);
    let language = parse_language(headers);
    ClientInfo {
        browser: browser.and_then(|b| clean_field(&b)),
        browser_version: browser_version.and_then(|v| clean_field(&v)),
        os: os.and_then(|o| clean_field(&o)),
        mobile,
        language: language.and_then(|l| clean_field(&l)),
    }
}

/// Parses the browser display name and major version.
///
/// `Sec-CH-UA` is preferred: a Chromium-based browser sends it as
/// `"<brand>";v="<major>", ...`. The function returns the first brand that
/// is not `Not.A/Brand` (a Chromium placeholder) and its major version.
///
/// The `User-Agent` fallback covers Firefox, Safari, Opera and everything
/// else. The order of the checks matters: `Edg/` is checked before `Chrome/`
/// because Edge also carries `Chrome/`, and `OPR/` is checked before
/// `Chrome/` for the same reason.
fn parse_browser(headers: &HeaderMap) -> (Option<String>, Option<String>) {
    if let Some((brand, version)) = parse_sec_ch_ua_brand_and_version(headers) {
        return (Some(brand), version);
    }
    let Some(ua) = single_header_str(headers, header::USER_AGENT) else {
        return (None, None);
    };
    parse_browser_from_user_agent(ua)
}

/// Parses the browser name and major version from a `User-Agent` string.
///
/// The order of the checks matters: `Edg/` is checked before `Chrome/`
/// because Edge also carries `Chrome/`, and `OPR/` is checked before
/// `Chrome/` for the same reason. Safari is matched last, after `Version/`,
/// because every WebKit browser carries `Safari/`.
fn parse_browser_from_user_agent(ua: &str) -> (Option<String>, Option<String>) {
    // Microsoft Edge: `Edg/<major>.<minor>...`
    if let Some(position) = ua.find("Edg/") {
        return (
            Some("Microsoft Edge".to_string()),
            parse_version_at(&ua[position + 4..]),
        );
    }
    // Opera: `OPR/<major>.<minor>...`
    if let Some(position) = ua.find("OPR/") {
        return (
            Some("Opera".to_string()),
            parse_version_at(&ua[position + 4..]),
        );
    }
    // Firefox: `Firefox/<major>.<minor>...` — checked before Chrome because
    // some Firefox builds carry a `Chrome/` token for compatibility.
    if let Some(position) = ua.find("Firefox/") {
        return (
            Some("Mozilla Firefox".to_string()),
            parse_version_at(&ua[position + 8..]),
        );
    }
    // Google Chrome: `Chrome/<major>.<minor>...`
    if let Some(position) = ua.find("Chrome/") {
        return (
            Some("Google Chrome".to_string()),
            parse_version_at(&ua[position + 7..]),
        );
    }
    // Safari: `Version/<major>.<minor>... Safari/...`. The `Version/` token
    // is the one that carries the Safari major version; `Safari/` carries
    // the WebKit build number, which is not the version the user knows.
    if let Some(position) = ua.find("Version/") {
        return (
            Some("Safari".to_string()),
            parse_version_at(&ua[position + 8..]),
        );
    }
    (None, None)
}

/// Parses the browser brand and its major version from a `Sec-CH-UA` header,
/// as a matched pair.
///
/// The header is a comma-separated list of `"<brand>";v="<version>"` pairs.
/// Chrome shuffles the order of the brands, so the function cannot rely on
/// position. The `Not.A/Brand` / `Not_A Brand` GREASE placeholder and the
/// empty brand are skipped. The function prefers a real brand that is not
/// `Chromium` (e.g. `Google Chrome`, `Microsoft Edge`); only when no such
/// brand exists does it return `Chromium`. The version is the version paired
/// with the selected brand, so it is never the GREASE version.
fn parse_sec_ch_ua_brand_and_version(headers: &HeaderMap) -> Option<(String, Option<String>)> {
    let value = single_header_str(headers, HeaderName::from_static("sec-ch-ua"))?;
    let pairs = parse_sec_ch_ua_pairs(value);
    // First pass: a real, non-Chromium brand.
    for (brand, version) in &pairs {
        if is_real_brand(brand) && !brand.eq_ignore_ascii_case("Chromium") {
            return Some((brand.clone(), version.clone()));
        }
    }
    // Second pass: Chromium is the only real brand left.
    for (brand, version) in &pairs {
        if is_real_brand(brand) {
            return Some((brand.clone(), version.clone()));
        }
    }
    None
}

/// Parses a `Sec-CH-UA` header value into a list of `(brand, version)` pairs.
///
/// The brands are quoted, so a simple split on `","` is not enough: a brand
/// can contain a comma. The pairs are separated by `", ` and each pair starts
/// with a `"`. The version is the value of the `v="..."` token that follows
/// the brand in the same pair.
fn parse_sec_ch_ua_pairs(value: &str) -> Vec<(String, Option<String>)> {
    let mut pairs = Vec::new();
    for pair in value.split("\",") {
        // Each pair is `"<brand>";v="<version>"` or `;v="<version>"` after the
        // first split. The leading `"` of the brand may have been consumed
        // by the split.
        let pair = pair.trim_start_matches(' ').trim_start_matches('"');
        let Some(brand_end) = pair.find('"') else {
            continue;
        };
        let brand = &pair[..brand_end];
        if brand.is_empty() {
            continue;
        }
        let rest = &pair[brand_end..];
        let version = rest.find("v=\"").and_then(|v_start| {
            let after = &rest[v_start + 3..];
            let v_end = after.find('"')?;
            let version = &after[..v_end];
            let major = version.split('.').next().unwrap_or(version);
            if !major.is_empty() && major.bytes().all(|b| b.is_ascii_digit()) {
                Some(major.to_string())
            } else {
                None
            }
        });
        pairs.push((brand.to_string(), version));
    }
    pairs
}

/// Whether a brand string is a real browser brand, not a GREASE placeholder.
fn is_real_brand(brand: &str) -> bool {
    !brand.is_empty()
        && !brand.eq_ignore_ascii_case("Not.A/Brand")
        && !brand.eq_ignore_ascii_case("Not_A Brand")
        && !brand.starts_with("Not")
}

/// Parses the operating system display name.
///
/// `Sec-CH-UA-Platform` is preferred: a Chromium-based browser sends it as
/// `"Windows"`, `"macOS"`, `"Linux"`, `"Android"`, `"iOS"`, `"iPadOS"` or
/// `"Chrome OS"`. The `User-Agent` fallback covers Firefox and Safari.
fn parse_os(headers: &HeaderMap) -> Option<String> {
    if let Some(platform) = parse_sec_ch_ua_platform(headers) {
        return Some(platform);
    }
    let ua = single_header_str(headers, header::USER_AGENT)?;
    parse_os_from_user_agent(ua)
}

/// Parses the operating system from a `User-Agent` string.
fn parse_os_from_user_agent(ua: &str) -> Option<String> {
    // iPadOS reports as macOS since iPadOS 13, but the UA also carries
    // `iPad` or `iPadOS`. Check it before macOS.
    if ua.contains("iPad") || ua.contains("iPadOS") {
        return Some("iPadOS".to_string());
    }
    if ua.contains("iPhone") || ua.contains("iOS") {
        return Some("iOS".to_string());
    }
    if ua.contains("Android") {
        return Some("Android".to_string());
    }
    if ua.contains("Windows") {
        return Some("Windows".to_string());
    }
    if ua.contains("Mac OS X") || ua.contains("Macintosh") {
        return Some("macOS".to_string());
    }
    if ua.contains("CrOS") {
        return Some("Chrome OS".to_string());
    }
    if ua.contains("Linux") || ua.contains("X11") {
        return Some("Linux".to_string());
    }
    None
}

/// Parses the `Sec-CH-UA-Platform` header.
fn parse_sec_ch_ua_platform(headers: &HeaderMap) -> Option<String> {
    let value = single_header_str(headers, HeaderName::from_static("sec-ch-ua-platform"))?;
    let value = value.trim().trim_matches('"');
    if value.is_empty() {
        return None;
    }
    Some(value.to_string())
}

/// Parses the `Sec-CH-UA-Mobile` header.
fn parse_mobile(headers: &HeaderMap) -> bool {
    let Some(value) = single_header_str(headers, HeaderName::from_static("sec-ch-ua-mobile"))
    else {
        // Fallback: `Mobile` or `Android` in the User-Agent.
        if let Some(ua) = single_header_str(headers, header::USER_AGENT) {
            return ua.contains("Mobile") || ua.contains("Android") || ua.contains("iPhone");
        }
        return false;
    };
    value.trim() == "?1"
}

/// Parses the preferred language from `Accept-Language`.
fn parse_language(headers: &HeaderMap) -> Option<String> {
    let value = single_header_str(headers, header::ACCEPT_LANGUAGE)?;
    // `Accept-Language` is a comma-separated list of `<range>;q=<weight>`.
    // The first range is the preferred language.
    let first = value.split(',').next()?;
    let tag = first.split(';').next()?.trim();
    if tag.is_empty() || tag == "*" {
        return None;
    }
    Some(tag.to_string())
}

/// Parses the major version at the start of `rest`, the text after a
/// browser token like `Chrome/` or `Edg/`.
fn parse_version_at(rest: &str) -> Option<String> {
    let major = rest.split('.').next()?;
    let major = major.trim();
    if !major.is_empty() && major.bytes().all(|b| b.is_ascii_digit()) {
        Some(major.to_string())
    } else {
        None
    }
}

/// The one value of a header, when it is present once and is text.
///
/// A header whose value is longer than [`MAX_HEADER_BYTES`] yields `None`, so
/// a header carrying an unusually long payload does not reach the parser.
fn single_header_str(headers: &HeaderMap, name: HeaderName) -> Option<&str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?;
    if values.next().is_some() {
        return None;
    }
    let text = value.to_str().ok()?;
    if text.len() > MAX_HEADER_BYTES {
        return None;
    }
    Some(text)
}

/// The maximum length (in bytes) of a header value that `single_header_str`
/// returns. A longer value is treated as missing, so a header carrying an
/// unusually long payload does not reach the parser.
const MAX_HEADER_BYTES: usize = 512;

/// The maximum length (in characters) of a client metadata string field
/// (`browser`, `browser_version`, `os`, `language`). A longer value is
/// treated as `None`, so a forged or unusual header does not fill the state
/// file or the owner panel.
const MAX_FIELD_CHARS: usize = 64;

/// Cleans a client metadata string field: strips control characters, trims
/// the ends, and returns `None` when the result is empty or longer than
/// [`MAX_FIELD_CHARS`].
fn clean_field(value: &str) -> Option<String> {
    let mut cleaned = String::with_capacity(value.len());
    for ch in value.chars() {
        if !ch.is_control() {
            cleaned.push(ch);
        }
    }
    let cleaned = cleaned.trim();
    if cleaned.is_empty() || cleaned.chars().count() > MAX_FIELD_CHARS {
        None
    } else {
        Some(cleaned.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    /// Builds a `HeaderMap` from a list of `(name, value)` pairs.
    fn headers(pairs: &[(&str, &str)]) -> HeaderMap {
        let mut map = HeaderMap::new();
        for (name, value) in pairs {
            map.insert(
                HeaderName::from_bytes(name.as_bytes()).unwrap(),
                HeaderValue::from_str(value).unwrap(),
            );
        }
        map
    }

    #[test]
    fn parses_edge_from_user_agent() {
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
                  (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Microsoft Edge"));
        assert_eq!(info.browser_version.as_deref(), Some("120"));
        assert_eq!(info.os.as_deref(), Some("Windows"));
        assert!(!info.mobile);
    }

    #[test]
    fn parses_chrome_from_user_agent() {
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
                  (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Google Chrome"));
        assert_eq!(info.browser_version.as_deref(), Some("120"));
        assert_eq!(info.os.as_deref(), Some("Windows"));
    }

    #[test]
    fn parses_firefox_from_user_agent() {
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) \
                  Gecko/20100101 Firefox/121.0";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Mozilla Firefox"));
        assert_eq!(info.browser_version.as_deref(), Some("121"));
        assert_eq!(info.os.as_deref(), Some("Windows"));
    }

    #[test]
    fn parses_safari_from_user_agent() {
        let ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
                  (KHTML, like Gecko) Version/17.2 Safari/605.1.15";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Safari"));
        assert_eq!(info.browser_version.as_deref(), Some("17"));
        assert_eq!(info.os.as_deref(), Some("macOS"));
    }

    #[test]
    fn parses_ios_safari_from_user_agent() {
        let ua = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) \
                  AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 \
                  Mobile/15E148 Safari/604.1";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Safari"));
        assert_eq!(info.browser_version.as_deref(), Some("17"));
        assert_eq!(info.os.as_deref(), Some("iOS"));
        assert!(info.mobile);
    }

    #[test]
    fn parses_android_chrome_from_user_agent() {
        let ua = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 \
                  (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Google Chrome"));
        assert_eq!(info.browser_version.as_deref(), Some("120"));
        assert_eq!(info.os.as_deref(), Some("Android"));
        assert!(info.mobile);
    }

    #[test]
    fn parses_opera_from_user_agent() {
        let ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
                  (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Opera"));
        assert_eq!(info.browser_version.as_deref(), Some("106"));
    }

    #[test]
    fn parses_chromium_client_hints() {
        // Chrome shuffles the brand order, so the parser must not rely on
        // position. Here "Google Chrome" appears last; it must be selected
        // over "Chromium", and its version (120) must be paired with it —
        // not the GREASE version (8).
        let map = headers(&[
            (
                "sec-ch-ua",
                "\"Not_A Brand\";v=\"8\", \"Chromium\";v=\"120\", \"Google Chrome\";v=\"120\"",
            ),
            ("sec-ch-ua-mobile", "?0"),
            ("sec-ch-ua-platform", "\"Windows\""),
            ("accept-language", "en-US,en;q=0.9"),
        ]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Google Chrome"));
        assert_eq!(info.browser_version.as_deref(), Some("120"));
        assert_eq!(info.os.as_deref(), Some("Windows"));
        assert!(!info.mobile);
        assert_eq!(info.language.as_deref(), Some("en-US"));
    }

    #[test]
    fn parses_sec_ch_ua_prefers_real_brand_over_chromium_shuffled() {
        // The brands are shuffled so "Chromium" appears first and the real
        // brand ("Microsoft Edge") appears last. The parser must still pick
        // "Microsoft Edge" and pair its version.
        let map = headers(&[
            (
                "sec-ch-ua",
                "\"Chromium\";v=\"131\", \"Not_A Brand\";v=\"8\", \"Microsoft Edge\";v=\"131\"",
            ),
            ("sec-ch-ua-platform", "\"Windows\""),
        ]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Microsoft Edge"));
        assert_eq!(info.browser_version.as_deref(), Some("131"));
    }

    #[test]
    fn parses_sec_ch_ua_falls_back_to_chromium() {
        // Only "Chromium" is a real brand; the others are GREASE.
        let map = headers(&[
            (
                "sec-ch-ua",
                "\"Not_A Brand\";v=\"8\", \"Chromium\";v=\"120\"",
            ),
            ("sec-ch-ua-platform", "\"Linux\""),
        ]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Chromium"));
        assert_eq!(info.browser_version.as_deref(), Some("120"));
    }

    #[test]
    fn single_header_str_rejects_too_long_value() {
        let long = "x".repeat(MAX_HEADER_BYTES + 1);
        let map = headers(&[("sec-ch-ua-platform", &long)]);
        let info = parse_client_info(&map);
        assert!(info.os.is_none(), "a too-long header yields None");
    }

    #[test]
    fn clean_field_strips_control_chars_and_enforces_length() {
        assert_eq!(clean_field("  Windows  "), Some("Windows".to_string()));
        assert_eq!(clean_field("Win\x00dows\r\n"), Some("Windows".to_string()));
        assert!(
            clean_field("\x00\r\n\t").is_none(),
            "only control chars yields None"
        );
        let too_long = "a".repeat(MAX_FIELD_CHARS + 1);
        assert!(clean_field(&too_long).is_none(), "too long yields None");
        assert_eq!(
            clean_field(&"a".repeat(MAX_FIELD_CHARS)),
            Some("a".repeat(MAX_FIELD_CHARS)),
            "exactly at the limit is kept"
        );
    }

    #[test]
    fn parses_ipados_from_user_agent() {
        let ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 \
                  (KHTML, like Gecko) Version/17.2 Safari/605.1.15 iPad";
        let map = headers(&[("user-agent", ua)]);
        let info = parse_client_info(&map);
        assert_eq!(info.os.as_deref(), Some("iPadOS"));
    }

    #[test]
    fn missing_headers_yield_empty_info() {
        let map = HeaderMap::new();
        let info = parse_client_info(&map);
        assert!(info.is_empty());
        assert_eq!(info.default_device_name(), None);
    }

    #[test]
    fn default_device_name_combines_browser_and_os() {
        let info = ClientInfo {
            browser: Some("Microsoft Edge".to_string()),
            browser_version: Some("120".to_string()),
            os: Some("Windows".to_string()),
            mobile: false,
            language: None,
        };
        assert_eq!(
            info.default_device_name().as_deref(),
            Some("Microsoft Edge · Windows")
        );
    }

    #[test]
    fn default_device_name_browser_only() {
        let info = ClientInfo {
            browser: Some("Google Chrome".to_string()),
            browser_version: None,
            os: None,
            mobile: false,
            language: None,
        };
        assert_eq!(info.default_device_name().as_deref(), Some("Google Chrome"));
    }

    #[test]
    fn default_device_name_os_only() {
        let info = ClientInfo {
            browser: None,
            browser_version: None,
            os: Some("Android".to_string()),
            mobile: true,
            language: None,
        };
        assert_eq!(
            info.default_device_name().as_deref(),
            Some("Android device")
        );
    }

    #[test]
    fn default_device_name_neither() {
        let info = ClientInfo::default();
        assert_eq!(info.default_device_name(), None);
    }

    #[test]
    fn parses_language_from_accept_language() {
        let map = headers(&[("accept-language", "zh-CN,zh;q=0.9,en;q=0.8")]);
        let info = parse_client_info(&map);
        assert_eq!(info.language.as_deref(), Some("zh-CN"));
    }

    #[test]
    fn missing_accept_language_yields_no_language() {
        let map = headers(&[("user-agent", "Mozilla/5.0")]);
        let info = parse_client_info(&map);
        assert_eq!(info.language, None);
    }

    #[test]
    fn sec_ch_ua_skips_not_a_brand_placeholder() {
        let map = headers(&[
            (
                "sec-ch-ua",
                "\"Not.A/Brand\";v=\"8\", \"Google Chrome\";v=\"120\"",
            ),
            ("sec-ch-ua-platform", "\"Windows\""),
        ]);
        let info = parse_client_info(&map);
        assert_eq!(info.browser.as_deref(), Some("Google Chrome"));
    }
}
