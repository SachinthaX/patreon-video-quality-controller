/**
 * Minimal Patreon-themed Toolbar Popup Controller.
 * Built strictly with DOM APIs (zero innerHTML) for XSS safety.
 */
(function () {
  'use strict';

  const shared = globalThis.__PQC_SHARED__;
  if (!shared) return;

  const {
    STORAGE_KEY,
    MODES,
    DEFAULT_SETTINGS,
    MSG,
    sanitizeSettings,
    resolveDisplayQuality,
  } = shared;

  const DEFAULT_GRID_HEIGHTS = [1080, 720, 480, 270];

  const dom = {
    app: document.getElementById('app'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    btnOpenOptions: document.getElementById('btn-open-options'),
    liveRes: document.getElementById('live-res'),
    liveState: document.getElementById('live-state'),
    liveMeta: document.getElementById('live-meta'),
    tiersHint: document.getElementById('tiers-hint'),
    qualityGrid: document.getElementById('quality-grid'),
  };

  let currentTabId = null;
  let isPatreonTab = false;
  let hasLoadedTabState = false;
  let settings = sanitizeSettings(DEFAULT_SETTINGS);
  let tabState = null;

  function openOptionsTab() {
    if (chrome.runtime && typeof chrome.runtime.openOptionsPage === 'function') {
      chrome.runtime.openOptionsPage();
    } else if (chrome.tabs && typeof chrome.tabs.create === 'function') {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') });
    }
    window.close();
  }

  async function saveSettingsPatch(patch) {
    settings = sanitizeSettings(Object.assign({}, settings, patch));
    render();
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    } catch (_) {}
  }

  async function refreshTabState() {
    if (typeof currentTabId !== 'number') return;
    try {
      const resp = await chrome.runtime.sendMessage({
        type: MSG.GET_TAB_STATE,
        tabId: currentTabId,
      });
      if (resp && resp.ok) {
        if (resp.settings) settings = sanitizeSettings(resp.settings);
        if (resp.state) tabState = resp.state;
        render();
      }
    } catch (_) {}

    if (isPatreonTab) {
      try {
        const direct = await chrome.tabs.sendMessage(currentTabId, { type: MSG.GET_TAB_STATE });
        if (direct && direct.state) {
          tabState = direct.state;
        }
      } catch (_) {}
    }

    hasLoadedTabState = true;
    render();
  }

  function renderQualityGrid() {
    const active = tabState && tabState.activePlayer;
    const detectedTiers = active && Array.isArray(active.tiers) ? active.tiers : [];

    let heights;
    if (detectedTiers.length > 0) {
      heights = detectedTiers.map((t) => t.height);
      dom.tiersHint.textContent = detectedTiers.length + ' available';
    } else {
      heights = DEFAULT_GRID_HEIGHTS.slice();
      dom.tiersHint.textContent = 'Default presets';
    }

    const visibleHeights = heights.slice(0, 8);
    const cols =
      visibleHeights.length <= 2
        ? Math.max(visibleHeights.length, 1)
        : visibleHeights.length === 3 || visibleHeights.length === 6
          ? 3
          : visibleHeights.length === 5
            ? 5
            : 4;
    dom.qualityGrid.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';

    const selectedHeight =
      settings.mode === MODES.AUTO ? 0 : (active && active.resolvedTarget) || settings.preferredHeight;

    dom.qualityGrid.textContent = '';

    for (const height of visibleHeights) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-btn';

      const isSelected = settings.mode !== MODES.AUTO && selectedHeight === height;
      if (isSelected) btn.classList.add('selected');

      const labelEl = document.createElement('span');
      labelEl.className = 'q-label';
      labelEl.textContent = height + 'p';
      btn.appendChild(labelEl);

      btn.addEventListener('click', () => {
        const nextMode = settings.allowLowerQuality ? MODES.CAP : MODES.LOCK;
        saveSettingsPatch({ mode: nextMode, preferredHeight: height, enabled: true });
      });

      dom.qualityGrid.appendChild(btn);
    }

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = settings.mode === MODES.AUTO ? 'q-btn q-btn-auto selected' : 'q-btn q-btn-auto';

    const autoLabel = document.createElement('span');
    autoLabel.className = 'q-label';
    autoLabel.textContent = 'Auto';
    autoBtn.appendChild(autoLabel);

    const autoSub = document.createElement('span');
    autoSub.className = 'q-sub';
    autoSub.textContent = 'Adaptive';
    autoBtn.appendChild(autoSub);

    autoBtn.addEventListener('click', () => {
      saveSettingsPatch({ mode: MODES.AUTO, preferredHeight: 0, enabled: true });
    });

    dom.qualityGrid.appendChild(autoBtn);
  }

  function render() {
    dom.app.classList.toggle('is-disabled', !settings.enabled);
    dom.toggleEnabled.checked = settings.enabled;

    const active = tabState && tabState.activePlayer;
    const embedProvider = tabState && tabState.embedProvider;

    if (!settings.enabled) {
      dom.liveRes.textContent = active && active.playingHeight > 0 ? active.playingHeight + 'p' : 'Off';
      dom.liveState.textContent = 'Off';
      dom.liveMeta.textContent = 'Extension paused - using default Patreon quality';
    } else if (!isPatreonTab) {
      const display = resolveDisplayQuality(null, settings);
      dom.liveRes.textContent = display.label;
      dom.liveState.textContent = 'Standby';
      dom.liveMeta.textContent = 'Applies automatically on patreon.com';
    } else if (!hasLoadedTabState && !active) {
      dom.liveRes.textContent = '-';
      dom.liveState.textContent = 'Syncing...';
      dom.liveMeta.textContent = 'Checking active Patreon player';
    } else if (!active && embedProvider) {
      dom.liveRes.textContent = embedProvider;
      dom.liveState.textContent = 'External embed';
      dom.liveMeta.textContent = 'Use the embedded ' + embedProvider + ' player quality menu';
    } else if (!active) {
      const display = resolveDisplayQuality(null, settings);
      dom.liveRes.textContent = display.label;
      dom.liveState.textContent = 'Ready';
      dom.liveMeta.textContent = 'Play a Patreon video to switch quality';
    } else {
      const display = resolveDisplayQuality(active, settings);
      dom.liveRes.textContent = display.label;
      dom.liveState.textContent = display.isSwitching ? 'Switching' : active.isPlaying ? 'Playing' : 'Ready';

      if (display.isSwitching && display.pendingHeight) {
        dom.liveMeta.textContent = 'Switching to ' + display.pendingHeight + 'p';
      } else if (active.videoWidth && active.videoHeight) {
        dom.liveMeta.textContent = active.videoWidth + 'x' + active.videoHeight;
      } else {
        dom.liveMeta.textContent = 'Patreon video detected';
      }
    }

    renderQualityGrid();
  }

  function bindEvents() {
    dom.btnOpenOptions.addEventListener('click', openOptionsTab);

    dom.toggleEnabled.addEventListener('change', () => {
      saveSettingsPatch({ enabled: dom.toggleEnabled.checked });
    });
  }

  async function init() {
    bindEvents();

    try {
      const stored = await chrome.storage.sync.get([STORAGE_KEY]);
      settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
    } catch (_) {}

    try {
      const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs && tabs[0];
      if (activeTab) {
        currentTabId = activeTab.id;
        isPatreonTab = Boolean(activeTab.url && /:\/\/([^/]*\.)?patreon\.com\b/i.test(activeTab.url));
      }
    } catch (_) {}

    render();
    await refreshTabState();

    // Instant real-time updates whenever the active Patreon tab reports a quality change
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && typeof currentTabId === 'number') {
        const key = 'tab_' + currentTabId;
        if (changes[key] && changes[key].newValue) {
          tabState = changes[key].newValue;
          hasLoadedTabState = true;
          render();
        }
      } else if (area === 'sync' && changes[STORAGE_KEY]) {
        settings = sanitizeSettings(changes[STORAGE_KEY].newValue);
        render();
      }
    });

    setInterval(refreshTabState, 1500);
  }

  init();
})();
