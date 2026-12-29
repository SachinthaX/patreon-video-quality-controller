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
    formatQualityLabel,
    resolveDisplayQuality,
  } = shared;

  const DEFAULT_GRID_HEIGHTS = [1080, 720, 480, 270];

  const dom = {
    app: document.getElementById('app'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    btnOpenOptions: document.getElementById('btn-open-options'),
    btnRefreshTab: document.getElementById('btn-refresh-tab'),
    liveRes: document.getElementById('live-res'),
    liveState: document.getElementById('live-state'),
    liveMeta: document.getElementById('live-meta'),
    qualityGroupLabel: document.getElementById('quality-group-label'),
    qualityGrid: document.getElementById('quality-grid'),
  };

  let currentTabId = null;
  let isPatreonTab = false;
  let isTabLoading = false;
  let hasLoadedTabState = false;
  let showSyncingNotice = false;
  let needsTabRefresh = false;
  let pollTimer = null;
  let lastGridKey = '';
  let settings = sanitizeSettings(DEFAULT_SETTINGS);
  let tabState = null;

  function scheduleNextPoll() {
    clearTimeout(pollTimer);
    if (!isPatreonTab) return;
    const isSwitching = Boolean(
      tabState && tabState.activePlayer && tabState.activePlayer.isSwitching
    );
    const delay = isSwitching ? 1200 : 4000;
    pollTimer = setTimeout(async () => {
      await refreshTabState();
      scheduleNextPoll();
    }, delay);
  }

  function openOptionsTab() {
    if (chrome.runtime && typeof chrome.runtime.openOptionsPage === 'function') {
      chrome.runtime.openOptionsPage();
    } else if (chrome.tabs && typeof chrome.tabs.create === 'function') {
      chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html') });
    }
    window.close();
  }

  function reloadActiveTab() {
    if (
      typeof currentTabId === 'number' &&
      chrome.tabs &&
      typeof chrome.tabs.reload === 'function'
    ) {
      chrome.tabs.reload(currentTabId).catch(() => {});
    }
    window.close();
  }

  async function selectQuality(mode, preferredHeight) {
    settings = sanitizeSettings(
      Object.assign({}, settings, { mode, preferredHeight, enabled: true })
    );
    if (tabState && tabState.activePlayer) {
      tabState = Object.assign({}, tabState, {
        activePlayer: Object.assign({}, tabState.activePlayer, {
          policyMode: settings.mode,
          preferredHeight: settings.preferredHeight,
          resolvedTarget: settings.mode === MODES.AUTO ? 0 : settings.preferredHeight,
        }),
      });
    }
    render();

    if (isPatreonTab && typeof currentTabId === 'number') {
      try {
        const resp = await chrome.tabs.sendMessage(currentTabId, {
          type: MSG.SET_TAB_QUALITY,
          mode: settings.mode,
          preferredHeight: settings.preferredHeight,
        });
        if (resp && resp.ok) {
          setTimeout(async () => {
            await refreshTabState();
            scheduleNextPoll();
          }, 120);
          return;
        }
      } catch (_) {}
    }

    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    } catch (_) {}
  }

  async function saveSettingsPatch(patch) {
    settings = sanitizeSettings(Object.assign({}, settings, patch));
    render();
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    } catch (_) {}
  }

  function isPatreonUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
      const host = parsed.hostname.toLowerCase();
      return host === 'patreon.com' || host.endsWith('.patreon.com');
    } catch (_) {
      return false;
    }
  }

  async function refreshTabState() {
    if (typeof currentTabId !== 'number') return;
    let gotDirectState = false;
    let directUnavailable = false;

    if (isPatreonTab) {
      try {
        const direct = await chrome.tabs.sendMessage(currentTabId, { type: MSG.GET_TAB_STATE });
        if (direct && direct.ok) {
          if (direct.settings) settings = sanitizeSettings(direct.settings);
          if (direct.state) {
            tabState = direct.state;
            gotDirectState = true;
          }
        }
      } catch (err) {
        const msg = err && err.message ? err.message : '';
        if (msg.includes('Receiving end does not exist') || msg.includes('Could not establish')) {
          directUnavailable = true;
        }
      }
    }

    if (!gotDirectState) {
      try {
        const resp = await chrome.runtime.sendMessage({
          type: MSG.GET_TAB_STATE,
          tabId: currentTabId,
        });
        if (resp && resp.ok) {
          if (resp.settings) settings = sanitizeSettings(resp.settings);
          tabState = resp.state || null;
        }
      } catch (_) {}
    }

    if (isPatreonTab && directUnavailable && isTabLoading) {
      try {
        const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tabs && tabs[0] && tabs[0].id === currentTabId) {
          isTabLoading = tabs[0].status === 'loading';
        }
      } catch (_) {}
    }

    if (gotDirectState) {
      isTabLoading = false;
    }

    needsTabRefresh = Boolean(isPatreonTab && !isTabLoading && directUnavailable && !tabState);
    hasLoadedTabState = true;
    showSyncingNotice = false;
    render();
  }

  function renderQualityGrid() {
    const active = tabState && tabState.activePlayer;
    const detectedTiers = active && Array.isArray(active.tiers) ? active.tiers : [];

    const tiers =
      detectedTiers.length > 0
        ? detectedTiers
        : DEFAULT_GRID_HEIGHTS.map((h) => ({ height: h, frameRate: 0 }));

    const visibleTiers = tiers.slice(0, 8);
    const cols =
      visibleTiers.length <= 2
        ? Math.max(visibleTiers.length, 1)
        : visibleTiers.length === 3 || visibleTiers.length === 6
          ? 3
          : visibleTiers.length === 5
            ? 5
            : 4;
    dom.qualityGrid.style.gridTemplateColumns = 'repeat(' + cols + ', 1fr)';

    const effectiveMode = active && active.policyMode ? active.policyMode : settings.mode;
    const selectedHeight =
      effectiveMode === MODES.AUTO
        ? 0
        : (active && (active.resolvedTarget || active.preferredHeight)) || settings.preferredHeight;

    const gridKey =
      (settings.enabled ? '1' : '0') +
      '|' +
      effectiveMode +
      '|' +
      selectedHeight +
      '|' +
      visibleTiers.map((t) => formatQualityLabel(t.height, t.frameRate)).join(',');

    if (gridKey === lastGridKey) return;
    lastGridKey = gridKey;

    const prevButtons = Array.from(dom.qualityGrid.querySelectorAll('.q-btn'));
    const prevFocusedIdx = prevButtons.indexOf(document.activeElement);

    const fragment = document.createDocumentFragment();

    for (const tier of visibleTiers) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-btn';

      const isSelected = effectiveMode !== MODES.AUTO && selectedHeight === tier.height;
      if (isSelected) btn.classList.add('selected');
      btn.disabled = !settings.enabled;
      btn.setAttribute('aria-pressed', String(isSelected));

      const labelEl = document.createElement('span');
      labelEl.className = 'q-label';
      labelEl.textContent = formatQualityLabel(tier.height, tier.frameRate);
      btn.appendChild(labelEl);

      btn.addEventListener('click', () => {
        const nextMode = settings.allowLowerQuality ? MODES.CAP : MODES.LOCK;
        selectQuality(nextMode, tier.height);
      });

      fragment.appendChild(btn);
    }

    const isAutoSelected = effectiveMode === MODES.AUTO;
    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = isAutoSelected ? 'q-btn q-btn-auto selected' : 'q-btn q-btn-auto';
    autoBtn.disabled = !settings.enabled;
    autoBtn.setAttribute('aria-pressed', String(isAutoSelected));

    const autoLabel = document.createElement('span');
    autoLabel.className = 'q-label';
    autoLabel.textContent = 'Auto';
    autoBtn.appendChild(autoLabel);

    const autoSub = document.createElement('span');
    autoSub.className = 'q-sub';
    autoSub.textContent = 'Adaptive';
    autoBtn.appendChild(autoSub);

    autoBtn.addEventListener('click', () => {
      selectQuality(MODES.AUTO, 0);
    });

    fragment.appendChild(autoBtn);
    dom.qualityGrid.replaceChildren(fragment);

    if (prevFocusedIdx >= 0 && settings.enabled) {
      const nextButtons = dom.qualityGrid.querySelectorAll('.q-btn');
      const targetBtn = nextButtons[Math.min(prevFocusedIdx, nextButtons.length - 1)];
      if (targetBtn) {
        try {
          targetBtn.focus();
        } catch (_) {}
      }
    }
  }

  function render() {
    dom.app.classList.toggle('is-disabled', !settings.enabled);
    dom.toggleEnabled.checked = settings.enabled;
    dom.qualityGroupLabel.textContent = isPatreonTab ? 'Quality' : 'Default quality';

    const active = tabState && tabState.activePlayer;
    const embedProvider = tabState && tabState.embedProvider;
    const showRefreshCta = Boolean(settings.enabled && isPatreonTab && needsTabRefresh && !active);
    dom.btnRefreshTab.hidden = !showRefreshCta;

    if (!settings.enabled) {
      dom.liveRes.textContent =
        active && active.playingHeight > 0
          ? formatQualityLabel(active.playingHeight, active.playingFrameRate)
          : 'Off';
      dom.liveState.textContent = 'Off';
      dom.liveMeta.textContent = 'Extension paused - using default Patreon quality';
    } else if (!isPatreonTab) {
      const display = resolveDisplayQuality(null, settings);
      dom.liveRes.textContent = display.label;
      dom.liveState.textContent = 'Standby';
      dom.liveMeta.textContent = 'Applies automatically on patreon.com';
    } else if (showRefreshCta) {
      const display = resolveDisplayQuality(null, settings);
      dom.liveRes.textContent = display.label;
      dom.liveState.textContent = 'Reload tab';
      dom.liveMeta.textContent = 'Refresh this Patreon tab to activate';
    } else if (!hasLoadedTabState && !active) {
      const display = resolveDisplayQuality(null, settings);
      dom.liveRes.textContent = display.label;
      dom.liveState.textContent = showSyncingNotice ? 'Syncing...' : 'Ready';
      dom.liveMeta.textContent = showSyncingNotice
        ? 'Checking active Patreon player'
        : 'Play a Patreon video to switch quality';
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
      dom.liveState.textContent = display.isSwitching
        ? 'Switching'
        : active.isPlaying
          ? 'Playing'
          : 'Ready';

      if (display.isSwitching && display.pendingHeight) {
        const pendingTier = Array.isArray(active.tiers)
          ? active.tiers.find((t) => t.height === display.pendingHeight)
          : null;
        dom.liveMeta.textContent =
          'Switching to ' +
          formatQualityLabel(display.pendingHeight, pendingTier ? pendingTier.frameRate : 0);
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
    dom.btnRefreshTab.addEventListener('click', reloadActiveTab);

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
        isPatreonTab = isPatreonUrl(activeTab.url);
        isTabLoading = activeTab.status === 'loading';
      }
    } catch (_) {}

    render();
    const syncNoticeTimer = setTimeout(() => {
      if (!hasLoadedTabState && isPatreonTab) {
        showSyncingNotice = true;
        render();
      }
    }, 120);
    await refreshTabState();
    clearTimeout(syncNoticeTimer);

    // Instant real-time updates whenever the active Patreon tab reports a quality change
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'session' && typeof currentTabId === 'number') {
        const key = 'tab_' + currentTabId;
        if (changes[key] && changes[key].newValue) {
          tabState = changes[key].newValue;
          hasLoadedTabState = true;
          needsTabRefresh = false;
          render();
          scheduleNextPoll();
        }
      } else if (area === 'sync' && changes[STORAGE_KEY]) {
        settings = sanitizeSettings(changes[STORAGE_KEY].newValue);
        render();
      }
    });

    scheduleNextPoll();
  }

  init();
})();
