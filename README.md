# Patreon Video Quality Controller

[![CI](https://github.com/SachinthaX/patreon-video-quality-controller/actions/workflows/ci.yml/badge.svg)](https://github.com/SachinthaX/patreon-video-quality-controller/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/SachinthaX/patreon-video-quality-controller?label=release)](https://github.com/SachinthaX/patreon-video-quality-controller/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-black)](LICENSE)

A minimal Manifest V3 browser extension that adds a Patreon-native video quality selector with seamless mid-playback switching to Patreon's desktop web video player.

Supports Chrome, Edge, Brave, Opera (Chromium 111+), and Firefox 128+ (via Firefox MV3 package). Runs 100% locally with zero tracking and no build step.

---

## Screenshots

![In-player quality selector menu](docs/player-menu.png)

| Popup (Dark) | Popup (Light) |
| :---: | :---: |
| ![Popup dark theme](docs/popup-dark.png) | ![Popup light theme](docs/popup-light.png) |

### Settings Page

![Settings page](docs/settings.png)

---

## Features

- **In-Player Quality Menu:** Injects a clean, Patreon-styled quality selector (`1080p`, `1080p60`, `720p`, `480p`, `270p`, `Auto`) directly onto native Patreon video players across `/feed`, post detail popups (`Show more`), individual post pages, fullscreen, and Picture-in-Picture mode, synchronized with Patreon's native control-bar fade.
- **Per-Tab Quality Control (YouTube-Style):** Changing quality in one Patreon tab switches that tab immediately and saves your preference for new tabs and future browser sessions without interrupting videos playing in other open Patreon tabs.
- **Full Keyboard Navigation:** Toggle with `Shift + Q`, move through resolutions with `Up` / `Down` arrows (`Home` / `End`), select with `Enter`, and close with `Esc`.
- **Seamless Mid-Playback Switching & Real Data Savings:**
  - **Smooth (Default):** Switches cleanly on the next 2-4 second video segment boundary (`hls.nextLevel`) without playback stutter or reloading, downloading genuinely smaller Mux video segments (typically 65%-76% less video data at `480p`/`270p` than `1080p`).
  - **Instant:** Flushes buffered segments ahead and loads the selected resolution immediately (`hls.currentLevel`), including refreshing paused frames and avoiding wasted background flushes on off-screen feed videos.
- **Adaptive Fallback or Strict Lock:** By default, choosing a resolution caps playback at that quality while still stepping down smoothly on slower connections. Turn off **Allow lower quality on slow connections** in Settings to strictly lock your chosen resolution.
- **Minimal Popup & Settings Page:** Compact toolbar popup for quick switching and a clean Settings tab (`src/options/options.html`) for default quality, switching style, and player controls. Automatically follows light and dark system themes.
- **External Embed Detection:** Detects embedded YouTube and Vimeo iframes on Patreon posts and indicates when a video uses an external player's native menu.

---

## Installation

### Chrome, Edge, Brave, Opera (Chromium 111+)

1. Download `patreon-video-quality-controller-v*.zip` from [Releases](https://github.com/SachinthaX/patreon-video-quality-controller/releases) or [main.zip](https://github.com/SachinthaX/patreon-video-quality-controller/archive/refs/heads/main.zip).
2. Extract the archive to a permanent local directory.
3. Navigate to `chrome://extensions` in your browser.
4. Enable **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the folder containing `manifest.json`.

### Firefox (128+)

1. Download `patreon-video-quality-controller-v*-firefox.zip` from [Releases](https://github.com/SachinthaX/patreon-video-quality-controller/releases) (or build it locally with `python scripts/package_release.py --target firefox`).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and select the downloaded `.zip` (or extract and select `manifest.json`).

### From Source (Git)

```bash
git clone https://github.com/SachinthaX/patreon-video-quality-controller.git
```

Load the cloned directory via `chrome://extensions` -> **Load unpacked**.

---

## Usage

| Control | Action |
| :--- | :--- |
| **In-player button** | Click the quality button above Patreon's right-side player controls to choose a resolution or `Auto`. |
| **`Shift + Q`** | Toggle the in-player quality menu on the active video and focus the current resolution. |
| **`Up` / `Down` + `Enter`** | Navigate and select a resolution inside the open quality menu. |
| **`Esc`** | Close the open quality menu and return focus to the quality button. |
| **Toolbar popup** | Pick a resolution or `Auto`, toggle the extension on/off, or open **Settings**. |

---

## How It Works

Patreon native videos stream via **Mux HLS (`.m3u8`)** with separate server-side video renditions (such as `270p`, `480p`, `720p`, and `1080p`). The extension controls Patreon's underlying **HLS.js** playback instance directly and reorders startup master-playlist variants so playback starts cleanly at your chosen resolution and switches mid-video without reloading.

---

## Development

### Verification & Packaging

Run static, security, manifest, and hygiene checks plus JavaScript unit tests:

```bash
python tests/verify_extension.py
node tests/unit_tests.js
```

Build a clean runtime-only `.zip` archive in `dist/` (Chromium by default, or pass `--target firefox` / `--target all`):

```bash
python scripts/package_release.py
python scripts/package_release.py --target firefox
```

Pushing a `v*` tag automatically runs all checks in GitHub Actions and publishes the built `.zip` to GitHub Releases. For offline UI and HLS switching checks, open `tests/test_harness.html` directly in Chrome.

### Project Structure

```text
├── manifest.json                     # Chrome Manifest V3 configuration
├── icons/                            # Extension icons (16, 32, 48, 128 px)
├── docs/                             # README screenshots (excluded from release zip)
├── src/
│   ├── shared/constants.js           # Defaults, mode enums, and display quality resolver
│   ├── background/service-worker.js  # Per-tab session state for the popup
│   ├── page/
│   │   ├── bridge.js                 # ISOLATED <-> MAIN world storage bridge
│   │   ├── manifest-parser.js        # HLS .m3u8 parser and startup reorderer
│   │   ├── hls-capture.js            # Network .m3u8 sniffer and private hls.js capture
│   │   ├── hls-engine.js             # Per-video quality policy and seamless switcher
│   │   └── player-ui.js              # Shadow DOM in-player quality selector
│   ├── popup/                        # Compact toolbar popup
│   └── options/                      # Settings page
├── scripts/package_release.py        # Release archive builder
├── tests/
│   ├── verify_extension.py           # Automated static, security, and hygiene suite
│   ├── unit_tests.js                 # Zero-dependency Node.js unit tests
│   └── test_harness.html             # Offline mock player test page
├── PRIVACY.md                        # Privacy policy
├── CONTRIBUTING.md                   # Contribution guidelines
└── LICENSE                           # MIT License
```

---

## Limitations & Privacy

- **Scope:** Targets Patreon native videos (Mux/HLS). Posts embedding YouTube or Vimeo iframes use those platforms' built-in quality menus.
- **Privacy:** All processing occurs locally in the browser with no external network requests or analytics. Permissions are limited to `storage`, `activeTab`, and `*://*.patreon.com/*`. See [PRIVACY.md](PRIVACY.md).

## Contributing & License

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines. Licensed under the [MIT License](LICENSE).

Developed by [SachinthaX](https://github.com/SachinthaX).
