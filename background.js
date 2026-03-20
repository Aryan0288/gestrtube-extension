// =============================================================================
//  GestrTube – Background Service Worker
//  Camera (offscreen doc) runs ONLY when gestures are enabled AND
//  at least one YouTube tab is open. Closes automatically otherwise.
// =============================================================================

const OFFSCREEN_PATH = 'offscreen.html';

// ── Offscreen helpers ─────────────────────────────────────────────────────────
async function createOffscreen() {
    try {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        if (contexts.length > 0) return; // already running
        await chrome.offscreen.createDocument({
            url:           OFFSCREEN_PATH,
            reasons:       ['USER_MEDIA'],
            justification: 'Camera access for hand gesture recognition'
        });
        console.log('[BG] Offscreen document created – camera ON');
    } catch (err) {
        if (!err.message.includes('Only a single offscreen document')) {
            console.error('[BG] createOffscreen failed:', err);
        }
    }
}

async function closeOffscreen() {
    try {
        const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
        if (contexts.length === 0) return; // already closed
        await chrome.offscreen.closeDocument();
        console.log('[BG] Offscreen document closed – camera OFF');
    } catch (err) {
        console.error('[BG] closeOffscreen failed:', err);
    }
}

// ── YouTube tab check ─────────────────────────────────────────────────────────
async function hasYouTubeTab() {
    const tabs = await chrome.tabs.query({ url: '*://*.youtube.com/*' });
    return tabs.length > 0;
}

// ── Core sync logic ───────────────────────────────────────────────────────────
// Called whenever tab state changes or gestures are toggled.
// Rule: camera runs ⟺ (gesturesEnabled === true) AND (YouTube tab is open)
async function syncCamera() {
    const { gesturesEnabled } = await chrome.storage.local.get(['gesturesEnabled']);

    if (!gesturesEnabled) {
        await closeOffscreen();
        return;
    }

    const youtubeOpen = await hasYouTubeTab();
    if (youtubeOpen) {
        await createOffscreen();
    } else {
        await closeOffscreen();
        console.log('[BG] No YouTube tab open – camera paused');
    }
}

// ── Tab event listeners ───────────────────────────────────────────────────────
// Re-evaluate camera state whenever tabs open, close, or navigate.
chrome.tabs.onCreated.addListener(() => syncCamera());
chrome.tabs.onRemoved.addListener(() => syncCamera());
chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    // Only react when the URL changes (navigation) or page finishes loading
    if (changeInfo.url || changeInfo.status === 'complete') {
        syncCamera();
    }
});

// ── Broadcast to all tabs ─────────────────────────────────────────────────────
function broadcast(message) {
    chrome.tabs.query({}, (tabs) => {
        tabs.forEach(tab => chrome.tabs.sendMessage(tab.id, message).catch(() => {}));
    });
}

// ── Message handler ───────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('[BG RECEIVED]:', message.action, message.message || '');

    if (message.action === 'START_GESTURES') {
        chrome.storage.local.set({ gesturesEnabled: true }, async () => {
            await syncCamera();
            sendResponse({ success: true });
        });
        return true; // keep channel open for async response
    }

    if (message.action === 'STOP_GESTURES') {
        chrome.storage.local.set({ gesturesEnabled: false }, async () => {
            await closeOffscreen();
            sendResponse({ success: true });
        });
        return true;
    }

    // Relay debug / gesture messages from offscreen → all content scripts
    broadcast(message);
});

// ── Heartbeat (keeps service worker alive & re-syncs every 20 s) ─────────────
setInterval(() => syncCamera(), 20000);
