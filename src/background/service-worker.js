/**
 * Manifest V3 Background Service Worker.
 * Manages per-tab player state (backed by chrome.storage.session across SW sleep)
 * for the toolbar popup.
 */
if (typeof importScripts === 'function' && !globalThis.__PQC_SHARED__) {
  importScripts('../shared/constants.js');
}

const { STORAGE_KEY, DEFAULT_SETTINGS, MSG, sanitizeSettings } = globalThis.__PQC_SHARED__;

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
    } catch (_) {}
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
    } catch (_) {}
  }
  return null;
}

chrome.runtime.onInstalled.addListener(async () => {
  chrome.action.setBadgeText({ text: '' }).catch(() => {});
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
  if (changeInfo.status === 'loading') {
    tabStates.delete(tabId);
    if (chrome.storage && chrome.storage.session) {
      chrome.storage.session.remove(SESSION_PREFIX + tabId).catch(() => {});
    }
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
      });
      (async () => {
        try {
          const prev = await getSessionState(tabId);
          const shouldReplace =
            !prev ||
            (payload.playerCount || 0) > 0 ||
            prev.frameId === payload.frameId ||
            Date.now() - (prev.updatedAt || 0) > 10000;

          if (shouldReplace) {
            await saveSessionState(tabId, payload);
          }
        } catch (_) {}
        sendResponse({ ok: true });
      })();
      return true;
    }
    sendResponse({ ok: true });
    return false;
  }

  if (message.type === MSG.GET_TAB_STATE) {
    (async () => {
      try {
        const tabId = message.tabId;
        const state = typeof tabId === 'number' ? await getSessionState(tabId) : null;
        const stored = await chrome.storage.sync.get([STORAGE_KEY]).catch(() => ({}));
        const settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
        sendResponse({ ok: true, state, settings });
      } catch (_) {
        sendResponse({ ok: false, state: null, settings: sanitizeSettings(DEFAULT_SETTINGS) });
      }
    })();
    return true;
  }

  return false;
});
