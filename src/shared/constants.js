/**
 * Shared constants, defaults, and pure formatting helpers for Patreon Video Quality Controller.
 * Loaded in MAIN world, background service worker, popup, and options page
 * (bridge.js in ISOLATED world is intentionally self-contained to avoid Chrome MV3 script deduplication).
 */
(function (root) {
  'use strict';

  if (root.__PQC_SHARED__) return;

  const STORAGE_KEY = 'pqc_settings_v1';
  const LOCAL_CACHE_KEY = '__pqc_settings_cache_v1';
  const MESSAGE_CHANNEL = 'PATREON_QUALITY_CONTROLLER_V1';

  const MODES = Object.freeze({
    AUTO: 'auto', // Standard adaptive bitrate
    CAP: 'cap', // Data-saver ceiling: never exceed preferredHeight, may drop lower
    LOCK: 'lock', // Hard-lock: strictly pin to preferredHeight (nearest available)
  });

  const SWITCH_STYLES = Object.freeze({
    SMOOTH: 'smooth', // hls.nextLevel: switches on next segment boundary, zero stutter
    INSTANT: 'instant', // hls.currentLevel: flushes forward buffer for immediate switch
  });

  const QUALITY_PRESETS = Object.freeze([2160, 1440, 1080, 720, 540, 480, 360, 270]);

  const DEFAULT_SETTINGS = Object.freeze({
    mode: MODES.CAP,
    preferredHeight: 480, // Target resolution in pixels (e.g. 480 -> 480p); 0 = Auto
    allowLowerQuality: true, // When a resolution is selected: true = Max Cap, false = Strict Lock
    switchStyle: SWITCH_STYLES.SMOOTH,
    showPlayerOverlay: true, // In-player quality button on Patreon videos
    autoHideOverlay: true, // Fade player button when cursor leaves player
    enabled: true, // Master extension toggle
  });

  const MSG = Object.freeze({
    // Window bridge messages (MAIN <-> ISOLATED)
    REQUEST_SETTINGS: 'PQC_REQUEST_SETTINGS',
    SETTINGS_UPDATE: 'PQC_SETTINGS_UPDATE',
    STATE_UPDATE: 'PQC_STATE_UPDATE',
    UPDATE_SETTINGS: 'PQC_UPDATE_SETTINGS',
    SET_TAB_QUALITY: 'PQC_SET_TAB_QUALITY',
    PING_STATE: 'PQC_PING_STATE',

    // Extension runtime messages (ISOLATED / Popup <-> Background)
    GET_TAB_STATE: 'PQC_GET_TAB_STATE',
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

    // Infer allowLowerQuality cleanly for legacy stored settings without this key
    const allowLowerQuality =
      typeof input.allowLowerQuality === 'boolean'
        ? input.allowLowerQuality
        : input.mode === MODES.LOCK
          ? false
          : input.mode === MODES.CAP
            ? true
            : DEFAULT_SETTINGS.allowLowerQuality;

    // Migrate legacy v1.0/v1.1 'seamless' / 'zero-waste' values cleanly to 'smooth'
    if (merged.switchStyle === 'seamless' || merged.switchStyle === 'zero-waste') {
      merged.switchStyle = SWITCH_STYLES.SMOOTH;
    }
    if (!VALID_SWITCH_STYLES.has(merged.switchStyle)) {
      merged.switchStyle = DEFAULT_SETTINGS.switchStyle;
    }

    const h = Number(merged.preferredHeight);
    merged.preferredHeight =
      Number.isFinite(h) && h >= 0 && h <= 8640 ? Math.round(h) : DEFAULT_SETTINGS.preferredHeight;

    if (merged.mode === MODES.AUTO || merged.preferredHeight === 0) {
      merged.mode = MODES.AUTO;
      merged.preferredHeight = 0;
    } else {
      merged.mode = allowLowerQuality ? MODES.CAP : MODES.LOCK;
    }

    return {
      mode: merged.mode,
      preferredHeight: merged.preferredHeight,
      allowLowerQuality,
      switchStyle: merged.switchStyle,
      showPlayerOverlay: Boolean(merged.showPlayerOverlay),
      autoHideOverlay: Boolean(merged.autoHideOverlay),
      enabled: Boolean(merged.enabled),
    };
  }

  function formatQualityLabel(height, frameRate) {
    const h = Number(height) || 0;
    if (h <= 0) return 'Auto';
    const fps = Number(frameRate) || 0;
    return fps >= 50 ? h + 'p60' : h + 'p';
  }

  /**
   * Canonical display quality shared across the in-player pill and popup.
   * Always returns the single active quality so both surfaces display the exact same value.
   */
  function resolveDisplayQuality(playerSnapshot, settings) {
    if (playerSnapshot && playerSnapshot.playingHeight > 0) {
      return {
        height: playerSnapshot.playingHeight,
        label: formatQualityLabel(playerSnapshot.playingHeight, playerSnapshot.playingFrameRate),
        isSwitching: Boolean(
          playerSnapshot.isSwitching &&
          playerSnapshot.pendingTargetHeight > 0 &&
          playerSnapshot.pendingTargetHeight !== playerSnapshot.playingHeight
        ),
        pendingHeight: playerSnapshot.pendingTargetHeight || 0,
      };
    }

    const fallbackHeight =
      (playerSnapshot && playerSnapshot.resolvedTarget > 0 && playerSnapshot.resolvedTarget) ||
      (settings &&
      settings.enabled !== false &&
      settings.mode !== MODES.AUTO &&
      settings.preferredHeight > 0
        ? settings.preferredHeight
        : 0);

    return {
      height: fallbackHeight,
      label: formatQualityLabel(fallbackHeight, 0),
      isSwitching: false,
      pendingHeight: 0,
    };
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
    formatQualityLabel,
    resolveDisplayQuality,
  });

  Object.defineProperty(root, '__PQC_SHARED__', {
    value: api,
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
