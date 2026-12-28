# Changelog

All notable changes to **Patreon Video Quality Controller** are documented here.

## [1.4.0] - 2026-12-29

### Added

- Per-tab YouTube-style quality isolation: changing quality in one Patreon tab updates that tab and saves the default for new tabs / browser restarts without yanking videos playing in other open tabs.
- Picture-in-Picture (`PiP`) priority and live quality switching support while in PiP mode.
- Full keyboard navigation inside the in-player quality menu (`Shift + Q`, `Up`/`Down`, `Home`/`End`, `Enter`, `Esc` with focus restoration).
- 60fps tier label detection (`1080p60`, `720p60`) from `.m3u8` `FRAME-RATE` and `hls.levels`.
- Paused frame refresh in `Instant` switching mode so sharper frames display immediately while paused.
- Zero-dependency Node.js unit test suite (`tests/unit_tests.js`) integrated into GitHub Actions CI.
- Automated GitHub Release workflow publishing the built `dist/*.zip` on `v*` tags.
- Clean 2x Retina UI screenshots in `docs/` and badges in `README.md`.

### Fixed

- Fixed orphaned early video cards on `patreon.com/feed` by hooking `loadSource`, `startLoad`, `trigger`, and `emit` on `Hls.prototype`.
- Fixed stale/destroyed `hls.js` handles after React remounts by hooking `Hls.prototype.destroy` and automatically rebinding live instances on the same `<video>`.
- Fixed 30-60s buffer wait when switching resolutions in `Smooth` + adaptive cap mode (now switches cleanly on the next 2-4s segment).
- Fixed cold-start sync hydration so changing defaults before closing Chrome always applies on fresh launch even if `localStorage` had an older cached value.
- Fixed faster `Instant` buffer flush when switching from low resolution back to `Auto`.
- Prioritized Picture-in-Picture, playing, modal dialog (`[role="dialog"]` / `Show more` post popup), and viewport-visible players on `/feed` and SPA transitions.

## [1.3.0] - 2026-12-28

### Changed

- Simplified both the in-player menu and toolbar popup to a standard YouTube-style quality list (`1080p`..`270p`, `Auto`) and moved adaptive fallback vs strict lock to a single Settings toggle (**Allow lower quality on slow connections**).
- Removed bitrate/Mbps labels, byte-counting/data-savings telemetry, Live Session Monitor, and toolbar icon badge text for a lighter, cleaner experience.
- Added Prettier and markdownlint configurations.

### Fixed

- Fixed Chrome MV3 cross-world content script deduplication by making `src/page/bridge.js` standalone.
- Guarded extension context calls on reload/update to eliminate `Extension context invalidated` runtime errors.
- Added lockstep opacity fade sync with Patreon's native `.controls-container`.

## [1.2.0] - 2026-12-27

### Added

- Patreon-native monochrome Light and Dark theme (`prefers-color-scheme`).
- Embedded YouTube and Vimeo iframe detection.
- Public release kit (`LICENSE`, `PRIVACY.md`, `CONTRIBUTING.md`, `scripts/package_release.py`, GitHub Actions CI).

## [1.1.0] - 2026-12-26

### Added

- Dedicated full-tab Settings page (`src/options/options.html`).
- Strict MV3 CSP and XSS hardening (zero `innerHTML`, zero `eval`, strict same-origin `postMessage`).

## [1.0.0] - 2026-12-25

### Added

- Initial Manifest V3 release with Mux `.m3u8` startup variant reordering, private `hls.js` capture, Shadow DOM in-player quality menu, and toolbar popup.
