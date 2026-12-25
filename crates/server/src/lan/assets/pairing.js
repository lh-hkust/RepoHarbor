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

(function () {
    'use strict';

    var form = document.getElementById('pairing-form');
    var inviteInput = document.getElementById('invite-code');
    var deviceNameInput = document.getElementById('device-name');
    var submitBtn = document.getElementById('submit-btn');
    var statusDiv = document.getElementById('status');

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

    // A device name for the automatic redeem: the platform of the browser
    // the link was opened in, which is all the page knows without asking.
    function defaultDeviceName() {
        var data = navigator.userAgentData;
        var platform = (data && data.platform) || navigator.platform || 'Unknown';
        return (platform + ' browser').slice(0, 64);
    }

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

    // Share-link entry: an ?invite= parameter is filled in and redeemed at
    // once, without waiting for the user.
    var inviteParam = new URLSearchParams(window.location.search).get('invite');
    if (inviteParam) {
        var code = inviteParam.trim();
        inviteInput.value = code;
        var device = defaultDeviceName();
        deviceNameInput.value = device;
        pair(code, device);
    }
})();
