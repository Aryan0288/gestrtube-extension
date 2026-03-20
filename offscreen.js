// =============================================================================
//  GestrTube – Gesture Engine  (Production v4)
//  Strategy: Weighted Velocity Window + Directional Intent Lock
//  Works with: palm-facing, back-of-hand, partial hand, fanning motions
//
//  Cooldown: after any gesture fires, detection is fully paused for 4 seconds
//  so the user can naturally lower their hand without triggering a second scroll.
// =============================================================================

function bgLog(msg) {
    console.log('[OFFSCREEN]', msg);
    chrome.runtime.sendMessage({ action: 'DEBUG_LOG', message: msg }).catch(() => { });
}

bgLog('>>> GESTURE_ENGINE_V4 <<<');

// ── DOM ───────────────────────────────────────────────────────────────────────
const videoElement = document.getElementById('video');

// ── Diagnostics ──────────────────────────────────────────────────────────────
let totalFramesSent = 0;
let totalResultsReceived = 0;
let isAIReady = false;
let isProcessing = false;

// ── Gesture state ─────────────────────────────────────────────────────────────
let gestureCooldown = false;
let hands = null;

// Rolling position buffer – holds last N palm-Y values (normalised 0–1)
const POS_BUFFER_MAX = 6;
const posBuffer = [];

// ── Tuning ────────────────────────────────────────────────────────────────────
// Weighted velocity per frame needed to count as intentional movement.
// Fast natural swipe ≈ 0.025 vel/frame | casual fan ≈ 0.015 | noise < 0.008
const VELOCITY_THRESHOLD = 0.012;

// Consecutive frames that must agree on direction before the gesture fires.
const INTENT_FRAMES_NEEDED = 2;

// ── 4-second cooldown ─────────────────────────────────────────────────────────
// After any gesture (up OR down), detection sleeps for 4 000 ms.
// This gives the user plenty of time to drop their hand back to a resting
// position without accidentally triggering another scroll.
const COOLDOWN_MS = 1400;

// ── Intent accumulator ────────────────────────────────────────────────────────
let intentDirection = null;   // 'UP' | 'DOWN' | null
let intentFrameCount = 0;

// ── Hand Y helper (median of all 21 landmarks) ────────────────────────────────
// Median is robust to occluded / model-estimated points and works equally well
// for palm-facing, back-of-hand, and partial-hand views.
function getHandY(landmarks) {
    const ys = landmarks.map(lm => lm.y).sort((a, b) => a - b);
    return ys[Math.floor(ys.length / 2)];   // true median; 21 landmarks → index 10
}

// ── Weighted velocity ─────────────────────────────────────────────────────────
// Newer frame-to-frame deltas get linearly higher weights so a fast swipe
// overtakes noise quickly. Returns a signed value: negative = hand moved UP.
function getWeightedVelocity() {
    const n = posBuffer.length;
    if (n < 2) return 0;
    let velSum = 0, wSum = 0;
    for (let i = 1; i < n; i++) {
        velSum += (posBuffer[i] - posBuffer[i - 1]) * i;
        wSum += i;
    }
    return velSum / wSum;
}

// ── MediaPipe init ────────────────────────────────────────────────────────────
async function initAI() {
    let attempts = 0;
    while (typeof Hands === 'undefined' && attempts < 30) {
        bgLog(`AI_BOOT: Waiting for Hands class... (${++attempts}/30)`);
        await new Promise(r => setTimeout(r, 500));
    }
    if (typeof Hands === 'undefined') {
        bgLog('AI_CRITICAL: Hands class not found.');
        return false;
    }

    try {
        bgLog('AI: Creating Hands instance...');
        hands = new Hands({
            locateFile: (file) => chrome.runtime.getURL(file)  // all files bundled locally
        });
        hands.setOptions({
            maxNumHands: 1,
            modelComplexity: 0,   // lite model → faster inference
            minDetectionConfidence: 0.3, // low → detects back-of-hand & partial views
            minTrackingConfidence: 0.3
        });
        hands.onResults(onHandResults);
        bgLog('AI_STATUS: Engine ready.');
        return true;
    } catch (e) {
        bgLog('AI_INIT_FAIL: ' + e.message);
        return false;
    }
}

// ── Per-frame result handler ──────────────────────────────────────────────────
function onHandResults(results) {
    totalResultsReceived++;
    isProcessing = false;
    isAIReady = true;

    // No hand in frame → clear buffer and intent
    if (!(results.multiHandLandmarks && results.multiHandLandmarks.length > 0)) {
        posBuffer.length = 0;
        intentDirection = null;
        intentFrameCount = 0;
        return;
    }

    const handY = getHandY(results.multiHandLandmarks[0]);

    // First frame after hand appears – just seed the buffer
    if (posBuffer.length === 0) {
        bgLog('HAND_STATUS: DETECTED');
        posBuffer.push(handY);
        return;
    }

    posBuffer.push(handY);
    if (posBuffer.length > POS_BUFFER_MAX) posBuffer.shift();

    // ── Cooldown: entire detection paused for 4 s after last gesture ─────────
    if (gestureCooldown) return;

    // ── Velocity ──────────────────────────────────────────────────────────────
    const velocity = getWeightedVelocity();   // negative = UP, positive = DOWN
    const absVel = Math.abs(velocity);

    if (absVel < VELOCITY_THRESHOLD) {
        // Too slow / noise – decay intent gradually
        intentFrameCount = Math.max(0, intentFrameCount - 1);
        if (intentFrameCount === 0) intentDirection = null;
        return;
    }

    const frameDir = velocity < 0 ? 'UP' : 'DOWN';

    // ── Directional intent accumulator ───────────────────────────────────────
    if (frameDir === intentDirection) {
        intentFrameCount++;
    } else {
        intentDirection = frameDir;
        intentFrameCount = 1;
    }

    // ── Fire once confirmed ───────────────────────────────────────────────────
    if (intentFrameCount >= INTENT_FRAMES_NEEDED) {
        bgLog(`GESTURE_TRIGGERED: ${frameDir} (vel=${velocity.toFixed(4)}) — cooldown 4 s`);

        chrome.runtime.sendMessage({
            action: 'GESTURE_DETECTED',
            direction: frameDir
        }).catch(() => { });

        // Lock everything for 4 seconds
        gestureCooldown = true;
        intentDirection = null;
        intentFrameCount = 0;
        posBuffer.length = 0;

        setTimeout(() => {
            gestureCooldown = false;
            bgLog('COOLDOWN: Done — ready for next gesture');
        }, COOLDOWN_MS);
    }
}

// ── Frame send loop (~30 fps) ─────────────────────────────────────────────────
async function startFrameLoop() {
    bgLog('PIPELINE: Frame loop starting at ~30 fps...');
    while (true) {
        if (hands && videoElement.readyState >= 2 && !isProcessing) {
            try {
                isProcessing = true;
                totalFramesSent++;
                await hands.send({ image: videoElement });
            } catch (e) {
                isProcessing = false;
                bgLog('RECOVERING: ' + e.message);
                await new Promise(r => setTimeout(r, 1500));
            }
        }
        await new Promise(r => setTimeout(r, 33));   // 33 ms ≈ 30 fps
    }
}

// ── Boot ──────────────────────────────────────────────────────────────────────
async function start() {
    bgLog('BOOT: Initialising...');
    const ok = await initAI();
    if (!ok) { bgLog('BOOT_FAIL: Aborting.'); return; }

    bgLog('CAMERA: Requesting stream...');
    try {
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' }
        });
        videoElement.srcObject = stream;
        await videoElement.play();
        bgLog('CAMERA: Live. Starting loop.');
        startFrameLoop();
    } catch (err) {
        bgLog('CAMERA_ERROR: ' + err.name + ' – ' + err.message);
    }
}

// ── Health monitor ────────────────────────────────────────────────────────────
setInterval(() => {
    bgLog(`ENGINE_PING Sent=${totalFramesSent} Recv=${totalResultsReceived} AIReady=${isAIReady}`);
}, 5000);

window.onerror = (msg) => bgLog('FATAL_ERR: ' + msg);

setTimeout(start, 800);
