# Patreon Video Quality Controller

A lightweight **Manifest V3** Chrome extension that brings a **YouTube-style video quality selector**, a **toolbar toolbox with Hard-Lock & Data-Saver Cap controls**, and **smooth mid-playback quality switching** to Patreon's native video player — genuinely reducing video bandwidth consumption.

> **Status:** Initial v1.0.0 release — ready for live testing on Patreon native (Mux/HLS) videos.

---

## Why This Exists

Patreon's mobile app lets you choose video quality, while the desktop web player hides quality selection and relies purely on automatic adaptive bitrate (ABR). Under the hood, Patreon Video streams adaptive **HLS (`.m3u8`)** via **Mux**, meaning separate lower-bitrate renditions already exist on the server. This extension unlocks direct control over those renditions so Chrome downloads smaller video segments instead of streaming 1080p unnecessarily.

---

## Features

- **YouTube-Style In-Player Quality Menu**
  - Shadow-DOM isolated dark frosted-glass quality pill and menu on every native Patreon video.
  - Fullscreen-ready (automatically re-parents when entering/exiting fullscreen) and toggleable with `Shift+Q`.
  - Shows exact stream resolutions, bitrates, quality tags (`FHD`, `HD`, `SD`, `SAVER`), switching spinner, inline **Auto / Max Cap / Hard Lock** toggles, and an expandable live **Stats** drawer.
- **Smooth Mid-Playback Quality Switching (No Page Reload)**
  - **Seamless** *(default)*: Uses `hls.nextLevel` to switch cleanly at the next ~2–4s segment boundary with zero stutter or black frame.
  - **Zero-Waste**: Uses `hls.loadLevel` to finish already-buffered segments first so zero downloaded bytes are wasted.
  - **Instant**: Uses `hls.currentLevel` to flush the forward buffer and jump immediately.
- **Toolbar Toolbox & Enforcement Modes**
  - **Auto**: Standard adaptive streaming.
  - **Max Cap (Data Saver)**: Sets `hls.autoLevelCapping` so the stream never exceeds your chosen resolution (e.g., 480p), while still adapting down on slow connections.
  - **Hard Lock**: Strictly pins playback to your chosen resolution with a watchdog that re-applies the lock if player resizes/resets try to revert to Auto.
  - **Strict Manifest Filter** *(optional)*: Network-layer `.m3u8` filtering fallback while keeping `#EXT-X-MEDIA` audio and subtitle tracks intact.
- **Startup Zero-Burst Optimization**
  - Reorders `#EXT-X-STREAM-INF` in the Mux master `.m3u8` so Segment #0 starts at your target quality **without** stripping higher renditions — preserving instant mid-playback upgrades to 720p/1080p.
- **Live Data Monitor & Dynamic Toolbar Badge**
  - Displays actual decoded resolution (`videoWidth × videoHeight`), active engine (`HLS.js Smooth`, `Mux Renditions`, `Video.js`, `Manifest Guard`), video bytes transferred, estimated MB saved, and % bandwidth reduction.

---

## Installation (Load Unpacked)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/SachinthaX/patreon-video-quality-controller.git
   ```
2. Open `chrome://extensions` in Chrome, Brave, or Edge.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the cloned project folder.
5. Open any Patreon post with a native video:
   - Use the **quality gear button** in the bottom-right of the video player (or press `Shift+Q`).
   - Click the **extension toolbar icon** for the full toolbox, Hard-Lock controls, switch speed, and live data monitor.

---

## Verifying Real Data Reduction

1. Open a native Patreon video and open Chrome DevTools (`F12`) → **Network** tab.
2. Filter requests by `m4s`, `ts`, or `mux`.
3. Watch for 30 seconds at **1080p** and note the transferred size.
4. Switch smoothly to **360p** or **480p** (**Max Cap** or **Hard Lock**) and watch incoming segment payload sizes drop proportionally to bitrate (typically 65%–85% smaller than 1080p).

*(Note: Creators who embed YouTube or Vimeo iframes use those platforms' built-in quality menus; this extension targets Patreon's native Mux/HLS video player.)*

---

## Project Structure

```text
├── manifest.json                   # Chrome Manifest V3 config (MAIN + ISOLATED worlds)
├── icons/                          # Extension icons (16, 32, 48, 128 px)
├── src/
│   ├── shared/constants.js         # Shared defaults, modes, switch styles & formatters
│   ├── background/service-worker.js# Per-tab telemetry cache & live toolbar badge
│   ├── page/
│   │   ├── bridge.js               # ISOLATED world chrome.storage <-> MAIN world bridge
│   │   ├── manifest-parser.js      # HLS .m3u8 parser, variant reorderer & strict filter
│   │   ├── hls-engine.js           # Multi-engine discovery, smooth switcher & telemetry
│   │   └── player-ui.js            # YouTube-style Shadow DOM player menu & fullscreen host
│   └── popup/
│       ├── popup.html              # Toolbar toolbox UI
│       ├── popup.css               # Dark Patreon/YouTube styling
│       └── popup.js                # Toolbox controls & live state sync
└── tests/
    ├── verify_extension.py         # Manifest, icon, delimiter & DOM-binding verifier
    └── test_harness.html           # Offline mock <mux-player> + hls.js test page
```

---

## Verification & Local Testing

Run the static/asset verification script:
```bash
python tests/verify_extension.py
```

Or open `tests/test_harness.html` directly in Chrome to test the Shadow-DOM `<mux-player>` discovery, YouTube-style menu, smooth switching, and Hard-Lock watchdog offline.
