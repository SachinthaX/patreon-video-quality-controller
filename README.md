# Patreon Video Quality Controller

A lightweight **Manifest V3** Chrome extension that adds a minimal in-player video quality selector, a compact toolbar popup, and a full-tab Options & Info page with hard-lock, smooth mid-playback switching, and real data-saver controls for Patreon native videos.

---

## Why This Exists

Patreon's mobile app allows choosing video quality, while the desktop web player relies purely on automatic adaptive bitrate (ABR). Under the hood, Patreon Video streams adaptive **HLS (`.m3u8`)** via **Mux**, so separate lower-bitrate renditions already exist on the server. This extension controls Patreon's underlying HLS.js engine directly so Chrome downloads smaller video segments instead of streaming 1080p unnecessarily.

---

## Features

- **Minimal In-Player Quality Menu**
  - Clean, YouTube-style Shadow DOM quality button and menu on every Patreon native video (with fullscreen support and `Shift+Q` / `Esc` shortcuts).
  - Lists detected resolutions with bitrates, current playing state, and a compact `Auto | Cap | Lock` mode bar.
- **Compact Toolbar Popup**
  - Quick ON/OFF toggle, live stream status, mode switch (`Auto`, `Max Cap`, `Hard Lock`), resolution grid, session savings summary, and an **All Options & Info** button that opens the full settings page in a new tab.
- **Full-Tab Options & Info Page**
  - Dedicated Chrome extension options page (`src/options/options.html`) containing all playback defaults, smooth switching modes, interface toggles, live multi-tab Patreon telemetry monitor, data-saving verification steps, and privacy notes.
- **Smooth Mid-Playback Switching (No Reload)**
  - **Seamless** *(default)*: Switches on the next 2-4s segment boundary (`hls.nextLevel`) with zero playback stutter.
  - **Zero-Waste**: Lets already-buffered chunks finish playing before switching (`hls.loadLevel`) so zero bytes are discarded.
  - **Instant**: Flushes forward buffer and snaps immediately (`hls.currentLevel`).
- **Real Data Reduction & Hard-Lock Enforcement**
  - **Max Cap (Data Saver)**: Caps ABR via `hls.autoLevelCapping` so playback never exceeds your chosen resolution while still stepping down on slow connections.
  - **Hard Lock**: Strictly pins playback to your chosen resolution with a watchdog that re-applies the lock if the player tries to reset.
  - **Startup Variant Reordering**: Places your target rendition first in the master `.m3u8` so Segment #0 avoids a 1080p burst while keeping higher resolutions available for smooth mid-video upgrades.
  - **Strict Manifest Filter (Optional Fallback)**: Strips disallowed renditions at the network layer while preserving `#EXT-X-MEDIA` audio and subtitle tracks.
- **Security & Standards**
  - Manifest V3 with strict `extension_pages` CSP, `minimum_chrome_version: "111"`, and least-privilege permissions (`storage`, `activeTab`, `patreon.com` only).
  - Zero `innerHTML` usage across all scripts (strict DOM APIs and `textContent` only).
  - Strict same-origin `postMessage` target and origin verification between `MAIN` and `ISOLATED` worlds.

---

## Installation (Load Unpacked)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/SachinthaX/patreon-video-quality-controller.git
   ```
2. Open `chrome://extensions` in Chrome, Brave, or Edge.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the project folder.
5. Open any Patreon post with a native video:
   - Click the compact **quality button** above Patreon's right-side player controls (or press `Shift+Q`).
   - Click the **extension toolbar icon** for quick controls, or click **All Options & Info** to open the full settings tab.

---

## Verifying Real Data Reduction

1. Open a Patreon native video and press `F12` to open Chrome DevTools -> **Network** tab.
2. Filter requests by `mux` or `chunk`.
3. Watch for 30 seconds at **1080p** and note the transferred size.
4. Switch smoothly to **480p** or **270p** (**Max Cap** or **Hard Lock**) and compare transferred segment sizes (typically 65%-80% fewer bytes than 1080p).

*(Note: Creators who embed YouTube or Vimeo iframes use those platforms' own built-in quality controls; this extension targets Patreon's native Mux/HLS video player.)*

---

## Project Structure

```text
├── manifest.json                     # Chrome Manifest V3 config (MAIN + ISOLATED + options_ui)
├── icons/                            # Extension icons (16, 32, 48, 128 px)
├── src/
│   ├── shared/constants.js           # Shared defaults, modes, switch styles & formatters
│   ├── background/service-worker.js  # Per-tab session state, badge & options relay
│   ├── page/
│   │   ├── bridge.js                 # ISOLATED world chrome.storage <-> MAIN world bridge
│   │   ├── manifest-parser.js        # HLS .m3u8 parser, variant reorderer & strict filter
│   │   ├── hls-engine.js             # Multi-engine discovery, smooth switcher & telemetry
│   │   └── player-ui.js              # Minimal Shadow DOM in-player menu & fullscreen host
│   ├── popup/
│   │   ├── popup.html                # Compact toolbar popup
│   │   ├── popup.css                 # Minimal dark styling
│   │   └── popup.js                  # Quick controls & Options page launcher
│   └── options/
│       ├── options.html              # Full-tab Options & Info page
│       ├── options.css               # Clean Chrome-style settings layout
│       └── options.js                # Full settings & live Patreon monitor controller
└── tests/
    ├── verify_extension.py           # Manifest, icon, security, em-dash & DOM verifier
    └── test_harness.html             # Offline mock player & hls.js test page
```

---

## Verification & Local Testing

Run the automated static, security, and hygiene checks:
```bash
python tests/verify_extension.py
```

Or open `tests/test_harness.html` directly in Chrome to test the in-player quality menu, smooth switching, and Hard-Lock watchdog offline.
