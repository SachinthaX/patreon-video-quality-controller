/**
 * Manifest V3 Background Service Worker.
 * Manages per-tab live video telemetry, toolbar icon badge, and storage defaults.
 */
importScripts('../shared/constants.js');

const { STORAGE_KEY, DEFAULT_SETTINGS, MODES, MSG, sanitizeSettings } = globalThis.__PQC_SHARED__;

// In-memory per-tab live telemetry (also mirrored to chrome.storage.session when available)
const tabStates = new Map();

function saveSessionState(tabId, state) {
  tabStates.set(tabId, state);
  if (chrome.storage && chrome.storage.session) {
    chrome.storage.session.set({ ['tab_' + tabId]: state }).catch(() => {});
  }
}

async function getSessionState(tabId) {
  if (tabStates.has(tabId)) {
    return tabStates.get(tabId);
  }
  if (chrome.storage && chrome.storage.session) {
    try {
      const key = 'tab_' + tabId;
      const res = await chrome.storage.session.get([key]);
      if (res && res[key]) {
        tabStates.set(tabId, res[key]);
        return res[key];
      }
    } catch (_) {
      // Ignore storage session lookup failure
    }
  }
  return null;
}

function updateBadge(tabId, state) {
  if (typeof tabId !== 'number' || tabId < 0) return;

  if (!state || !state.enabled) {
    chrome.action.setBadgeText({ tabId, text: state && state.enabled === false ? 'OFF' : '' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#52525b' }).catch(() => {});
    return;
  }

  const active = state.activePlayer;
  let text = '';
  let color = '#3f3f46';

  if (active && active.playingHeight > 0) {
    text = active.playingHeight >= 1000 ? String(active.playingHeight) : active.playingHeight + 'p';
    if (state.settings && state.settings.mode === MODES.LOCK) {
      color = '#ef4444'; // Coral/Red: Hard-Locked
    } else if (state.settings && state.settings.mode === MODES.CAP) {
      color = '#10b981'; // Emerald: Data Saver Cap
    } else {
      color = '#3b82f6'; // Blue: Auto
    }
  } else if (state.playerCount > 0) {
    text = 'HLS';
    color = '#6366f1';
  }

  chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  if (chrome.action.setBadgeTextColor) {
    chrome.action.setBadgeTextColor({ tabId, color: '#ffffff' }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const existing = await chrome.storage.sync.get([STORAGE_KEY]);
    if (!existing || !existing[STORAGE_KEY]) {
      await chrome.storage.sync.set({ [STORAGE_KEY]: DEFAULT_SETTINGS });
    }
  } catch (_) {
    // Fallback gracefully
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
  if (chrome.storage && chrome.storage.session) {
    chrome.storage.session.remove('tab_' + tabId).catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabStates.delete(tabId);
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || !message.type) return false;

  if (message.type === MSG.REPORT_STATE) {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    if (typeof tabId === 'number') {
      const payload = Object.assign({}, message.payload, {
        updatedAt: Date.now(),
        frameId: sender.frameId || 0,
      });
      // Prefer frame that actually has detected players over an empty frame
      const prev = tabStates.get(tabId);
      const shouldReplace =
        !prev ||
        (payload.playerCount || 0) > 0 ||
        prev.frameId === payload.frameId ||
        Date.now() - (prev.updatedAt || 0) > 10000;

      if (shouldReplace) {
        saveSessionState(tabId, payload);
        updateBadge(tabId, payload);
      }
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.GET_TAB_STATE) {
    (async () => {
      const tabId = message.tabId;
      const state = typeof tabId === 'number' ? await getSessionState(tabId) : null;
      const stored = await chrome.storage.sync.get([STORAGE_KEY]).catch(() => ({}));
      const settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
      sendResponse({ ok: true, state, settings });
    })();
    return true;
  }

  if (message.type === MSG.UPDATE_SETTINGS) {
    (async () => {
      const stored = await chrome.storage.sync.get([STORAGE_KEY]).catch(() => ({}));
      const next = sanitizeSettings(Object.assign({}, stored && stored[STORAGE_KEY], message.patch || {}));
      await chrome.storage.sync.set({ [STORAGE_KEY]: next });
      sendResponse({ ok: true, settings: next });
    })();
    return true;
  }

  return false;
});
