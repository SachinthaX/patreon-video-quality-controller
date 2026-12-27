/**
 * Manifest V3 Background Service Worker.
 * Manages per-tab live telemetry (backed by chrome.storage.session across SW sleep),
 * toolbar badge updates, and settings/command relay for popup and options page.
 */
importScripts('../shared/constants.js');

const { STORAGE_KEY, DEFAULT_SETTINGS, MODES, MSG, sanitizeSettings } = globalThis.__PQC_SHARED__;

const SESSION_PREFIX = 'tab_';
const tabStates = new Map();

function isValidSender(sender) {
  return Boolean(sender && sender.id === chrome.runtime.id);
}

async function saveSessionState(tabId, state) {
  tabStates.set(tabId, state);
  if (chrome.storage && chrome.storage.session) {
    try {
      await chrome.storage.session.set({ [SESSION_PREFIX + tabId]: state });
    } catch (_) {
      // Ignore transient session storage errors
    }
  }
}

async function getSessionState(tabId) {
  if (tabStates.has(tabId)) {
    return tabStates.get(tabId);
  }
  if (chrome.storage && chrome.storage.session) {
    try {
      const key = SESSION_PREFIX + tabId;
      const res = await chrome.storage.session.get([key]);
      if (res && res[key]) {
        tabStates.set(tabId, res[key]);
        return res[key];
      }
    } catch (_) {
      // Ignore session storage read failure
    }
  }
  return null;
}

async function getAllSessionStates() {
  const entries = [];
  if (chrome.storage && chrome.storage.session) {
    try {
      const all = await chrome.storage.session.get(null);
      for (const [key, val] of Object.entries(all || {})) {
        if (key.startsWith(SESSION_PREFIX) && val && typeof val === 'object') {
          const tabId = parseInt(key.slice(SESSION_PREFIX.length), 10);
          if (Number.isFinite(tabId)) {
            tabStates.set(tabId, val);
          }
        }
      }
    } catch (_) {}
  }

  for (const [tabId, state] of tabStates.entries()) {
    entries.push({ tabId, state });
  }
  entries.sort((a, b) => (b.state.updatedAt || 0) - (a.state.updatedAt || 0));
  return entries;
}

function updateBadge(tabId, state) {
  if (typeof tabId !== 'number' || tabId < 0) return;

  if (!state || state.enabled === false) {
    chrome.action.setBadgeText({ tabId, text: state && state.enabled === false ? 'OFF' : '' }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color: '#3f3f46' }).catch(() => {});
    return;
  }

  const active = state.activePlayer;
  let text = '';
  let color = '#3f3f46';

  if (active && active.playingHeight > 0) {
    text = active.playingHeight >= 1000 ? String(active.playingHeight) : active.playingHeight + 'p';
    if (state.settings && state.settings.mode === MODES.LOCK) {
      color = '#dc2626';
    } else if (state.settings && state.settings.mode === MODES.CAP) {
      color = '#15803d';
    } else {
      color = '#3f3f46';
    }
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
  } catch (_) {}
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
  if (chrome.storage && chrome.storage.session) {
    chrome.storage.session.remove(SESSION_PREFIX + tabId).catch(() => {});
  }
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === 'loading' && changeInfo.url) {
    tabStates.delete(tabId);
    if (chrome.storage && chrome.storage.session) {
      chrome.storage.session.remove(SESSION_PREFIX + tabId).catch(() => {});
    }
    chrome.action.setBadgeText({ tabId, text: '' }).catch(() => {});
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!isValidSender(sender) || !message || typeof message.type !== 'string') {
    return false;
  }

  if (message.type === MSG.REPORT_STATE) {
    const tabId = sender.tab ? sender.tab.id : null;
    if (typeof tabId === 'number' && message.payload && typeof message.payload === 'object') {
      const payload = Object.assign({}, message.payload, {
        updatedAt: Date.now(),
        frameId: sender.frameId || 0,
        tabTitle: sender.tab && sender.tab.title ? sender.tab.title : '',
        tabUrl: sender.tab && sender.tab.url ? sender.tab.url : '',
      });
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

  if (message.type === MSG.GET_ALL_STATES) {
    (async () => {
      const states = await getAllSessionStates();
      const stored = await chrome.storage.sync.get([STORAGE_KEY]).catch(() => ({}));
      const settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
      sendResponse({ ok: true, states, settings });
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

  if (message.type === MSG.BROADCAST_COMMAND) {
    (async () => {
      const states = await getAllSessionStates();
      const command = message.command && typeof message.command === 'object' ? message.command : {};
      for (const entry of states) {
        try {
          await chrome.tabs.sendMessage(entry.tabId, {
            type: MSG.SEND_TAB_COMMAND,
            command,
          });
        } catch (_) {}
      }
      sendResponse({ ok: true });
    })();
    return true;
  }

  return false;
});
