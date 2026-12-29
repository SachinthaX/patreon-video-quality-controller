/**
 * ISOLATED-world content script bridge (self-contained so no file path is duplicated
 * across MAIN and ISOLATED content_scripts entries in manifest.json).
 * Syncs chrome.storage.sync <-> localStorage cache <-> MAIN world engine & background service worker.
 * Enforces strict same-origin postMessage validation.
 */
(function () {
  'use strict';

  if (globalThis.__PQC_BRIDGE_LOADED__) return;
  globalThis.__PQC_BRIDGE_LOADED__ = true;

  const STORAGE_KEY = 'pqc_settings_v1';
  const LOCAL_CACHE_KEY = '__pqc_settings_cache_v1';
  const MESSAGE_CHANNEL = 'PATREON_QUALITY_CONTROLLER_V1';
  const TARGET_ORIGIN = window.location.origin;

  const MSG = Object.freeze({
    REQUEST_SETTINGS: 'PQC_REQUEST_SETTINGS',
    SETTINGS_UPDATE: 'PQC_SETTINGS_UPDATE',
    STATE_UPDATE: 'PQC_STATE_UPDATE',
    UPDATE_SETTINGS: 'PQC_UPDATE_SETTINGS',
    SET_TAB_QUALITY: 'PQC_SET_TAB_QUALITY',
    PING_STATE: 'PQC_PING_STATE',
    GET_TAB_STATE: 'PQC_GET_TAB_STATE',
    REPORT_STATE: 'PQC_REPORT_STATE',
  });

  const DEFAULT_SETTINGS = Object.freeze({
    mode: 'cap',
    preferredHeight: 480,
    allowLowerQuality: true,
    switchStyle: 'smooth',
    showPlayerOverlay: true,
    autoHideOverlay: true,
    enabled: true,
  });

  const VALID_MODES = new Set(['auto', 'cap', 'lock']);
  const VALID_SWITCH_STYLES = new Set(['smooth', 'instant']);
  const VALID_EMBED_PROVIDERS = new Set(['YouTube', 'Vimeo']);
  const IS_TOP_FRAME = window === window.top;

  function sanitizeSettings(raw) {
    const input = raw && typeof raw === 'object' ? raw : {};
    const merged = Object.assign({}, DEFAULT_SETTINGS, input);
    if (!VALID_MODES.has(merged.mode)) merged.mode = DEFAULT_SETTINGS.mode;
    const allowLowerQuality =
      typeof input.allowLowerQuality === 'boolean'
        ? input.allowLowerQuality
        : input.mode === 'lock'
          ? false
          : input.mode === 'cap'
            ? true
            : DEFAULT_SETTINGS.allowLowerQuality;
    if (merged.switchStyle === 'seamless' || merged.switchStyle === 'zero-waste') {
      merged.switchStyle = 'smooth';
    }
    if (!VALID_SWITCH_STYLES.has(merged.switchStyle)) {
      merged.switchStyle = DEFAULT_SETTINGS.switchStyle;
    }
    const h = Number(merged.preferredHeight);
    merged.preferredHeight =
      Number.isFinite(h) && h >= 0 && h <= 8640 ? Math.round(h) : DEFAULT_SETTINGS.preferredHeight;
    if (merged.mode === 'auto' || merged.preferredHeight === 0) {
      merged.mode = 'auto';
      merged.preferredHeight = 0;
    } else {
      merged.mode = allowLowerQuality ? 'cap' : 'lock';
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

  function clampInt(val, min, max) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.max(min, Math.min(max, Math.round(n)));
  }

  function sanitizePlayerSnapshot(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const tiers = [];
    if (Array.isArray(raw.tiers)) {
      const limit = Math.min(raw.tiers.length, 16);
      for (let i = 0; i < limit; i++) {
        const t = raw.tiers[i];
        if (!t || typeof t !== 'object') continue;
        const height = clampInt(t.height, 0, 8640);
        if (height <= 0) continue;
        const fps = Number(t.frameRate);
        tiers.push({
          height,
          frameRate: Number.isFinite(fps) && fps >= 0 && fps <= 240 ? fps : 0,
        });
      }
    }
    const playingFps = Number(raw.playingFrameRate);
    return {
      id: typeof raw.id === 'string' ? raw.id.slice(0, 64) : '',
      playingHeight: clampInt(raw.playingHeight, 0, 8640),
      playingFrameRate:
        Number.isFinite(playingFps) && playingFps >= 0 && playingFps <= 240 ? playingFps : 0,
      videoWidth: clampInt(raw.videoWidth, 0, 15360),
      videoHeight: clampInt(raw.videoHeight, 0, 8640),
      isPlaying: Boolean(raw.isPlaying),
      isSwitching: Boolean(raw.isSwitching),
      pendingTargetHeight: clampInt(raw.pendingTargetHeight, 0, 8640),
      policyMode: VALID_MODES.has(raw.policyMode) ? raw.policyMode : DEFAULT_SETTINGS.mode,
      preferredHeight: clampInt(raw.preferredHeight, 0, 8640),
      resolvedTarget: clampInt(raw.resolvedTarget, 0, 8640),
      tiers,
    };
  }

  function sanitizeStatePayload(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const embedProvider = VALID_EMBED_PROVIDERS.has(raw.embedProvider) ? raw.embedProvider : null;
    return {
      playerCount: clampInt(raw.playerCount, 0, 100),
      activePlayer: sanitizePlayerSnapshot(raw.activePlayer),
      embedProvider,
    };
  }

  function settingsEqual(a, b) {
    if (!a || !b) return false;
    return (
      a.mode === b.mode &&
      a.preferredHeight === b.preferredHeight &&
      a.allowLowerQuality === b.allowLowerQuality &&
      a.switchStyle === b.switchStyle &&
      a.showPlayerOverlay === b.showPlayerOverlay &&
      a.autoHideOverlay === b.autoHideOverlay &&
      a.enabled === b.enabled
    );
  }

  let currentSettings = Object.assign({}, DEFAULT_SETTINGS);
  let hasLoadedInitialSync = false;
  let lastState = null;
  let pendingPingResolvers = [];

  function isContextValid() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch (_) {
      return false;
    }
  }

  function mirrorToLocalCache(settings) {
    try {
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(settings));
    } catch (_) {}
  }

  function postToMain(type, payload) {
    if (!TARGET_ORIGIN || TARGET_ORIGIN === 'null') return;
    window.postMessage(
      {
        channel: MESSAGE_CHANNEL,
        source: 'isolated',
        type,
        payload,
      },
      TARGET_ORIGIN
    );
  }

  async function loadAndSyncSettings() {
    if (!isContextValid()) return;
    try {
      const result = await chrome.storage.sync.get([STORAGE_KEY]);
      currentSettings = sanitizeSettings(result && result[STORAGE_KEY]);
    } catch (_) {
      currentSettings = sanitizeSettings(DEFAULT_SETTINGS);
    }
    hasLoadedInitialSync = true;
    mirrorToLocalCache(currentSettings);
    postToMain(MSG.SETTINGS_UPDATE, currentSettings);
  }

  window.addEventListener('message', (event) => {
    if (
      event.source !== window ||
      event.origin !== TARGET_ORIGIN ||
      !event.data ||
      event.data.channel !== MESSAGE_CHANNEL ||
      event.data.source !== 'main'
    ) {
      return;
    }

    const { type, payload } = event.data;

    if (type === MSG.REQUEST_SETTINGS) {
      if (hasLoadedInitialSync) {
        postToMain(MSG.SETTINGS_UPDATE, currentSettings);
      }
      return;
    }

    if (type === MSG.UPDATE_SETTINGS && payload && typeof payload === 'object') {
      const next = sanitizeSettings(Object.assign({}, currentSettings, payload));
      const changed = !settingsEqual(currentSettings, next);
      currentSettings = next;
      mirrorToLocalCache(next);
      if (changed && isContextValid()) {
        try {
          chrome.storage.sync.set({ [STORAGE_KEY]: next }).catch(() => {});
        } catch (_) {}
      }
      return;
    }

    if (type === MSG.STATE_UPDATE && payload && typeof payload === 'object') {
      const cleanState = sanitizeStatePayload(payload);
      if (!cleanState) return;
      lastState = cleanState;
      if (pendingPingResolvers.length > 0) {
        const resolvers = pendingPingResolvers.splice(0);
        for (const resolve of resolvers) {
          resolve(lastState);
        }
      }
      if (isContextValid()) {
        try {
          chrome.runtime
            .sendMessage({
              type: MSG.REPORT_STATE,
              payload: cleanState,
            })
            .catch(() => {});
        } catch (_) {}
      }
    }
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes[STORAGE_KEY]) return;
    currentSettings = sanitizeSettings(changes[STORAGE_KEY].newValue);
    mirrorToLocalCache(currentSettings);
    postToMain(MSG.SETTINGS_UPDATE, currentSettings);
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (
      !sender ||
      sender.id !== chrome.runtime.id ||
      !message ||
      typeof message.type !== 'string'
    ) {
      return false;
    }

    if (message.type === MSG.SET_TAB_QUALITY) {
      const next = sanitizeSettings(
        Object.assign({}, currentSettings, {
          mode: message.mode,
          preferredHeight: message.preferredHeight,
          enabled: true,
        })
      );
      const changed = !settingsEqual(currentSettings, next);
      currentSettings = next;
      mirrorToLocalCache(next);
      postToMain(MSG.SET_TAB_QUALITY, {
        mode: next.mode,
        preferredHeight: next.preferredHeight,
      });
      if (IS_TOP_FRAME && changed && isContextValid()) {
        try {
          chrome.storage.sync.set({ [STORAGE_KEY]: next }).catch(() => {});
        } catch (_) {}
      }
      if (IS_TOP_FRAME || (lastState && lastState.playerCount > 0)) {
        sendResponse({ ok: true, settings: next });
      }
      return false;
    }

    if (message.type === MSG.GET_TAB_STATE) {
      // Avoid letting empty subframes race and overwrite top-frame player state.
      if (!IS_TOP_FRAME && (!lastState || (!lastState.playerCount && !lastState.embedProvider))) {
        return false;
      }
      let replied = false;
      const reply = (state) => {
        if (replied) return;
        replied = true;
        sendResponse({ ok: true, state, settings: currentSettings });
      };
      const timer = setTimeout(() => reply(lastState), 120);
      pendingPingResolvers.push((freshState) => {
        clearTimeout(timer);
        reply(freshState);
      });
      postToMain(MSG.PING_STATE, null);
      return true;
    }

    return false;
  });

  loadAndSyncSettings();
})();
