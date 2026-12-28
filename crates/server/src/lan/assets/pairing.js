// RepoHarbor LAN Pairing Page
//
// Share-link flow: the owner shares a URL of the form
// https://<host>:<port>/lan/pairing?invite=<code>. Opening the link lands
// here; the script reads the invite parameter and redeems it
// automatically. A successful redeem is approved by the server, which sets
// the `lan_session` and `lan_csrf` cookies in its response; the page then
// navigates to the main application.
//
// Without an invite parameter the manual form stays: a device can still
// type a code it received by hand. The redeem response carries no secret:
// the session tokens exist only in the cookies the server sets.
//
// The default device name is built from the browser name and the operating
// system the page can read from the User-Agent (and the Sec-CH-UA Client
// Hints, when the browser sends them). The name is stored in localStorage
// so the same browser reuses it the next time, and the user can edit it.

(function () {
    'use strict';

    var form = document.getElementById('pairing-form');
    var inviteInput = document.getElementById('invite-code');
    var deviceNameInput = document.getElementById('device-name');
    var submitBtn = document.getElementById('submit-btn');
    var statusDiv = document.getElementById('status');

    // The localStorage key that remembers the device name this browser
    // used last time, so the owner panel shows a consistent name across
    // pairings instead of a fresh `<Browser> · <OS>` each time.
    var DEVICE_NAME_STORAGE_KEY = 'repoharbor.lan.deviceName';

    function showStatus(message, type) {
        statusDiv.textContent = message;
        statusDiv.className = 'status visible ' + type;
    }

    function hideStatus() {
        statusDiv.className = 'status';
        statusDiv.textContent = '';
    }

    function setDisabled(disabled) {
        submitBtn.disabled = disabled;
        inviteInput.disabled = disabled;
        deviceNameInput.disabled = disabled;
    }

    function getOrigin() {
        return window.location.origin;
    }

    // --- Default device name --------------------------------------------

    // Parses the `Sec-CH-UA` header value (or the `navigator.userAgentData`
    // brands list serialized into the same form) and returns the best
    // browser brand and its major version. The brands are shuffled by
    // Chrome, so position cannot be relied on. A real, non-Chromium brand
    // (e.g. "Google Chrome", "Microsoft Edge") is preferred; "Chromium" is
    // returned only when no other real brand exists. The GREASE placeholder
    // ("Not.A/Brand", "Not_A Brand") is always skipped. The version is the
    // one paired with the selected brand, never the GREASE version.
    function parseSecChUaBrand(secChUa) {
        if (!secChUa) return null;
        var pairs = secChUa.split('",');
        var entries = [];
        for (var i = 0; i < pairs.length; i++) {
            var pair = pairs[i].trim().replace(/^"/, '');
            var end = pair.indexOf('"');
            if (end < 0) continue;
            var brand = pair.slice(0, end);
            if (!brand) continue;
            var version = null;
            var vStart = pair.indexOf('v="', end);
            if (vStart >= 0) {
                var vRest = pair.slice(vStart + 3);
                var vEnd = vRest.indexOf('"');
                if (vEnd >= 0) {
                    var full = vRest.slice(0, vEnd);
                    var major = full.split('.')[0];
                    if (major && /^\d+$/.test(major)) version = major;
                }
            }
            entries.push({ name: brand, version: version });
        }
        function isReal(e) {
            return e.name && e.name !== 'Not.A/Brand' && e.name !== 'Not_A Brand' && !/^Not/.test(e.name);
        }
        // First pass: a real, non-Chromium brand.
        for (var i = 0; i < entries.length; i++) {
            if (isReal(entries[i]) && entries[i].name !== 'Chromium') {
                return { name: entries[i].name, version: entries[i].version };
            }
        }
        // Second pass: Chromium is the only real brand left.
        for (var j = 0; j < entries.length; j++) {
            if (isReal(entries[j])) {
                return { name: entries[j].name, version: entries[j].version };
            }
        }
        return null;
    }

    // Reads the brands from `navigator.userAgentData.brands` and returns the
    // best brand + version, in the same form `parseSecChUaBrand` returns.
    // Returns null when `userAgentData` or `brands` is missing.
    function readUserAgentDataBrands(data) {
        if (!data || !data.brands || !data.brands.length) return null;
        // Serialize the brands list into the Sec-CH-UA string form so the
        // existing parser handles it. Each entry is {"brand":"...", "version":"..."}.
        var parts = [];
        for (var i = 0; i < data.brands.length; i++) {
            var b = data.brands[i];
            parts.push('"' + b.brand + '";v="' + (b.version || '') + '"');
        }
        return parseSecChUaBrand(parts.join(', '));
    }

    // Parses the browser name and major version from a `User-Agent` string.
    // The order of the checks matters: `Edg/` before `Chrome/` (Edge also
    // carries `Chrome/`), `OPR/` before `Chrome/` (Opera also carries
    // `Chrome/`), `Firefox/` before `Chrome/` (some Firefox builds carry
    // `Chrome/` for compatibility).
    function parseBrowserFromUserAgent(ua) {
        if (!ua) return null;
        var edge = ua.indexOf('Edg/');
        if (edge >= 0) return { name: 'Microsoft Edge', version: parseMajorVersion(ua.slice(edge + 4)) };
        var opr = ua.indexOf('OPR/');
        if (opr >= 0) return { name: 'Opera', version: parseMajorVersion(ua.slice(opr + 4)) };
        var ff = ua.indexOf('Firefox/');
        if (ff >= 0) return { name: 'Mozilla Firefox', version: parseMajorVersion(ua.slice(ff + 8)) };
        var chrome = ua.indexOf('Chrome/');
        if (chrome >= 0) return { name: 'Google Chrome', version: parseMajorVersion(ua.slice(chrome + 7)) };
        var ver = ua.indexOf('Version/');
        if (ver >= 0) return { name: 'Safari', version: parseMajorVersion(ua.slice(ver + 8)) };
        return null;
    }

    // Parses the major version (the digits before the first `.`) at the
    // start of `rest`.
    function parseMajorVersion(rest) {
        if (!rest) return null;
        var major = rest.split('.')[0];
        if (major && /^\d+$/.test(major)) return major;
        return null;
    }

    // Parses the OS display name from a `Sec-CH-UA-Platform` header value
    // or a `User-Agent` string.
    function parseOs(secChUaPlatform, ua) {
        if (secChUaPlatform) {
            var v = secChUaPlatform.trim().replace(/^"|"$/g, '');
            if (v) return v;
        }
        if (!ua) return null;
        if (ua.indexOf('iPad') >= 0 || ua.indexOf('iPadOS') >= 0) return 'iPadOS';
        if (ua.indexOf('iPhone') >= 0 || ua.indexOf('iOS') >= 0) return 'iOS';
        if (ua.indexOf('Android') >= 0) return 'Android';
        if (ua.indexOf('Windows') >= 0) return 'Windows';
        if (ua.indexOf('Mac OS X') >= 0 || ua.indexOf('Macintosh') >= 0) return 'macOS';
        if (ua.indexOf('CrOS') >= 0) return 'Chrome OS';
        if (ua.indexOf('Linux') >= 0 || ua.indexOf('X11') >= 0) return 'Linux';
        return null;
    }

    // Builds a default device name from the browser name and the OS, in the
    // form `<Browser> · <OS>`. Returns null when neither is known.
    function buildDefaultDeviceName(browser, os) {
        var b = browser ? browser.trim() : null;
        var o = os ? os.trim() : null;
        if (b && o) return b + ' · ' + o;
        if (b) return b;
        if (o) return o + ' device';
        return null;
    }

    // The default device name for this browser: the browser name and the
    // operating system the page can read. The server replaces the legacy
    // `<Platform> browser` form with this name when the client metadata is
    // available.
    function defaultDeviceName() {
        var data = navigator.userAgentData || {};
        var brand = readUserAgentDataBrands(data);
        var browser = brand || parseBrowserFromUserAgent(navigator.userAgent);
        var os = parseOs(data.platform, navigator.userAgent);
        var name = buildDefaultDeviceName(
            browser ? browser.name || browser : null,
            os
        );
        return (name || (os || 'Unknown') + ' browser').slice(0, 64);
    }

    // The device name to prefill the form with: the name this browser used
    // last time, when one is remembered, otherwise the default name.
    function prefillDeviceName() {
        try {
            var remembered = localStorage.getItem(DEVICE_NAME_STORAGE_KEY);
            if (remembered && remembered.trim()) return remembered.trim();
        } catch (e) {
            // localStorage may be unavailable; fall back to the default.
        }
        return defaultDeviceName();
    }

    // Remembers `name` for the next pairing of this browser.
    function rememberDeviceName(name) {
        try {
            localStorage.setItem(DEVICE_NAME_STORAGE_KEY, name);
        } catch (e) {
            // localStorage may be unavailable; the name is not remembered.
        }
    }

    // --- Redeem ----------------------------------------------------------

    function redeem(inviteCode, deviceName) {
        var body = JSON.stringify({
            invite: inviteCode,
            device_name: deviceName
        });

        return fetch(getOrigin() + '/lan/pairing/redeem', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Origin': getOrigin(),
                'Sec-Fetch-Site': 'same-origin'
            },
            credentials: 'same-origin',
            body: body
        }).then(function (response) {
            if (!response.ok) {
                return response.json().then(function (data) {
                    throw new Error(data.error || 'pairing_rejected');
                }, function () {
                    throw new Error('pairing_rejected');
                });
            }
            // The cookies of the response are the session; the body only
            // reports the state.
            return response.json();
        });
    }

    function pair(inviteCode, deviceName) {
        setDisabled(true);
        showStatus('Pairing...', 'pending');
        rememberDeviceName(deviceName);

        redeem(inviteCode, deviceName).then(function (data) {
            if (data.state === 'approved') {
                showStatus('Paired! Redirecting...', 'success');
                // The redeem response set the session cookies; the SPA
                // loads from the same origin.
                setTimeout(function () {
                    window.location.href = getOrigin() + '/';
                }, 500);
            } else {
                throw new Error(data.state || 'unexpected_state');
            }
        }).catch(function (error) {
            showStatus('Pairing failed: ' + error.message, 'error');
            // The form stays as the fallback: the user can fix the device
            // name, or paste a code from a new link.
            setDisabled(false);
        });
    }

    form.addEventListener('submit', function (e) {
        e.preventDefault();
        hideStatus();

        var inviteCode = inviteInput.value.trim();
        var deviceName = deviceNameInput.value.trim();

        if (!inviteCode) {
            showStatus('Please enter an invite code.', 'error');
            return;
        }
        if (!deviceName) {
            showStatus('Please enter a device name.', 'error');
            return;
        }

        pair(inviteCode, deviceName);
    });

    // Prefill the device name field with the remembered or default name.
    deviceNameInput.value = prefillDeviceName();

    // Share-link entry: an ?invite= parameter is filled in and redeemed at
    // once, without waiting for the user.
    var inviteParam = new URLSearchParams(window.location.search).get('invite');
    if (inviteParam) {
        var code = inviteParam.trim();
        inviteInput.value = code;
        var device = prefillDeviceName();
        deviceNameInput.value = device;
        pair(code, device);
    }

    // Expose the pure functions for testing. The pairing page is served as
    // a static file with no module loader, so the functions are attached to
    // `window` when one exists. The test harness loads this file in a Node
    // environment with a `window` shim.
    if (typeof window !== 'undefined') {
        window.__pairing = {
            parseSecChUaBrand: parseSecChUaBrand,
            readUserAgentDataBrands: readUserAgentDataBrands,
            parseBrowserFromUserAgent: parseBrowserFromUserAgent,
            parseMajorVersion: parseMajorVersion,
            parseOs: parseOs,
            buildDefaultDeviceName: buildDefaultDeviceName,
            defaultDeviceName: defaultDeviceName,
            prefillDeviceName: prefillDeviceName,
            DEVICE_NAME_STORAGE_KEY: DEVICE_NAME_STORAGE_KEY
        };
    }
})();
