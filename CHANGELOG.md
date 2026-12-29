# Changelog

All notable changes to **Patreon Video Quality Controller** are documented here.

## [1.5.1] - 2026-12-29

### Fixed

- Eliminated in-player menu layout shift on open/close by rendering menu content before toggling `.is-open`, preserving native control-bar clearance during bar hides, using atomic `replaceChildren()` updates, and switching `.pqc-menu` to pure opacity fade (removing `translateY` GPU-layer snaps).
- Fixed status icon jumping and distortion during quality transitions by pinning a fixed `14x14` (compact `13x13`) right-anchored `.pqc-icon-slot`, replacing the thin 8-tooth rotating gear and CSS-border spinner with a crisp filled 6-tooth gear SVG and `14x14` vector spinner SVG swapped via `visibility`.
- Eliminated toolbar popup click jitter (`.q-btn:active` matte press state instead of `transform: scale`) and preserved keyboard focus/hover across background polls with `lastGridKey` caching.
- Added smooth opacity transitions across popup `.controls`, Settings `.panel` / `#row-autohide` disabled states, and `.save-status` notices, plus crisp hover/active states on `.select-input`, `.pill-btn`, `.pqc-trigger`, and `.pqc-item`.

## [1.5.0] - 2026-12-29

### Added

- Dynamic in-player pill positioning and container-aware menu max-height clamping so quality menus never clip on compact `/feed` cards, plus a compact pill layout on narrow/short players.
- First-run "Reload Patreon tab" prompt in the toolbar popup when the extension is installed or reloaded while a Patreon tab is already open.
- Firefox 128+ MV3 packaging target (`python scripts/package_release.py --target firefox` / `--target all`) with dual Service Worker + Event Page background compatibility.
- Modularized network `.m3u8` interception and private `hls.js` capture into `src/page/hls-capture.js`.
- Expanded zero-dependency Node.js unit test suite to 20 tests covering `bridge.js` security sanitization and parity, `hls-capture.js` URL filtering and self-unhooking capture, and `hls-engine.js` CAP/LOCK/Auto switching, per-tab isolation, and fallback recursion safety.
- Upgraded Settings page README screenshot to 3x Retina resolution (`docs/settings.png`).

### Changed

- Improved mid-playback switching feedback on the in-player pill (`480p -> 1080p` while switching) and `Auto - 720p` clarity in the menu header, with descriptive `aria-label` attributes.
- Eliminated popup first-paint `Syncing...` flash and clarified `Quality` vs. `Default quality` context labels.
- Disabled dependent controls in Settings when the master toggle or **Show In-Player Quality Menu** is turned off, and fixed **Reset to Defaults** status notice timing.
- Filtered `MutationObserver` callbacks to ignore unrelated leaf/text/overlay mutations, adopted `IntersectionObserver` + `ResizeObserver` for layout-free visibility and sizing, coalesced engine updates via `queueMicrotask`, and switched popup fallback polling to adaptive intervals.

### Fixed

- Excluded binary media segments (`.m4s`, `.ts`, `.mp4`, `.aac`, `.vtt`, images) from `fetch`/`XHR` `.m3u8` sniffing to prevent unnecessary buffering and decoding overhead.
- Sanitized untrusted `MAIN`-world `STATE_UPDATE` payloads in `bridge.js`, hardened Patreon hostname checks in `popup.js` with `URL` parsing, and expanded static security checks in `tests/verify_extension.py`.
- Fixed MV3 service worker wakeup race on `REPORT_STATE`, cleared stale tab state on same-URL reloads, prevented empty subframes from hijacking `GET_TAB_STATE`, and removed unused `tabTitle`/`tabUrl` session storage fields.
- Fixed `ArrowUp`/`ArrowDown` keyboard navigation inside the open quality menu being swallowed by Patreon's capture-phase player wrapper listener, fixed `Esc` closing Patreon's "Show more" modal behind an open menu, weighted `Shift + Q` toward the most centered visible `/feed` video with `preventScroll`, guarded `Shift + Q` against `Ctrl`/`Cmd`/`Alt` shortcuts, and blocked `dblclick` on the quality pill/menu from toggling fullscreen.
- Prevented mutual recursion between `tryDiscoverEngine()` and `applyQualityPolicy()` on fallback HLS mocks, silenced `file://` `postMessage` warnings in the offline harness, restored `hls.nextLevel = -1` on `Smooth` + `CAP` switch timeout, and added missing paused-frame preview refresh on unsorted-level instant switches.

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
