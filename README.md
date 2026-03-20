# GestrTube — Hand Gesture Controller for YouTube Shorts

> Control YouTube Shorts with natural hand movements — no touch, no keyboard, just your hand in front of the camera.

---

## Table of Contents

1. [What This Project Does](#1-what-this-project-does)
2. [Project File Structure](#2-project-file-structure)
3. [How Hand Detection Works](#3-how-hand-detection-works)
4. [The Full Technical Pipeline](#4-the-full-technical-pipeline)
5. [Gesture Logic Deep Dive](#5-gesture-logic-deep-dive)
6. [How to Load It Locally (for testing)](#6-how-to-load-it-locally-for-testing)
7. [How to Publish on Chrome Web Store](#7-how-to-publish-on-chrome-web-store)
8. [How to Share Without the Store (Sideloading)](#8-how-to-share-without-the-store-sideloading)

---

## 1. What This Project Does

GestrTube is a **Chrome browser extension** that uses your laptop/phone camera to detect hand gestures and automatically scrolls YouTube Shorts — exactly like swiping up/down on a phone but with your hand in the air.

| Gesture | Action |
|---|---|
| Move hand **upward** | Next Short ▼ |
| Move hand **downward** | Previous Short ▲ |

**Key behaviours:**
- Works with palm-facing, back-of-hand, partial hand, or fanning motions
- Camera **only turns on** when a YouTube tab is open — turns off automatically when you close YouTube
- After each gesture, detection pauses for 1.4 seconds so the natural return stroke of your hand doesn't accidentally trigger another scroll
- Visual arrow overlay flashes on screen confirming the gesture was detected

---

## 2. Project File Structure

```
extension/
│
├── manifest.json                  ← Extension config (permissions, files, version)
├── background.js                  ← Service worker — manages camera on/off based on YouTube tabs
├── content.js                     ← Injected into every page — receives gesture → scrolls YouTube Shorts
├── popup.html / popup.js          ← The small UI that appears when you click the extension icon
│
├── offscreen.html                 ← Hidden page that runs the camera + AI (Chrome MV3 requirement)
├── offscreen.js                   ← The gesture engine — reads camera frames, runs MediaPipe, fires gestures
│
├── mediapipe_hands.js             ← Full MediaPipe Hands v0.4 library (bundled locally)
├── hands_solution_wasm_bin.js     ← MediaPipe WASM JavaScript loader
├── hands_solution_wasm_bin.wasm   ← Compiled WebAssembly — the actual AI model runtime
├── hands_solution_simd_wasm_bin.* ← SIMD-optimised version (faster on supported CPUs)
├── hands_solution_packed_assets*  ← Packed model data and loader
├── hands.binarypb                 ← The hand detection graph definition
├── hand_landmark_lite.tflite      ← Trained ML model weights (lite = fast)
│
├── setup.html / setup.js          ← Helper page for camera permission troubleshooting
└── node_modules/                  ← Source of the MediaPipe library (not loaded at runtime)
```

---

## 3. How Hand Detection Works

The extension uses **Google MediaPipe Hands** — a production-grade ML model originally built for Android/iOS that has been compiled to **WebAssembly (WASM)** so it can run entirely inside a browser with no server needed.

### What is MediaPipe Hands?

MediaPipe Hands is a machine learning pipeline that:
1. Takes a video frame (image) as input
2. Detects whether a hand is present
3. If yes, outputs **21 landmark points** — one for each joint and fingertip of the hand

```
Landmark map (21 points):

        8   12  16  20
        |   |   |   |
    7   11  15  19
    |   |   |   |
4   6   10  14  18
|   |   |   |   |
3   5   9   13  17
 \  |   |   |   |
  2 |   |   |   |
   \|   |   |   |
    1---+---+---+
        |
        0  ← WRIST
```

Each landmark has an `(x, y, z)` coordinate normalised between 0 and 1 relative to the video frame. So `y = 0.1` means the point is near the top of the frame, `y = 0.9` means near the bottom.

**We only care about Y (vertical position).** If the hand moves up, all Y values decrease. If it moves down, they increase.

### Why it works from any angle

MediaPipe was trained on millions of hand images from all orientations — palm-facing, back-of-hand, tilted, partially visible. The model always outputs the same 21 landmarks regardless of which side you show. Even when fingers are occluded (hidden), the model **estimates** their position from context.

---

## 4. The Full Technical Pipeline

Here is every step from "camera pixel" to "YouTube scrolls":

```
┌─────────────────────────────────────────────────────────────┐
│  USER ENABLES TOGGLE in popup.html                          │
│    → popup.js requests camera permission                    │
│    → sends START_GESTURES to background.js                  │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│  background.js (Service Worker)                             │
│    → checks: is a YouTube tab open?                         │
│    → YES → creates offscreen.html document                  │
│    → Watches tab events (open/close/navigate)               │
│    → If last YouTube tab closes → destroys offscreen doc    │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│  offscreen.html (hidden page — user never sees this)        │
│    → loads mediapipe_hands.js (the AI library)              │
│    → loads offscreen.js (the gesture engine)                │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│  offscreen.js — GESTURE ENGINE                              │
│                                                             │
│  1. Opens camera via getUserMedia()                         │
│  2. Every 33ms (30 fps) sends a video frame to MediaPipe    │
│  3. MediaPipe returns 21 landmark (x,y,z) positions         │
│  4. Computes MEDIAN Y of all 21 landmarks = "hand height"   │
│  5. Builds a 6-frame rolling position buffer                │
│  6. Computes WEIGHTED VELOCITY:                             │
│       vel = Σ(delta[i] × weight[i]) / Σ(weight[i])         │
│       (newer frames get higher weight)                      │
│  7. If velocity > threshold for 2 consecutive frames:       │
│       → fires GESTURE_DETECTED message                      │
│       → starts 1.4s cooldown (ignores all input)            │
└────────────────────────┬────────────────────────────────────┘
                         │  chrome.runtime.sendMessage
                         ▼
┌─────────────────────────────────────────────────────────────┐
│  background.js relays message to all open tabs              │
└────────────────────────┬────────────────────────────────────┘
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│  content.js (running inside youtube.com tab)                │
│                                                             │
│  Receives GESTURE_DETECTED { direction: 'UP' | 'DOWN' }     │
│                                                             │
│  Strategy A: Click YouTube's ↑/↓ navigation buttons         │
│  Strategy B: Scroll the #shorts-inner-container element     │
│  Strategy C: Dispatch keyboard events to ytd-shorts         │
│                                                             │
│  Also shows a coloured arrow overlay on screen (550ms)      │
└─────────────────────────────────────────────────────────────┘
```

---

## 5. Gesture Logic Deep Dive

### Why not just compare two frames?

The old naive approach was:
```
if (currentY - lastY > 0.06) → fire DOWN gesture
```
**Problem:** This requires a large single-frame jump. Slow or partial hand movements (like a casual fan) wouldn't register. Also susceptible to jitter.

### Weighted Velocity Window (current approach)

```javascript
// 6-frame position buffer: [y0, y1, y2, y3, y4, y5]
// Deltas:                  [d1, d2, d3, d4, d5]
// Weights:                 [ 1,  2,  3,  4,  5]  ← newer = heavier

velocity = (d1×1 + d2×2 + d3×3 + d4×4 + d5×5) / (1+2+3+4+5)
```

- **Fast swipe** → large recent deltas → high velocity → triggers quickly
- **Slow drift** → small deltas → low velocity → never triggers
- **Noise/wobble** → alternating +/– deltas → cancel each other out

### Why Median Y instead of specific landmarks?

```javascript
// ❌ Old: average of 5 fixed joints
//    If wrist is off-screen → wildly wrong value
const ys = [wrist.y, index_mcp.y, middle_mcp.y, ring_mcp.y, pinky_mcp.y];

// ✅ New: median of all 21 landmarks
//    Outliers (occluded/estimated joints) can't skew the median
const ys = allLandmarks.map(lm => lm.y).sort();
return ys[10]; // true median, index 10 of 21
```

Median is mathematically immune to outliers. Even if 5 landmarks are estimated badly, the median (middle value) will still correctly represent where the hand is.

### Directional Intent Lock

```
Frame 1: velocity = -0.018 (UP) → intentDirection='UP', count=1
Frame 2: velocity = -0.020 (UP) → count=2  ← FIRES gesture!
Frame 3: velocity = +0.015 (DOWN)→ intentDirection='DOWN', count=1  (reset)
```

Requires 2 consecutive agreeing frames before firing. This prevents a single noisy frame from triggering a gesture.

---

## 6. How to Load It Locally (for testing)

1. Open Chrome and go to: `chrome://extensions`
2. Enable **Developer mode** (toggle, top right)
3. Click **"Load unpacked"**
4. Select the `extension/` folder
5. The extension icon appears in your toolbar
6. Go to `youtube.com/shorts`, click the icon, toggle it ON, allow camera

To reload after code changes:
- Click the **↺ refresh** icon on the extension card at `chrome://extensions`

---

## 7. How to Publish on Chrome Web Store

This is the official way so **anyone can install it** with one click from the store.

### Step 1 — Prepare the ZIP

Do NOT include `node_modules/` in the ZIP. Pack only what's needed:

```bash
cd /path/to/extension
zip -r gestrtube.zip . \
  --exclude "*/node_modules/*" \
  --exclude "*/.git/*" \
  --exclude "*/README.md"
```

Or manually select all files **except** `node_modules/` and zip them.

### Step 2 — Create a Developer Account

1. Go to [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole)
2. Sign in with a Google account
3. Pay the **one-time $5 registration fee** (Google requires this to prevent spam)

### Step 3 — Create a New Item

1. Click **"New Item"** → upload your `gestrtube.zip`
2. Fill in the store listing:

| Field | Suggested value |
|---|---|
| **Name** | GestrTube – Gesture Control for YouTube Shorts |
| **Short description** | Scroll YouTube Shorts with hand gestures using your camera |
| **Category** | Productivity |
| **Language** | English |

3. Add **screenshots** (1280×800 or 640×400 px) — show the popup and a demo
4. Add a **promo tile** (440×280 px) — optional but looks professional

### Step 4 — Privacy & Permissions Justification

Because the extension uses the **camera**, Google will ask you to justify it. Write something like:

> "This extension uses the camera exclusively to detect hand gestures via the MediaPipe Hands ML model running locally in the browser. No video data is ever transmitted to any server. The camera activates only when the user enables the toggle AND a YouTube tab is open. It stops immediately when YouTube is closed."

### Step 5 — Submit for Review

- Click **"Submit for Review"**
- Google reviews take **1–3 business days** for new extensions
- You'll get an email when approved or if changes are needed

### Step 6 — Share the Link

Once approved, your extension gets a permanent URL like:
```
https://chrome.google.com/webstore/detail/gestrtube/[extension-id]
```
Share this link with anyone — they click "Add to Chrome" and it installs instantly.

---

## 8. How to Share Without the Store (Sideloading)

If you want to share with friends/testers **before** publishing to the store:

### Option A — Share the folder (easiest for developers)

1. ZIP the `extension/` folder (excluding `node_modules/`)
2. Share the ZIP
3. Recipient unzips → opens `chrome://extensions` → "Load unpacked" → selects the folder

**Limitation:** Chrome will show a "Developer mode" warning banner every time Chrome starts. This is normal for unpacked extensions.

### Option B — Pack as `.crx` file

1. Go to `chrome://extensions`
2. Click **"Pack extension"**
3. Select the `extension/` folder as the root
4. Chrome generates a `extension.crx` file and a `extension.pem` (private key — keep this safe!)
5. Share the `.crx` file

**Note:** Chrome 70+ blocks `.crx` installs from outside the Web Store on Windows/Mac. The recipient may need to drag-drop it onto `chrome://extensions` in developer mode.

### Option C — Enterprise / Organisation deployment

If deploying within a company or school, use **Chrome Enterprise policies** to force-install extensions from a local path. This is beyond the scope of this guide but Google has full documentation at [support.google.com/chrome/a](https://support.google.com/chrome/a).

---

## Summary

| Component | Technology | Purpose |
|---|---|---|
| `manifest.json` | Chrome Extension MV3 | Declares permissions and files |
| `background.js` | Service Worker | Orchestrates camera on/off |
| `offscreen.js` | MediaPipe + WebAssembly | Reads camera, detects gestures |
| `content.js` | DOM API | Scrolls YouTube Shorts |
| `popup.html/js` | HTML/CSS/JS | User toggle UI |
| `mediapipe_hands.js` + WASM | TensorFlow Lite (WASM) | Hand landmark detection AI |

The entire ML model runs **100% locally in the browser** — no data leaves your device, no API keys needed, works completely offline once installed.
