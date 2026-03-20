// =============================================================================
//  GestrTube – Content Script  (Production v2)
//  Handles: gesture messages → YouTube Shorts navigation + visual feedback
// =============================================================================

console.log('%c [GestrTube] ✓ Content script loaded', 'background:#000;color:#00ff00;font-size:13px;padding:4px 8px;border-radius:3px;');

// ── Message listener ──────────────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((message) => {

    if (message.action === 'DEBUG_LOG') {
        const msg = message.message || '';
        if (msg.includes('ENGINE_PING')) { } // silenced – too noisy
        else if (msg.includes('HAND_STATUS')) console.log('%c [GestrTube] 👋 Hand detected', 'color:#4caf50;font-weight:bold;');
        else if (msg.includes('GESTURE_TRIGGERED')) console.log('%c [GestrTube] ' + msg, 'background:#1565c0;color:#fff;padding:3px 6px;border-radius:3px;');
        else if (msg.includes('ERROR') || msg.includes('FAIL') || msg.includes('CRITICAL')) console.error('[GestrTube]', msg);
        return;
    }

    if (message.action === 'GESTURE_DETECTED') {
        onGesture(message.direction);
    }
});

// ── Guard: prevent spamming navigations ──────────────────────────────────────
let navLocked = false;

function onGesture(direction) {
    if (navLocked) return;

    const isNext = direction === 'UP';   // swipe hand UP → next short (content scrolls down)

    console.log(
        `%c [GestrTube] ${isNext ? '▼ NEXT' : '▲ PREV'}`,
        `background:${isNext ? '#00897b' : '#e53935'};color:#fff;font-size:15px;font-weight:700;padding:6px 12px;border-radius:4px;`
    );

    showGestureOverlay(isNext);

    const navigated = navigateShorts(isNext);

    if (!navigated) {
        // Generic fallback for non-Shorts pages
        const key = isNext ? 'ArrowDown' : 'ArrowUp';
        window.scrollBy({ top: isNext ? window.innerHeight * 0.85 : -window.innerHeight * 0.85, behavior: 'smooth' });
        document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    }

    // Lock navigation briefly to prevent double-fire
    navLocked = true;
    setTimeout(() => { navLocked = false; }, 700);
}

// ── YouTube Shorts navigation ─────────────────────────────────────────────────
function navigateShorts(isNext) {
    const url = window.location.href;
    if (!url.includes('youtube.com/shorts')) return false;

    // ── Method 1: Click the ↑ / ↓ navigation arrow buttons ──────────────────
    // These are the most reliable because they are YouTube's own DOM actions.
    const upSelectors = [
        '#navigation-button-up button',
        'button[aria-label="Previous video"]',
        'button[aria-label="Previous"]',
        '.ytd-shorts button.ytd-shorts-navigation-endpoint:first-of-type',
    ];
    const downSelectors = [
        '#navigation-button-down button',
        'button[aria-label="Next video"]',
        'button[aria-label="Next"]',
        '.ytd-shorts button.ytd-shorts-navigation-endpoint:last-of-type',
    ];

    const selectors = isNext ? downSelectors : upSelectors;
    for (const sel of selectors) {
        const btn = document.querySelector(sel);
        if (btn) {
            btn.click();
            console.log('[GestrTube] ✓ Nav button:', sel);
            return true;
        }
    }

    // ── Method 2: Snap-scroll the shorts inner container ─────────────────────
    // YouTube Shorts uses CSS scroll-snap; scrolling by clientHeight advances exactly one short.
    const containerCandidates = [
        '#shorts-inner-container',
        'ytd-shorts #scroll-container',
        '#reel-container',
    ];

    for (const sel of containerCandidates) {
        const el = document.querySelector(sel);
        if (el && el.scrollHeight > el.clientHeight) {
            el.scrollBy({ top: isNext ? el.clientHeight : -el.clientHeight, behavior: 'smooth' });
            console.log('[GestrTube] ✓ Scrolled container:', sel);
            return true;
        }
    }

    // ── Method 3: Keyboard event on the shorts root element ──────────────────
    const shortsRoot = document.querySelector('ytd-shorts');
    if (shortsRoot) {
        const key = isNext ? 'ArrowDown' : 'ArrowUp';
        // Focus the element first so the key event lands on it
        shortsRoot.setAttribute('tabindex', '-1');
        shortsRoot.focus({ preventScroll: true });
        ['keydown', 'keyup'].forEach(type =>
            shortsRoot.dispatchEvent(new KeyboardEvent(type, { key, code: key, bubbles: true, cancelable: true }))
        );
        console.log('[GestrTube] ✓ Key dispatched to ytd-shorts:', key);
        return true;
    }

    return false;
}

// ── Visual feedback overlay ───────────────────────────────────────────────────
// Shows a brief arrow flash in the corner so users get instant visual confirmation.
let overlayEl = null;

function showGestureOverlay(isNext) {
    if (!overlayEl) {
        overlayEl = document.createElement('div');
        overlayEl.id = '__gestrtube_overlay__';
        Object.assign(overlayEl.style, {
            position: 'fixed',
            top: '50%',
            right: '28px',
            transform: 'translateY(-50%)',
            zIndex: '2147483647',
            width: '56px',
            height: '56px',
            borderRadius: '50%',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '26px',
            fontWeight: '700',
            pointerEvents: 'none',
            transition: 'opacity 0.25s ease',
            opacity: '0',
            userSelect: 'none',
            boxShadow: '0 4px 20px rgba(0,0,0,0.45)',
        });
        document.documentElement.appendChild(overlayEl);
    }

    overlayEl.textContent = isNext ? '▼' : '▲';
    overlayEl.style.background = isNext ? '#00897b' : '#e53935';
    overlayEl.style.color = '#fff';
    overlayEl.style.opacity = '1';

    clearTimeout(overlayEl._hideTimer);
    overlayEl._hideTimer = setTimeout(() => {
        overlayEl.style.opacity = '0';
    }, 550);
}
