# Patreon Video Quality Controller

A lightweight **Manifest V3** Chrome extension that adds a native-styled **video quality selector**, **hard-lock**, **smooth mid-playback switching**, and **real data-saver controls** to Patreon's desktop web video player.

Works on **Chrome**, **Brave**, **Edge**, and **Opera** - zero tracking, zero build step, 100% open source.

---

## Quick Install (For Friends - No Git Needed, 30 Seconds)

1. **Download the extension ZIP:**
   [Download Latest ZIP](https://github.com/SachinthaX/patreon-video-quality-controller/archive/refs/heads/main.zip) *(or grab a packaged `.zip` from the [Releases](https://github.com/SachinthaX/patreon-video-quality-controller/releases) page)*.
2. **Unzip** the downloaded folder somewhere permanent (for example, `Documents/patreon-video-quality-controller`).
3. Open Chrome and type **`chrome://extensions`** in the address bar.
4. Turn on **Developer mode** (toggle in the top-right corner).
5. Click **Load unpacked** and select the unzipped folder (the folder containing `manifest.json`).
6. Open any Patreon post with a native video and click the **quality pill** on the player (or press `Shift + Q`).

*(If you use Git: `git clone https://github.com/SachinthaX/patreon-video-quality-controller.git` and load that folder unpacked.)*

---

## Why This Exists

Patreon's mobile app lets you choose video resolution, but the desktop web player hides manual quality controls and relies purely on automatic adaptive bitrate (ABR). Under the hood, Patreon native videos stream via **Mux HLS (`.m3u8`)** with separate server-side renditions (such as 270p, 480p, 720p, and 1080p).

This extension controls Patreon's underlying **HLS.js** engine directly so Chrome genuinely downloads smaller video segments instead of streaming 1080p unnecessarily.

**Live test on Patreon (1080p vs 270p over fresh 8-second windows):**
- `1080p` (`1728x1080`): `18.79 MB` downloaded
- `270p` (`432x270`): `4.40 MB` downloaded (**76.6% fewer bytes transferred**, switched smoothly mid-playback with zero reload)

---

## Features

- **Patreon-Native UI (Light & Dark Mode):** Matches Patreon's monochrome pill-and-card aesthetic cleanly across the in-player menu, compact toolbar popup, and full-tab Settings page.
- **Minimal In-Player Menu (`Shift + Q`):** Switch resolutions directly inside Patreon's video player (including fullscreen) with bitrates and a compact `Auto | Cap | Lock` mode bar.
- **Three Quality Modes:**
  - **Max Cap (Data Saver):** Never exceeds your chosen resolution (e.g., `480p`), while still stepping down smoothly if bandwidth drops.
  - **Hard Lock:** Strictly pins playback to your chosen resolution and blocks automatic upscaling or blurry downgrades.
  - **Auto:** Standard adaptive streaming.
- **Smooth Mid-Playback Switching:**
  - **Smooth (Default):** Switches on the next 2-4s segment boundary (`hls.nextLevel`) with zero stutter or reload.
  - **Instant:** Flushes forward buffer and snaps immediately (`hls.currentLevel`).
- **Compact Toolbar Popup + Full-Tab Settings Page:** Keep daily controls minimal in the toolbar popup, and click **All Options & Info** to open the dedicated full-tab page with all settings, live multi-tab data monitor, and verification guide.
- **Smart Embed Detection:** Clearly detects embedded YouTube and Vimeo iframes on Patreon posts so you know when a post uses an external player's built-in selector.

---

## FAQ & Troubleshooting

- **Does this work on YouTube or Vimeo videos embedded inside Patreon?**
  Creators who embed YouTube or Vimeo iframes use those platforms' own built-in quality menus. This extension specifically targets Patreon's native Mux/HLS video player.
- **How do I verify it really saves data?**
  Open a Patreon native video -> press `F12` -> **Network** tab -> filter `mux` or `chunk` -> compare transferred MB at `1080p` vs `480p` or `270p`.
- **Is my Patreon account safe?**
  Yes. The extension runs 100% locally, makes zero external network requests, never reads credentials, and only accesses `patreon.com` and Chrome storage. See [PRIVACY.md](PRIVACY.md).
- **How do I update it later?**
  Download and unzip the latest version over your folder (or run `git pull`), then click **Reload** on the extension in `chrome://extensions`.

---

## Project Structure

```text
├── manifest.json                     # Chrome Manifest V3 config (MAIN + ISOLATED + options_ui)
├── icons/                            # Minimal monochrome extension icons (16, 32, 48, 128 px)
├── src/
│   ├── shared/constants.js           # Shared defaults, modes, switch styles & formatters
│   ├── background/service-worker.js  # Per-tab session state, badge & options relay
│   ├── page/
│   │   ├── bridge.js                 # ISOLATED world chrome.storage <-> MAIN world bridge
│   │   ├── manifest-parser.js        # HLS .m3u8 parser & startup variant reorderer
│   │   ├── hls-engine.js             # Private hls.js capture, smooth switcher & telemetry
│   │   └── player-ui.js              # Patreon-styled Shadow DOM in-player quality menu
│   ├── popup/                        # Compact toolbar popup
│   └── options/                      # Full-tab Settings, Live Monitor & Guide page
├── scripts/package_release.py        # Builds a clean dist/*.zip for GitHub Releases
├── tests/
│   ├── verify_extension.py           # Automated MV3, security, hygiene & leak checks
│   └── test_harness.html             # Offline mock player & hls.js test page
├── PRIVACY.md                        # Zero-collection privacy policy
├── CONTRIBUTING.md                   # Local dev & contribution guide
└── LICENSE                           # MIT License
```

## License

MIT License - see [LICENSE](LICENSE).
