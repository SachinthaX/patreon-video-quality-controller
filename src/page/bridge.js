/**
 * ISOLATED-world content script bridge.
 * Syncs chrome.storage.sync <-> localStorage cache <-> MAIN world engine & background service worker.
 */
(function () {
  'use strict';

  const shared = globalThis.__PQC_SHARED__;
  if (!shared || globalThis.__PQC_BRIDGE_LOADED__) return;
  globalThis.__PQC_BRIDGE_LOADED__ = true;

  const { STORAGE_KEY, LOCAL_CACHE_KEY, MESSAGE_CHANNEL, MSG, DEFAULT_SETTINGS, sanitizeSettings } = shared;

  let currentSettings = Object.assign({}, DEFAULT_SETTINGS);
  let lastState = null;

  function mirrorToLocalCache(settings) {
    try {
      window.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(settings));
    } catch (_) {
      // Ignore private/restricted storage contexts
    }
  }

  function postToMain(type, payload) {
    window.postMessage(
      {
        channel: MESSAGE_CHANNEL,
        source: 'isolated',
        type,
        payload,
      },
      '*'
    );
  }

  async function loadAndSyncSettings() {
    try {
      const result = await chrome.storage.sync.get([STORAGE_KEY]);
      currentSettings = sanitizeSettings(result && result[STORAGE_KEY]);
    } catch (_) {
      currentSettings = sanitizeSettings(DEFAULT_SETTINGS);
    }
    mirrorToLocalCache(currentSettings);
    postToMain(MSG.SETTINGS_UPDATE, currentSettings);
  }

  // Listen for messages from MAIN world
  window.addEventListener('message', (event) => {
    if (event.source !== window || !event.data || event.data.channel !== MESSAGE_CHANNEL) return;
    if (event.data.source !== 'main') return;

    const { type, payload } = event.data;

    if (type === MSG.REQUEST_SETTINGS) {
      postToMain(MSG.SETTINGS_UPDATE, currentSettings);
      return;
    }

    if (type === MSG.UPDATE_SETTINGS && payload) {
      const next = sanitizeSettings(Object.assign({}, currentSettings, payload));
      currentSettings = next;
      mirrorToLocalCache(next);
      // Persist to chrome.storage.sync if user enabled rememberPreference or changed a preference flag
      if (
        next.rememberPreference ||
        payload.rememberPreference !== undefined ||
        payload.enabled !== undefined ||
        payload.showPlayerOverlay !== undefined ||
        payload.autoHideOverlay !== undefined ||
        payload.strictManifestFilter !== undefined ||
        payload.switchStyle !== undefined
      ) {
        chrome.storage.sync.set({ [STORAGE_KEY]: next }).catch(() => {});
      }
      return;
    }

    if (type === MSG.TELEMETRY_UPDATE && payload) {
      lastState = payload;
      chrome.runtime
        .sendMessage({
          type: MSG.REPORT_STATE,
          payload: Object.assign({}, payload, {
            settings: currentSettings,
            enabled: currentSettings.enabled,
          }),
        })
        .catch(() => {});
    }
  });

  // React to settings updated via popup or another tab
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes[STORAGE_KEY]) return;
    currentSettings = sanitizeSettings(changes[STORAGE_KEY].newValue);
    mirrorToLocalCache(currentSettings);
    postToMain(MSG.SETTINGS_UPDATE, currentSettings);
  });

  // React to direct commands from popup (e.g., instant quality switch, reset stats, refresh state)
  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return false;

    if (message.type === MSG.SEND_TAB_COMMAND) {
      postToMain(MSG.COMMAND, message.command || {});
      sendResponse({ ok: true });
      return false;
    }

    if (message.type === MSG.GET_TAB_STATE) {
      postToMain(MSG.COMMAND, { action: 'PING_TELEMETRY' });
      sendResponse({ ok: true, state: lastState, settings: currentSettings });
      return false;
    }

    return false;
  });

  // Kick off initial sync immediately at document_start
  loadAndSyncSettings();
})();
