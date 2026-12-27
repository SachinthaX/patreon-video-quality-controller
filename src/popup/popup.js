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
    formatBitrate,
    formatBytes,
    formatEngineLabel,
  } = shared;

  const DEFAULT_GRID_HEIGHTS = [1080, 720, 480, 360, 270];

  const dom = {
    app: document.getElementById('app'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    btnOpenOptionsIcon: document.getElementById('btn-open-options-icon'),
    btnOpenOptions: document.getElementById('btn-open-options'),
    liveRes: document.getElementById('live-res'),
    engineLabel: document.getElementById('engine-label'),
    liveMeta: document.getElementById('live-meta'),
    modeSegmented: document.getElementById('mode-segmented'),
    tiersHint: document.getElementById('tiers-hint'),
    qualityGrid: document.getElementById('quality-grid'),
    savedSummary: document.getElementById('saved-summary'),
  };

  let currentTabId = null;
  let isPatreonTab = false;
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
          render();
        }
      } catch (_) {}
    }
  }

  function renderQualityGrid() {
    const active = tabState && tabState.activePlayer;
    const detectedTiers = active && Array.isArray(active.tiers) ? active.tiers : [];
    const tierByHeight = new Map();
    for (const t of detectedTiers) {
      tierByHeight.set(t.height, t);
    }

    let heights;
    if (detectedTiers.length > 0) {
      heights = detectedTiers.map((t) => t.height);
      dom.tiersHint.textContent = detectedTiers.length + ' available';
    } else {
      heights = DEFAULT_GRID_HEIGHTS.slice();
      dom.tiersHint.textContent = 'Default presets';
    }

    const items = heights.slice(0, 7).map((h) => ({
      height: h,
      tier: tierByHeight.get(h) || null,
    }));
    items.push({ height: 0, tier: null });

    dom.qualityGrid.textContent = '';

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-btn';

      const isSelected =
        (item.height === 0 && settings.mode === MODES.AUTO) ||
        (item.height > 0 && settings.mode !== MODES.AUTO && settings.preferredHeight === item.height);

      if (isSelected) btn.classList.add('selected');

      const labelEl = document.createElement('span');
      labelEl.className = 'q-label';
      labelEl.textContent = item.height === 0 ? 'Auto' : item.height + 'p';
      btn.appendChild(labelEl);

      const subText =
        item.height === 0
          ? 'ABR'
          : item.tier && item.tier.bandwidth
            ? formatBitrate(item.tier.bandwidth)
            : '';
      if (subText) {
        const subEl = document.createElement('span');
        subEl.className = 'q-sub';
        subEl.textContent = subText;
        btn.appendChild(subEl);
      }

      btn.addEventListener('click', () => {
        if (item.height === 0) {
          saveSettingsPatch({ mode: MODES.AUTO, preferredHeight: 0, enabled: true });
        } else {
          const nextMode = settings.mode === MODES.AUTO ? MODES.LOCK : settings.mode;
          saveSettingsPatch({ mode: nextMode, preferredHeight: item.height, enabled: true });
        }
      });

      dom.qualityGrid.appendChild(btn);
    }
  }

  function render() {
    dom.app.classList.toggle('is-disabled', !settings.enabled);
    dom.toggleEnabled.checked = settings.enabled;

    const active = tabState && tabState.activePlayer;
    const embedProvider = tabState && tabState.embedProvider;

    if (!isPatreonTab) {
      dom.liveRes.textContent = settings.mode === MODES.AUTO ? 'Auto' : settings.preferredHeight + 'p';
      dom.engineLabel.textContent = 'Standby';
      dom.liveMeta.textContent = 'Applies automatically on patreon.com';
    } else if (!active && embedProvider) {
      dom.liveRes.textContent = embedProvider;
      dom.engineLabel.textContent = 'External embed';
      dom.liveMeta.textContent = 'Use the embedded ' + embedProvider + ' player quality menu';
    } else if (!active) {
      dom.liveRes.textContent = settings.mode === MODES.AUTO ? 'Auto' : settings.preferredHeight + 'p';
      dom.engineLabel.textContent = 'Ready';
      dom.liveMeta.textContent = 'Play a Patreon native video to view stream info';
    } else {
      dom.liveRes.textContent =
        active.isSwitching && active.pendingTargetHeight
          ? active.pendingTargetHeight + 'p...'
          : active.playingHeight > 0
            ? active.playingHeight + 'p'
            : 'Loading...';
      dom.engineLabel.textContent = formatEngineLabel(active.engineType);

      const parts = [];
      if (active.videoWidth && active.videoHeight) parts.push(active.videoWidth + 'x' + active.videoHeight);
      if (active.activeBitrate) parts.push(formatBitrate(active.activeBitrate));
      if (active.savingsPercent > 0) parts.push('-' + active.savingsPercent + '% bitrate');
      dom.liveMeta.textContent = parts.join(' - ') || 'Stream detected';
    }

    dom.modeSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-mode') === settings.mode);
    });

    renderQualityGrid();

    const tel = tabState && tabState.telemetry ? tabState.telemetry : null;
    dom.savedSummary.textContent = 'Saved ' + formatBytes(tel ? tel.estimatedSavedBytes || 0 : 0);
  }

  function bindEvents() {
    dom.btnOpenOptionsIcon.addEventListener('click', openOptionsTab);
    dom.btnOpenOptions.addEventListener('click', openOptionsTab);

    dom.toggleEnabled.addEventListener('change', () => {
      saveSettingsPatch({ enabled: dom.toggleEnabled.checked });
    });

    dom.modeSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        const nextHeight = mode === MODES.AUTO ? 0 : settings.preferredHeight > 0 ? settings.preferredHeight : 480;
        saveSettingsPatch({ mode, preferredHeight: nextHeight, enabled: true });
      });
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
    setInterval(refreshTabState, 1500);
  }

  init();
})();
