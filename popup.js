const toggle = document.getElementById('gestureToggle');
const statusMessage = document.getElementById('statusMessage');

// ── Helpers ───────────────────────────────────────────────────────────────────
function setStatus(text, color) {
    statusMessage.innerText = text;
    statusMessage.style.color = color;
}

// Checks open tabs and shows the right status message when gestures are ON.
function refreshYouTubeStatus() {
    chrome.tabs.query({ url: '*://*.youtube.com/*' }, (tabs) => {
        if (tabs.length > 0) {
            setStatus('Active — detecting gestures', '#4CAF50');
        } else {
            setStatus('Open YouTube to use', '#FF9800');
        }
    });
}

// ── Toggle ────────────────────────────────────────────────────────────────────
toggle.addEventListener('change', async (e) => {
    const enabled = e.target.checked;

    if (enabled) {
        setStatus('Requesting camera…', '#aaa');

        try {
            // Ask for camera permission in popup context so browser shows the prompt
            const stream = await navigator.mediaDevices.getUserMedia({ video: true });
            stream.getTracks().forEach(t => t.stop()); // permission granted; stop preview

            setStatus('Starting engine…', '#aaa');

            chrome.runtime.sendMessage({ action: 'START_GESTURES' }, (response) => {
                if (response && response.success) {
                    refreshYouTubeStatus(); // shows Active or "Open YouTube"
                } else {
                    setStatus('Error starting engine', '#f44336');
                    toggle.checked = false;
                }
            });

        } catch (err) {
            console.error('[GestrTube Popup] Permission error:', err);
            setStatus('Camera permission denied', '#f44336');
            toggle.checked = false;

            if (err.name === 'NotAllowedError' || err.name === 'NotFoundError') {
                if (confirm('Camera access was blocked. Open the Setup page to fix this?')) {
                    chrome.tabs.create({ url: 'setup.html' });
                }
            }
        }

    } else {
        chrome.runtime.sendMessage({ action: 'STOP_GESTURES' });
        setStatus('Camera access required', '#aaa');
    }
});

// ── On popup open: restore state ──────────────────────────────────────────────
chrome.storage.local.get(['gesturesEnabled'], (result) => {
    if (result.gesturesEnabled) {
        toggle.checked = true;
        refreshYouTubeStatus(); // correct status depending on whether YT is open
    } else {
        setStatus('Camera access required', '#aaa');
    }
});
