/**
 * Patreon-themed Settings Page Controller.
 * Built strictly with DOM APIs (zero innerHTML) for XSS safety.
 */
(function () {
  'use strict';

  const shared = globalThis.__PQC_SHARED__;
  if (!shared) return;

  const { STORAGE_KEY, MODES, SWITCH_STYLES, DEFAULT_SETTINGS, sanitizeSettings } = shared;

  const dom = {
    mainContent: document.getElementById('main-content'),
    saveStatus: document.getElementById('save-status'),
    toggleEnabled: document.getElementById('toggle-enabled'),
    enabledLabel: document.getElementById('enabled-label'),
    selectResolution: document.getElementById('select-resolution'),
    toggleAllowLower: document.getElementById('toggle-allow-lower'),
    switchSmooth: document.getElementById('switch-smooth'),
    switchInstant: document.getElementById('switch-instant'),
    toggleOverlay: document.getElementById('toggle-overlay'),
    toggleAutohide: document.getElementById('toggle-autohide'),
    rowAutohide: document.getElementById('row-autohide'),
    btnResetDefaults: document.getElementById('btn-reset-defaults'),
    footerVersion: document.getElementById('footer-version'),
  };

  let settings = sanitizeSettings(DEFAULT_SETTINGS);
  let saveTimer = null;

  function showSavedNotice(text) {
    dom.saveStatus.textContent = text || 'Saved';
    dom.saveStatus.classList.add('is-visible');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      dom.saveStatus.classList.remove('is-visible');
    }, 1800);
  }

  async function savePatch(patch, noticeText) {
    settings = sanitizeSettings(Object.assign({}, settings, patch));
    renderSettings();
    try {
      await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
      showSavedNotice(noticeText || 'Saved');
    } catch (_) {
      showSavedNotice('Save failed');
    }
  }

  function renderSettings() {
    dom.mainContent.classList.toggle('is-disabled', !settings.enabled);
    dom.toggleEnabled.checked = settings.enabled;
    dom.enabledLabel.textContent = settings.enabled ? 'Enabled' : 'Disabled';

    const targetRes = settings.mode === MODES.AUTO ? '0' : String(settings.preferredHeight || 480);
    if (!Array.from(dom.selectResolution.options).some((o) => o.value === targetRes)) {
      const customOpt = document.createElement('option');
      customOpt.value = targetRes;
      customOpt.textContent = targetRes + 'p';
      dom.selectResolution.appendChild(customOpt);
    }
    dom.selectResolution.value = targetRes;
    dom.toggleAllowLower.checked = settings.allowLowerQuality;

    dom.switchSmooth.checked = settings.switchStyle === SWITCH_STYLES.SMOOTH;
    dom.switchInstant.checked = settings.switchStyle === SWITCH_STYLES.INSTANT;

    dom.toggleOverlay.checked = settings.showPlayerOverlay;
    dom.toggleAutohide.checked = settings.autoHideOverlay;

    const disabled = !settings.enabled;
    dom.selectResolution.disabled = disabled;
    dom.toggleAllowLower.disabled = disabled;
    dom.switchSmooth.disabled = disabled;
    dom.switchInstant.disabled = disabled;
    dom.toggleOverlay.disabled = disabled;
    dom.toggleAutohide.disabled = disabled || !settings.showPlayerOverlay;
    dom.rowAutohide.classList.toggle('is-row-disabled', !disabled && !settings.showPlayerOverlay);
  }

  function bindEvents() {
    dom.toggleEnabled.addEventListener('change', () => {
      savePatch({ enabled: dom.toggleEnabled.checked });
    });

    dom.selectResolution.addEventListener('change', () => {
      const h = parseInt(dom.selectResolution.value, 10) || 0;
      if (h === 0) {
        savePatch({ mode: MODES.AUTO, preferredHeight: 0 });
      } else {
        const mode = settings.allowLowerQuality ? MODES.CAP : MODES.LOCK;
        savePatch({ mode, preferredHeight: h });
      }
    });

    dom.toggleAllowLower.addEventListener('change', () => {
      const allowLowerQuality = dom.toggleAllowLower.checked;
      const mode =
        settings.mode === MODES.AUTO ? MODES.AUTO : allowLowerQuality ? MODES.CAP : MODES.LOCK;
      savePatch({ allowLowerQuality, mode });
    });

    [dom.switchSmooth, dom.switchInstant].forEach((radio) => {
      radio.addEventListener('change', () => {
        if (radio.checked) savePatch({ switchStyle: radio.value });
      });
    });

    dom.toggleOverlay.addEventListener('change', () => {
      savePatch({ showPlayerOverlay: dom.toggleOverlay.checked });
    });

    dom.toggleAutohide.addEventListener('change', () => {
      savePatch({ autoHideOverlay: dom.toggleAutohide.checked });
    });

    dom.btnResetDefaults.addEventListener('click', () => {
      savePatch(Object.assign({}, DEFAULT_SETTINGS), 'Defaults restored');
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'sync' && changes[STORAGE_KEY]) {
        settings = sanitizeSettings(changes[STORAGE_KEY].newValue);
        renderSettings();
      }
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
  }

  init();
})();
