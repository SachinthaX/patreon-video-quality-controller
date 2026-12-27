# Patreon Video Quality Controller

A minimal Manifest V3 browser extension that adds a Patreon-native video quality selector with seamless mid-playback switching to Patreon's desktop web video player.

Supports Chrome, Edge, Brave, and Opera (Chromium 111+). Runs 100% locally with zero tracking and no build step.

---

## Features

- **In-Player Quality Menu:** Injects a clean, Patreon-styled quality selector (`1080p`, `720p`, `480p`, `270p`, `Auto`) directly onto native Patreon video players, synchronized with Patreon's native control-bar fade and supported in fullscreen mode.
- **Seamless Mid-Playback Switching:**
  - **Smooth (Default):** Switches cleanly on the next 2-4 second video segment boundary (`hls.nextLevel`) without playback stutter or reloading.
  - **Instant:** Flushes buffered segments ahead and loads the selected resolution immediately (`hls.currentLevel`).
- **Adaptive Fallback or Strict Lock:** By default, choosing a resolution caps playback at that quality while still stepping down smoothly on slower connections. Turn off **Allow lower quality on slow connections** in Settings to strictly lock your chosen resolution.
- **Minimal Popup & Settings Page:** Compact toolbar popup for quick switching and a clean Settings tab (`src/options/options.html`) for default quality, switching style, and player controls. Automatically follows light and dark system themes.
- **External Embed Detection:** Detects embedded YouTube and Vimeo iframes on Patreon posts and indicates when a video uses an external player's native menu.

---

## Installation

### From ZIP Archive

1. Download the latest archive from [Releases](https://github.com/SachinthaX/patreon-video-quality-controller/releases) or [main.zip](https://github.com/SachinthaX/patreon-video-quality-controller/archive/refs/heads/main.zip).
2. Extract the archive to a permanent local directory.
3. Navigate to `chrome://extensions` in your browser.
4. Enable **Developer mode** in the top-right corner.
5. Click **Load unpacked** and select the folder containing `manifest.json`.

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
| **`Shift + Q`** | Toggle the in-player quality menu on the active video. |
| **`Esc`** | Close the open quality menu. |
| **Toolbar popup** | Pick a resolution or `Auto`, toggle the extension on/off, or open **Settings**. |

---

## How It Works

Patreon native videos stream via **Mux HLS (`.m3u8`)** with separate server-side video renditions (such as `270p`, `480p`, `720p`, and `1080p`). The extension controls Patreon's underlying **HLS.js** playback instance directly and reorders startup master-playlist variants so playback starts cleanly at your chosen resolution and switches mid-video without reloading.

---

## Development

### Verification & Packaging

Run static, security, manifest, and hygiene checks:

```bash
python tests/verify_extension.py
```

Build a clean runtime-only `.zip` archive in `dist/`:

```bash
python scripts/package_release.py
```

For offline UI and HLS switching checks, open `tests/test_harness.html` directly in Chrome.

### Project Structure

```text
├── manifest.json                     # Chrome Manifest V3 configuration
├── icons/                            # Extension icons (16, 32, 48, 128 px)
├── src/
│   ├── shared/constants.js           # Defaults, mode enums, and display quality resolver
│   ├── background/service-worker.js  # Per-tab session state for the popup
│   ├── page/
│   │   ├── bridge.js                 # ISOLATED <-> MAIN world storage bridge
│   │   ├── manifest-parser.js        # HLS .m3u8 parser and startup reorderer
│   │   ├── hls-engine.js             # HLS.js capture and seamless quality switcher
│   │   └── player-ui.js              # Shadow DOM in-player quality selector
│   ├── popup/                        # Compact toolbar popup
│   └── options/                      # Settings page
├── scripts/package_release.py        # Release archive builder
├── tests/
│   ├── verify_extension.py           # Automated verification suite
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
