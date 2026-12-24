// RepoHarbor LAN Pairing Page
//
// Flow: enter invite code → POST /lan/pairing/redeem → save poll_token in
// memory → poll POST /lan/pairing/status (X-Lan-Poll-Token header) → on
// "approved", navigate to the main application.
//
// The poll_token is kept in memory only: it is never put into a URL,
// localStorage or sessionStorage.

(function () {
    'use strict';

    var form = document.getElementById('pairing-form');
    var inviteInput = document.getElementById('invite-code');
    var deviceNameInput = document.getElementById('device-name');
    var submitBtn = document.getElementById('submit-btn');
    var statusDiv = document.getElementById('status');
    var pollToken = null;
    var pollTimer = null;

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
            return response.json();
        });
    }

    function pollStatus(token) {
        var body = JSON.stringify({ poll_token: token });

        return fetch(getOrigin() + '/lan/pairing/status', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-Lan-Poll-Token': token,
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
            return response.json();
        });
    }

    function startPolling(token) {
        pollToken = token;
        var pollInterval = 3000; // 3 seconds

        function poll() {
            pollStatus(token).then(function (data) {
                if (data.state === 'approved') {
                    showStatus('Paired! Redirecting...', 'success');
                    stopPolling();
                    // Navigate to the main application. The cookies are
                    // already set; the SPA loads from the same origin.
                    setTimeout(function () {
                        window.location.href = getOrigin() + '/';
                    }, 500);
                } else if (data.state === 'rejected') {
                    showStatus('Pairing rejected by the owner. Please try again.', 'error');
                    stopPolling();
                    setDisabled(false);
                } else {
                    // Still pending; continue polling.
                    showStatus('Waiting for owner approval...', 'pending');
                }
            }).catch(function (error) {
                showStatus('Pairing failed: ' + error.message, 'error');
                stopPolling();
                setDisabled(false);
            });
        }

        poll();
        pollTimer = setInterval(poll, pollInterval);
    }

    function stopPolling() {
        if (pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
        }
        pollToken = null;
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

        setDisabled(true);
        showStatus('Redeeming invite code...', 'pending');

        redeem(inviteCode, deviceName).then(function (data) {
            if (data.poll_token) {
                showStatus('Waiting for owner approval...', 'pending');
                startPolling(data.poll_token);
            } else {
                throw new Error('No poll token received');
            }
        }).catch(function (error) {
            showStatus('Pairing failed: ' + error.message, 'error');
            setDisabled(false);
        });
    });
})();
