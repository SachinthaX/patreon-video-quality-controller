/**
 * Toolbar Toolbox Popup Controller.
 * Syncs live Patreon player telemetry, hard-lock / cap controls, and smooth-switch settings.
 */
(function () {
  'use strict';

  const shared = globalThis.__PQC_SHARED__;
  if (!shared) return;

  const {
    STORAGE_KEY,
    MODES,
    SWITCH_STYLES,
    DEFAULT_SETTINGS,
    MSG,
    sanitizeSettings,
    formatBitrate,
    formatBytes,
  } = shared;

  const MODE_DESCRIPTIONS = {
    [MODES.AUTO]: 'Standard adaptive streaming. Automatically adjusts quality to your connection speed.',
    [MODES.CAP]: 'Data-Saver Cap: never exceeds your chosen resolution, but can smoothly drop lower if needed.',
    [MODES.LOCK]: 'Hard-Lock: strictly pins playback to your chosen resolution (blocks auto upscaling & downscaling).',
  };

  const SWITCH_DESCRIPTIONS = {
    [SWITCH_STYLES.SEAMLESS]: 'Switches smoothly on the next ~2–4s segment boundary with zero stutter.',
    [SWITCH_STYLES.ZERO_WASTE]: 'Lets already-buffered video play out first so zero downloaded bytes are wasted.',
    [SWITCH_STYLES.INSTANT]: 'Flushes forward buffer to jump to the new quality immediately.',
  };

  const DEFAULT_GRID_HEIGHTS = [1080, 720, 540, 480, 360, 270, 1440];

  const dom = {
    app: document.getElementById('app'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    statusDot: document.getElementById('status-dot'),
    statusTitle: document.getElementById('status-title'),
    enginePill: document.getElementById('engine-pill'),
    liveRes: document.getElementById('live-res'),
    liveMeta: document.getElementById('live-meta'),
    modeBadge: document.getElementById('mode-badge'),
    modeSegmented: document.getElementById('mode-segmented'),
    modeDesc: document.getElementById('mode-desc'),
    tiersHint: document.getElementById('tiers-hint'),
    qualityGrid: document.getElementById('quality-grid'),
    switchSegmented: document.getElementById('switch-segmented'),
    switchDesc: document.getElementById('switch-desc'),
    toggleOverlay: document.getElementById('toggle-overlay'),
    toggleAutohide: document.getElementById('toggle-autohide'),
    toggleRemember: document.getElementById('toggle-remember'),
    toggleStrict: document.getElementById('toggle-strict'),
    btnReload: document.getElementById('btn-reload'),
    btnReset: document.getElementById('btn-reset'),
    statUsed: document.getElementById('stat-used'),
    statSaved: document.getElementById('stat-saved'),
    statPercent: document.getElementById('stat-percent'),
  };

  let currentTabId = null;
  let isPatreonTab = false;
  let settings = sanitizeSettings(DEFAULT_SETTINGS);
  let tabState = null;

  function formatEngineBadge(type) {
    if (type === 'hls.js') return 'HLS.js Smooth';
    if (type === 'videoRenditions') return 'Mux Renditions';
    if (type === 'videojs') return 'Video.js';
    if (type === 'manifest') return 'Manifest Guard';
    if (type === 'detecting') return 'Detecting…';
    return 'Idle';
  }

  async function saveSettingsPatch(patch) {
    settings = sanitizeSettings(Object.assign({}, settings, patch));
    render();
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
    } catch (_) {}
  }

  async function sendTabCommand(command) {
    if (typeof currentTabId !== 'number') return;
    try {
      await chrome.tabs.sendMessage(currentTabId, {
        type: MSG.SEND_TAB_COMMAND,
        command,
      });
    } catch (_) {
      // Tab may not have content script loaded yet
    }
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

    // Also ping active tab content script to force an immediate fresh telemetry push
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
      dom.tiersHint.textContent = `${detectedTiers.length} stream qualities`;
    } else {
      heights = DEFAULT_GRID_HEIGHTS.slice().sort((a, b) => b - a);
      dom.tiersHint.textContent = 'Default presets';
    }

    // Build grid items: detected/preset heights + Auto
    const items = heights.slice(0, 7).map((h) => ({
      height: h,
      tier: tierByHeight.get(h) || null,
    }));
    items.push({ height: 0, tier: null });

    dom.qualityGrid.innerHTML = '';

    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'q-btn';
      if (item.tier) btn.classList.add('is-available');

      const isSelectedAuto = item.height === 0 && settings.mode === MODES.AUTO;
      const isSelectedHeight =
        item.height > 0 &&
        settings.mode !== MODES.AUTO &&
        settings.preferredHeight === item.height;

      if (isSelectedAuto) {
        btn.classList.add('selected-auto');
      } else if (isSelectedHeight) {
        btn.classList.add(settings.mode === MODES.LOCK ? 'selected-lock' : 'selected-cap');
      }

      const label = item.height === 0 ? 'Auto' : item.height + 'p';
      const sub =
        item.height === 0
          ? 'ABR'
          : item.tier && item.tier.bandwidth
            ? formatBitrate(item.tier.bandwidth)
            : item.height >= 720
              ? 'HD'
              : item.height <= 360
                ? 'Saver'
                : 'SD';

      btn.innerHTML = `<span class="q-label">${label}</span><span class="q-sub">${sub}</span>`;

      btn.addEventListener('click', () => {
        if (item.height === 0) {
          saveSettingsPatch({ mode: MODES.AUTO, preferredHeight: 0, enabled: true });
        } else {
          // If currently in Auto, switch to Hard-Lock on direct resolution click;
          // if already in Cap or Lock, keep that enforcement mode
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
    dom.toggleOverlay.checked = settings.showPlayerOverlay;
    dom.toggleAutohide.checked = settings.autoHideOverlay;
    dom.toggleRemember.checked = settings.rememberPreference;
    dom.toggleStrict.checked = settings.strictManifestFilter;

    // Live stream status
    const active = tabState && tabState.activePlayer;
    dom.statusDot.className = 'dot';
    dom.enginePill.className = 'engine-pill';

    if (!isPatreonTab) {
      dom.statusTitle.textContent = 'Not on patreon.com';
      dom.enginePill.textContent = 'Standby';
      dom.liveRes.textContent = settings.mode === MODES.AUTO ? 'Auto' : settings.preferredHeight + 'p';
      dom.liveMeta.textContent = 'Settings will auto-apply when you open Patreon';
    } else if (!active) {
      dom.statusTitle.textContent = 'Patreon tab ready';
      dom.enginePill.textContent = 'No video yet';
      dom.liveRes.textContent = settings.mode === MODES.AUTO ? 'Auto' : settings.preferredHeight + 'p';
      dom.liveMeta.textContent = 'Play a native Patreon video to see live stream info';
    } else {
      dom.statusDot.classList.add(active.isSwitching ? 'switching' : 'live');
      dom.enginePill.textContent = formatEngineBadge(active.engineType);
      dom.enginePill.classList.add('active');

      if (active.isSwitching && active.pendingTargetHeight) {
        dom.statusTitle.textContent = `Switching smoothly → ${active.pendingTargetHeight}p…`;
      } else {
        dom.statusTitle.textContent = active.isPlaying ? 'Streaming Patreon Video' : 'Patreon Video Paused';
      }

      dom.liveRes.textContent = active.playingHeight > 0 ? `${active.playingHeight}p` : 'Loading…';
      const metaParts = [];
      if (active.videoWidth && active.videoHeight) metaParts.push(`${active.videoWidth}×${active.videoHeight}`);
      if (active.activeBitrate) metaParts.push(formatBitrate(active.activeBitrate));
      if (active.savingsPercent > 0) metaParts.push(`-${active.savingsPercent}% vs max`);
      dom.liveMeta.textContent = metaParts.join(' · ') || 'Stream detected';
    }

    // Mode segmented buttons
    dom.modeSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      const m = btn.getAttribute('data-mode');
      btn.classList.remove('active-auto', 'active-cap', 'active-lock');
      if (m === settings.mode) {
        btn.classList.add('active-' + m);
      }
    });
    dom.modeBadge.textContent =
      settings.mode === MODES.LOCK
        ? 'Hard-Locked'
        : settings.mode === MODES.CAP
          ? 'Data Saver'
          : 'Adaptive';
    dom.modeDesc.textContent = MODE_DESCRIPTIONS[settings.mode] || '';

    // Switch style segmented buttons
    dom.switchSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      const st = btn.getAttribute('data-style');
      btn.classList.toggle('active-style', st === settings.switchStyle);
    });
    dom.switchDesc.textContent = SWITCH_DESCRIPTIONS[settings.switchStyle] || '';

    // Quality grid
    renderQualityGrid();

    // Telemetry stats
    const tel = tabState && tabState.telemetry ? tabState.telemetry : null;
    const usedBytes = tel ? Math.max(tel.measuredBytes || 0, tel.estimatedBytes || 0) : 0;
    const savedBytes = tel ? tel.estimatedSavedBytes || 0 : 0;
    const pct =
      active && active.savingsPercent > 0
        ? active.savingsPercent
        : usedBytes + savedBytes > 0
          ? Math.round((savedBytes / (usedBytes + savedBytes)) * 100)
          : 0;

    dom.statUsed.textContent = formatBytes(usedBytes);
    dom.statSaved.textContent = formatBytes(savedBytes);
    dom.statPercent.textContent = pct > 0 ? `-${pct}%` : '0%';
  }

  function bindEvents() {
    dom.toggleEnabled.addEventListener('change', () => {
      saveSettingsPatch({ enabled: dom.toggleEnabled.checked });
    });

    dom.modeSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-mode');
        const nextHeight =
          mode === MODES.AUTO
            ? 0
            : settings.preferredHeight > 0
              ? settings.preferredHeight
              : 480;
        saveSettingsPatch({ mode, preferredHeight: nextHeight, enabled: true });
      });
    });

    dom.switchSegmented.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const switchStyle = btn.getAttribute('data-style');
        saveSettingsPatch({ switchStyle });
      });
    });

    dom.toggleOverlay.addEventListener('change', () => {
      saveSettingsPatch({ showPlayerOverlay: dom.toggleOverlay.checked });
    });

    dom.toggleAutohide.addEventListener('change', () => {
      saveSettingsPatch({ autoHideOverlay: dom.toggleAutohide.checked });
    });

    dom.toggleRemember.addEventListener('change', () => {
      saveSettingsPatch({ rememberPreference: dom.toggleRemember.checked });
    });

    dom.toggleStrict.addEventListener('change', () => {
      saveSettingsPatch({ strictManifestFilter: dom.toggleStrict.checked });
    });

    dom.btnReset.addEventListener('click', () => {
      sendTabCommand({ action: 'RESET_STATS' });
      if (tabState && tabState.telemetry) {
        tabState.telemetry.measuredBytes = 0;
        tabState.telemetry.estimatedBytes = 0;
        tabState.telemetry.estimatedSavedBytes = 0;
        render();
      }
    });

    dom.btnReload.addEventListener('click', () => {
      sendTabCommand({ action: 'RELOAD_STREAM' });
    });
  }

  async function init() {
    bindEvents();

    // Load saved settings immediately
    try {
      const stored = await chrome.storage.sync.get([STORAGE_KEY]);
      settings = sanitizeSettings(stored && stored[STORAGE_KEY]);
    } catch (_) {}

    // Inspect active tab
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

    // Poll live state while popup stays open so resolution & data-saved update in real time
    setInterval(refreshTabState, 1200);
  }

  init();
})();
