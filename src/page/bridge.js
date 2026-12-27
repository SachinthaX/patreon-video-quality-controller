/**
 * ISOLATED-world content script bridge.
 * Syncs chrome.storage.sync <-> localStorage cache <-> MAIN world engine & background service worker.
 * Enforces strict same-origin postMessage validation.
 */
(function () {
  'use strict';

  const shared = globalThis.__PQC_SHARED__;
  if (!shared || globalThis.__PQC_BRIDGE_LOADED__) return;
  globalThis.__PQC_BRIDGE_LOADED__ = true;

  const { STORAGE_KEY, LOCAL_CACHE_KEY, MESSAGE_CHANNEL, MSG, DEFAULT_SETTINGS, sanitizeSettings } = shared;
  const TARGET_ORIGIN = window.location.origin;

  let currentSettings = Object.assign({}, DEFAULT_SETTINGS);
  let lastState = null;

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
    try {
      const result = await chrome.storage.sync.get([STORAGE_KEY]);
      currentSettings = sanitizeSettings(result && result[STORAGE_KEY]);
    } catch (_) {
      currentSettings = sanitizeSettings(DEFAULT_SETTINGS);
    }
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
      postToMain(MSG.SETTINGS_UPDATE, currentSettings);
      return;
    }

    if (type === MSG.UPDATE_SETTINGS && payload && typeof payload === 'object') {
      const next = sanitizeSettings(Object.assign({}, currentSettings, payload));
      currentSettings = next;
      mirrorToLocalCache(next);
      chrome.storage.sync.set({ [STORAGE_KEY]: next }).catch(() => {});
      return;
    }

    if (type === MSG.TELEMETRY_UPDATE && payload && typeof payload === 'object') {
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

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'sync' || !changes[STORAGE_KEY]) return;
    currentSettings = sanitizeSettings(changes[STORAGE_KEY].newValue);
    mirrorToLocalCache(currentSettings);
    postToMain(MSG.SETTINGS_UPDATE, currentSettings);
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!sender || sender.id !== chrome.runtime.id || !message || typeof message.type !== 'string') {
      return false;
    }

    if (message.type === MSG.SEND_TAB_COMMAND) {
      postToMain(MSG.COMMAND, message.command && typeof message.command === 'object' ? message.command : {});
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

  loadAndSyncSettings();
})();
