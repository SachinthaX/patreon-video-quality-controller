/**
 * Full-Tab Options & Info Page Controller.
 * Syncs with chrome.storage.sync and displays live Patreon tab telemetry.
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
    formatModeLabel,
  } = shared;

  const dom = {
    mainContent: document.getElementById('main-content'),
    saveStatus: document.getElementById('save-status'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    enabledLabel: document.getElementById('enabled-label'),
    modeCap: document.getElementById('mode-cap'),
    modeLock: document.getElementById('mode-lock'),
    modeAuto: document.getElementById('mode-auto'),
    selectResolution: document.getElementById('select-resolution'),
    switchSeamless: document.getElementById('switch-seamless'),
    switchZeroWaste: document.getElementById('switch-zero-waste'),
    switchInstant: document.getElementById('switch-instant'),
    toggleStrict: document.getElementById('toggle-strict'),
    toggleOverlay: document.getElementById('toggle-overlay'),
    toggleAutohide: document.getElementById('toggle-autohide'),
    toggleRemember: document.getElementById('toggle-remember'),
    btnResetDefaults: document.getElementById('btn-reset-defaults'),
    monRes: document.getElementById('mon-res'),
    monEngine: document.getElementById('mon-engine'),
    monUsed: document.getElementById('mon-used'),
    monSaved: document.getElementById('mon-saved'),
    tabList: document.getElementById('tab-list'),
    btnResync: document.getElementById('btn-resync'),
    btnResetStats: document.getElementById('btn-reset-stats'),
    footerVersion: document.getElementById('footer-version'),
  };

  let settings = sanitizeSettings(DEFAULT_SETTINGS);
  let saveTimer = null;

  function showSavedNotice(text) {
    dom.saveStatus.textContent = text || 'Saved';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      dom.saveStatus.textContent = '';
    }, 1800);
  }

  async function savePatch(patch) {
    settings = sanitizeSettings(Object.assign({}, settings, patch));
    renderSettings();
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
      showSavedNotice('Saved');
    } catch (_) {
      showSavedNotice('Save failed');
    }
  }

  function renderSettings() {
    dom.mainContent.classList.toggle('is-disabled', !settings.enabled);
    dom.toggleEnabled.checked = settings.enabled;
    dom.enabledLabel.textContent = settings.enabled ? 'Enabled' : 'Disabled';

    dom.modeCap.checked = settings.mode === MODES.CAP;
    dom.modeLock.checked = settings.mode === MODES.LOCK;
    dom.modeAuto.checked = settings.mode === MODES.AUTO;

    const targetRes = settings.preferredHeight > 0 ? String(settings.preferredHeight) : '480';
    if (Array.from(dom.selectResolution.options).some((o) => o.value === targetRes)) {
      dom.selectResolution.value = targetRes;
    }
    dom.selectResolution.disabled = settings.mode === MODES.AUTO;

    dom.switchSeamless.checked = settings.switchStyle === 'seamless';
    dom.switchZeroWaste.checked = settings.switchStyle === 'zero-waste';
    dom.switchInstant.checked = settings.switchStyle === 'instant';

    dom.toggleStrict.checked = settings.strictManifestFilter;
    dom.toggleOverlay.checked = settings.showPlayerOverlay;
    dom.toggleAutohide.checked = settings.autoHideOverlay;
    dom.toggleRemember.checked = settings.rememberPreference;
  }

  function renderMonitor(states) {
    const valid = Array.isArray(states) ? states.filter((s) => s && s.state && s.state.activePlayer) : [];

    dom.tabList.textContent = '';

    if (valid.length === 0) {
      dom.monRes.textContent = '-';
      dom.monEngine.textContent = 'Idle';
      dom.monUsed.textContent = '0 MB';
      dom.monSaved.textContent = '0 MB';

      const empty = document.createElement('p');
      empty.className = 'empty-state';
      empty.textContent =
        'No active Patreon video tabs detected. Open a Patreon native video to see live telemetry here.';
      dom.tabList.appendChild(empty);
      return;
    }

    const primary = valid[0].state;
    const ap = primary.activePlayer;
    let totalUsed = 0;
    let totalSaved = 0;

    for (const entry of valid) {
      const st = entry.state;
      const tel = st.telemetry || {};
      totalUsed += Math.max(tel.measuredBytes || 0, tel.estimatedBytes || 0);
      totalSaved += tel.estimatedSavedBytes || 0;

      const row = document.createElement('div');
      row.className = 'tab-row';

      const titleEl = document.createElement('span');
      titleEl.className = 'tab-title';
      titleEl.textContent = st.tabTitle || st.tabUrl || 'Patreon Video Tab';

      const p = st.activePlayer;
      const parts = [];
      if (p.playingHeight > 0) parts.push(p.playingHeight + 'p');
      if (p.videoWidth && p.videoHeight) parts.push(p.videoWidth + 'x' + p.videoHeight);
      if (p.activeBitrate) parts.push(formatBitrate(p.activeBitrate));
      parts.push(formatModeLabel(p.policyMode));

      const metaEl = document.createElement('span');
      metaEl.className = 'tab-meta';
      metaEl.textContent = parts.join(' - ');

      row.appendChild(titleEl);
      row.appendChild(metaEl);
      dom.tabList.appendChild(row);
    }

    dom.monRes.textContent = ap.playingHeight > 0 ? ap.playingHeight + 'p' : 'Loading...';
    dom.monEngine.textContent = formatEngineLabel(ap.engineType);
    dom.monUsed.textContent = formatBytes(totalUsed);
    dom.monSaved.textContent = formatBytes(totalSaved);
  }

  async function refreshMonitor() {
    try {
      const resp = await chrome.runtime.sendMessage({ type: MSG.GET_ALL_STATES });
      if (resp && resp.ok) {
        if (resp.settings) {
          settings = sanitizeSettings(resp.settings);
          renderSettings();
        }
        renderMonitor(resp.states);
      }
    } catch (_) {}
  }

  function bindEvents() {
    dom.toggleEnabled.addEventListener('change', () => {
      savePatch({ enabled: dom.toggleEnabled.checked });
    });

    [dom.modeCap, dom.modeLock, dom.modeAuto].forEach((radio) => {
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        const mode = radio.value;
        const preferredHeight = mode === MODES.AUTO ? 0 : parseInt(dom.selectResolution.value, 10) || 480;
        savePatch({ mode, preferredHeight });
      });
    });

    dom.selectResolution.addEventListener('change', () => {
      const h = parseInt(dom.selectResolution.value, 10) || 480;
      const mode = settings.mode === MODES.AUTO ? MODES.CAP : settings.mode;
      savePatch({ mode, preferredHeight: h });
    });

    [dom.switchSeamless, dom.switchZeroWaste, dom.switchInstant].forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) savePatch({ switchStyle: radio.value });
      });
    });

    dom.toggleStrict.addEventListener('change', () => {
      savePatch({ strictManifestFilter: dom.toggleStrict.checked });
    });

    dom.toggleOverlay.addEventListener('change', () => {
      savePatch({ showPlayerOverlay: dom.toggleOverlay.checked });
    });

    dom.toggleAutohide.addEventListener('change', () => {
      savePatch({ autoHideOverlay: dom.toggleAutohide.checked });
    });

    dom.toggleRemember.addEventListener('change', () => {
      savePatch({ rememberPreference: dom.toggleRemember.checked });
    });

    dom.btnResetDefaults.addEventListener('click', () => {
      savePatch(Object.assign({}, DEFAULT_SETTINGS));
      showSavedNotice('Defaults restored');
    });

    dom.btnResync.addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({
          type: MSG.BROADCAST_COMMAND,
          command: { action: 'RELOAD_STREAM' },
        });
        showSavedNotice('Re-synced');
      } catch (_) {}
    });

    dom.btnResetStats.addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({
          type: MSG.BROADCAST_COMMAND,
          command: { action: 'RESET_STATS' },
        });
        showSavedNotice('Counters reset');
        setTimeout(refreshMonitor, 350);
      } catch (_) {}
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' || !changes[STORAGE_KEY]) return;
      settings = sanitizeSettings(changes[STORAGE_KEY].newValue);
      renderSettings();
    });
  }

  async function init() {
    bindEvents();

    try {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) {
        dom.footerVersion.textContent = 'Patreon Video Quality Controller v' + manifest.version;
      }
    } catch (_) {}

    try {
      const stored = await chrome.storage.sync.get([STORAGE_KEY]);
      settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
    } catch (_) {}

    renderSettings();
    await refreshMonitor();
    setInterval(refreshMonitor, 2000);
  }

  init();
})();
