/**
 * Shared constants, defaults, and pure formatting helpers for Patreon Video Quality Controller.
 * Loaded in MAIN world, ISOLATED world, background service worker, popup, and options page.
 */
(function (root) {
  'use strict';

  if (root.__PQC_SHARED__) return;

  const STORAGE_KEY = 'pqc_settings_v1';
  const LOCAL_CACHE_KEY = '__pqc_settings_cache_v1';
  const MESSAGE_CHANNEL = 'PATREON_QUALITY_CONTROLLER_V1';

  const MODES = Object.freeze({
    AUTO: 'auto', // Standard adaptive bitrate
    CAP: 'cap',   // Data-saver ceiling: never exceed preferredHeight, may drop lower
    LOCK: 'lock', // Hard-lock: strictly pin to preferredHeight (nearest available)
  });

  const SWITCH_STYLES = Object.freeze({
    SEAMLESS: 'seamless',     // hls.nextLevel: switches on next fragment boundary, smooth playback
    ZERO_WASTE: 'zero-waste', // hls.loadLevel: finishes buffered segments first, zero wasted bytes
    INSTANT: 'instant',       // hls.currentLevel: flushes forward buffer for immediate visual switch
  });

  const QUALITY_PRESETS = Object.freeze([2160, 1440, 1080, 720, 540, 480, 360, 270]);

  const DEFAULT_SETTINGS = Object.freeze({
    mode: MODES.CAP,
    preferredHeight: 480,        // Target resolution in pixels (e.g. 480 -> 480p); 0 = Auto
    switchStyle: SWITCH_STYLES.SEAMLESS,
    strictManifestFilter: false, // Network-level .m3u8 filtering (optional fallback)
    showPlayerOverlay: true,     // In-player quality button on Patreon videos
    autoHideOverlay: true,       // Fade player button when cursor leaves player
    rememberPreference: true,    // Persist changes globally across Patreon posts
    enabled: true,               // Master extension toggle
  });

  const MSG = Object.freeze({
    // Window bridge messages (MAIN <-> ISOLATED)
    REQUEST_SETTINGS: 'PQC_REQUEST_SETTINGS',
    SETTINGS_UPDATE: 'PQC_SETTINGS_UPDATE',
    TELEMETRY_UPDATE: 'PQC_TELEMETRY_UPDATE',
    COMMAND: 'PQC_COMMAND',

    // Extension runtime messages (ISOLATED / Popup / Options <-> Background)
    GET_TAB_STATE: 'PQC_GET_TAB_STATE',
    GET_ALL_STATES: 'PQC_GET_ALL_STATES',
    UPDATE_SETTINGS: 'PQC_UPDATE_SETTINGS',
    SEND_TAB_COMMAND: 'PQC_SEND_TAB_COMMAND',
    BROADCAST_COMMAND: 'PQC_BROADCAST_COMMAND',
    REPORT_STATE: 'PQC_REPORT_STATE',
  });

  const VALID_MODES = new Set(Object.values(MODES));
  const VALID_SWITCH_STYLES = new Set(Object.values(SWITCH_STYLES));

  function sanitizeSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const merged = Object.assign({}, DEFAULT_SETTINGS, input);
    if (!VALID_MODES.has(merged.mode)) {
      merged.mode = DEFAULT_SETTINGS.mode;
    }
    if (!VALID_SWITCH_STYLES.has(merged.switchStyle)) {
      merged.switchStyle = DEFAULT_SETTINGS.switchStyle;
    }
    const h = Number(merged.preferredHeight);
    merged.preferredHeight =
      Number.isFinite(h) && h >= 0 && h <= 8640 ? Math.round(h) : DEFAULT_SETTINGS.preferredHeight;
    merged.strictManifestFilter = Boolean(merged.strictManifestFilter);
    merged.showPlayerOverlay = Boolean(merged.showPlayerOverlay);
    merged.autoHideOverlay = Boolean(merged.autoHideOverlay);
    merged.rememberPreference = Boolean(merged.rememberPreference);
    merged.enabled = Boolean(merged.enabled);
    return merged;
  }

  function formatBitrate(bps) {
    if (!bps || !Number.isFinite(bps) || bps <= 0) return '';
    if (bps >= 1000000) {
      return (bps / 1000000).toFixed(1) + ' Mbps';
    }
    return Math.round(bps / 1000) + ' Kbps';
  }

  function formatBytes(bytes) {
    if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '0 MB';
    const kb = bytes / 1024;
    if (kb < 1024) return Math.round(kb) + ' KB';
    const mb = kb / 1024;
    if (mb < 1024) return (mb >= 100 ? Math.round(mb) : mb.toFixed(1)) + ' MB';
    return (mb / 1024).toFixed(2) + ' GB';
  }

  function formatQualityLabel(height) {
    if (!height || height <= 0) return 'Auto';
    return height + 'p';
  }

  function formatEngineLabel(type) {
    if (type === 'hls.js') return 'HLS.js';
    if (type === 'videoRenditions') return 'Mux Renditions';
    if (type === 'videojs') return 'Video.js';
    if (type === 'manifest') return 'Manifest Filter';
    if (type === 'detecting') return 'Detecting...';
    return 'Idle';
  }

  function formatModeLabel(mode) {
    if (mode === MODES.LOCK) return 'Hard Lock';
    if (mode === MODES.CAP) return 'Max Cap';
    return 'Auto';
  }

  const api = Object.freeze({
    STORAGE_KEY,
    LOCAL_CACHE_KEY,
    MESSAGE_CHANNEL,
    MODES,
    SWITCH_STYLES,
    QUALITY_PRESETS,
    DEFAULT_SETTINGS,
    MSG,
    sanitizeSettings,
    formatBitrate,
    formatBytes,
    formatQualityLabel,
    formatEngineLabel,
    formatModeLabel,
  });

  Object.defineProperty(root, '__PQC_SHARED__', {
    value: api,
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
