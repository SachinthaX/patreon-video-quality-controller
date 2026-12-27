/**
 * YouTube-style In-Player Quality Selector Overlay (Shadow DOM isolated).
 * Mounts on every detected Patreon native video player, supports Fullscreen re-parenting,
 * smooth mid-playback switching feedback, hard-lock / cap toggle, and live data-saver stats.
 */
(function (root) {
  'use strict';

  const shared = root.__PQC_SHARED__;
  const engine = root.__PQC_ENGINE__;
  if (!shared || !engine || root.__PQC_UI_LOADED__) return;
  root.__PQC_UI_LOADED__ = true;

  const {
    MODES,
    QUALITY_PRESETS,
    formatBitrate,
    formatBytes,
    getResolutionTag,
  } = shared;

  const OVERLAY_CSS = `
    :host {
      position: absolute !important;
      inset: 0 !important;
      pointer-events: none !important;
      z-index: 2147483640 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Arial, sans-serif;
      color: #f4f4f5;
      user-select: none;
      -webkit-user-select: none;
    }

    * {
      box-sizing: border-box;
    }

    .pqc-anchor {
      position: absolute;
      right: 14px;
      bottom: 74px;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      pointer-events: none;
      transition: opacity 0.2s ease, transform 0.2s ease;
    }

    .pqc-anchor.is-hidden {
      opacity: 0;
      transform: translateY(4px);
    }

    .pqc-anchor.is-hidden .pqc-trigger {
      pointer-events: none;
    }

    .pqc-anchor.is-visible {
      opacity: 1;
      transform: translateY(0);
    }

    .pqc-trigger {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 32px;
      padding: 0 11px 0 9px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 999px;
      background: rgba(15, 15, 18, 0.82);
      backdrop-filter: blur(10px);
      -webkit-backdrop-filter: blur(10px);
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
      letter-spacing: 0.01em;
      cursor: pointer;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.42);
      transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease;
      outline: none;
    }

    .pqc-trigger:hover,
    .pqc-trigger:focus-visible {
      background: rgba(24, 24, 30, 0.96);
      border-color: rgba(255, 255, 255, 0.34);
      transform: translateY(-1px);
    }

    .pqc-trigger.mode-lock {
      border-color: rgba(255, 66, 77, 0.55);
    }

    .pqc-trigger.mode-cap {
      border-color: rgba(16, 185, 129, 0.55);
    }

    .pqc-gear {
      width: 15px;
      height: 15px;
      flex-shrink: 0;
      transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
    }

    .pqc-anchor.is-open .pqc-gear {
      transform: rotate(45deg);
    }

    .pqc-spinner {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 2px solid rgba(255, 255, 255, 0.24);
      border-top-color: #ff424d;
      animation: pqc-spin 0.7s linear infinite;
      flex-shrink: 0;
    }

    @keyframes pqc-spin {
      to { transform: rotate(360deg); }
    }

    .pqc-badge {
      display: inline-flex;
      align-items: center;
      padding: 1px 5px;
      border-radius: 4px;
      font-size: 9px;
      font-weight: 700;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      line-height: 1.4;
    }

    .pqc-badge.lock {
      background: rgba(255, 66, 77, 0.24);
      color: #ff7a82;
    }

    .pqc-badge.cap {
      background: rgba(16, 185, 129, 0.22);
      color: #34d399;
    }

    .pqc-badge.auto {
      background: rgba(59, 130, 246, 0.22);
      color: #60a5fa;
    }

    .pqc-menu {
      pointer-events: auto;
      position: absolute;
      right: 0;
      bottom: 40px;
      width: 264px;
      max-height: min(370px, calc(100vh - 120px));
      display: flex;
      flex-direction: column;
      border-radius: 12px;
      background: rgba(18, 18, 22, 0.95);
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
      overflow: hidden;
      opacity: 0;
      transform: translateY(8px) scale(0.97);
      transform-origin: bottom right;
      transition: opacity 0.16s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1);
      visibility: hidden;
    }

    .pqc-anchor.is-open .pqc-menu {
      opacity: 1;
      transform: translateY(0) scale(1);
      visibility: visible;
    }

    .pqc-menu-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 13px 9px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    }

    .pqc-menu-title {
      display: flex;
      align-items: center;
      gap: 7px;
      font-size: 13px;
      font-weight: 600;
      color: #ffffff;
    }

    .pqc-live-dot {
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: #10b981;
      box-shadow: 0 0 8px rgba(16, 185, 129, 0.7);
    }

    .pqc-live-dot.switching {
      background: #f59e0b;
      box-shadow: 0 0 8px rgba(245, 158, 11, 0.7);
    }

    .pqc-stats-btn {
      background: transparent;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 6px;
      color: #a1a1aa;
      font-size: 10px;
      font-weight: 600;
      padding: 2px 7px;
      cursor: pointer;
      transition: all 0.15s ease;
    }

    .pqc-stats-btn:hover,
    .pqc-stats-btn.active {
      color: #ffffff;
      border-color: rgba(255, 255, 255, 0.32);
      background: rgba(255, 255, 255, 0.08);
    }

    .pqc-substatus {
      padding: 6px 13px;
      font-size: 11px;
      color: #a1a1aa;
      background: rgba(255, 255, 255, 0.03);
      border-bottom: 1px solid rgba(255, 255, 255, 0.06);
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }

    .pqc-substatus strong {
      color: #e4e4e7;
      font-weight: 600;
    }

    .pqc-saving-pill {
      color: #34d399;
      font-weight: 600;
      white-space: nowrap;
    }

    .pqc-list {
      overflow-y: auto;
      padding: 5px 0;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
    }

    .pqc-item {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 8px 13px;
      border: 0;
      background: transparent;
      color: #e4e4e7;
      font-size: 13px;
      font-weight: 500;
      cursor: pointer;
      text-align: left;
      transition: background 0.12s ease;
    }

    .pqc-item:hover {
      background: rgba(255, 255, 255, 0.1);
    }

    .pqc-item.selected {
      color: #ffffff;
      font-weight: 600;
      background: rgba(255, 255, 255, 0.07);
    }

    .pqc-item-left {
      display: flex;
      align-items: center;
      gap: 9px;
      min-width: 0;
    }

    .pqc-check {
      width: 14px;
      height: 14px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #ff424d;
      flex-shrink: 0;
    }

    .pqc-item.mode-cap-selected .pqc-check {
      color: #34d399;
    }

    .pqc-item.mode-auto-selected .pqc-check {
      color: #60a5fa;
    }

    .pqc-res-tag {
      font-size: 9px;
      font-weight: 700;
      padding: 1px 4px;
      border-radius: 3px;
      background: rgba(255, 255, 255, 0.11);
      color: #d4d4d8;
      letter-spacing: 0.03em;
    }

    .pqc-res-tag.hd {
      background: rgba(255, 66, 77, 0.2);
      color: #ff8088;
    }

    .pqc-res-tag.saver {
      background: rgba(16, 185, 129, 0.2);
      color: #34d399;
    }

    .pqc-bitrate {
      font-size: 11px;
      color: #9ca3af;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .pqc-mode-bar {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
      padding: 8px 10px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(0, 0, 0, 0.25);
    }

    .pqc-mode-btn {
      padding: 5px 4px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      border-radius: 7px;
      background: rgba(255, 255, 255, 0.04);
      color: #a1a1aa;
      font-size: 11px;
      font-weight: 600;
      cursor: pointer;
      transition: all 0.15s ease;
      text-align: center;
    }

    .pqc-mode-btn:hover {
      background: rgba(255, 255, 255, 0.1);
      color: #ffffff;
    }

    .pqc-mode-btn.active-auto {
      background: rgba(59, 130, 246, 0.22);
      border-color: rgba(59, 130, 246, 0.55);
      color: #93c5fd;
    }

    .pqc-mode-btn.active-cap {
      background: rgba(16, 185, 129, 0.22);
      border-color: rgba(16, 185, 129, 0.55);
      color: #6ee7b7;
    }

    .pqc-mode-btn.active-lock {
      background: rgba(255, 66, 77, 0.24);
      border-color: rgba(255, 66, 77, 0.6);
      color: #fca5a5;
    }

    .pqc-stats-drawer {
      padding: 8px 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(10, 10, 14, 0.72);
      font-size: 11px;
      color: #a1a1aa;
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 5px 10px;
    }

    .pqc-stat-row {
      display: flex;
      flex-direction: column;
      gap: 1px;
    }

    .pqc-stat-label {
      font-size: 9.5px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #71717a;
    }

    .pqc-stat-val {
      color: #f4f4f5;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }

    .pqc-stat-val.green {
      color: #34d399;
    }

    .pqc-toast {
      position: absolute;
      top: 14px;
      right: 14px;
      padding: 6px 11px;
      border-radius: 8px;
      background: rgba(15, 15, 18, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.45);
      opacity: 0;
      transform: translateY(-6px);
      transition: opacity 0.2s ease, transform 0.2s ease;
      pointer-events: none;
    }

    .pqc-toast.show {
      opacity: 1;
      transform: translateY(0);
    }
  `;

  const GEAR_SVG = `
    <svg class="pqc-gear" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="3"></circle>
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
    </svg>
  `;

  const CHECK_SVG = `
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <polyline points="20 6 9 17 4 12"></polyline>
    </svg>
  `;

  let sharedStyleSheet = null;
  function attachStyles(shadowRoot) {
    try {
      if (typeof CSSStyleSheet !== 'undefined' && 'adoptedStyleSheets' in shadowRoot) {
        if (!sharedStyleSheet) {
          sharedStyleSheet = new CSSStyleSheet();
          sharedStyleSheet.replaceSync(OVERLAY_CSS);
        }
        shadowRoot.adoptedStyleSheets = [sharedStyleSheet];
        return;
      }
    } catch (_) {}
    const styleEl = document.createElement('style');
    styleEl.textContent = OVERLAY_CSS;
    shadowRoot.appendChild(styleEl);
  }

  function findMountContainer(session) {
    const host = session.host || session.video;
    if (!host) return null;

    // If host is a Shadow DOM custom element (like <mux-player> / <media-controller>),
    // check whether its light-DOM parent tightly wraps the player; if parent is taller
    // (e.g. contains post captions), mount directly inside host.shadowRoot so the overlay
    // aligns strictly to the video rectangle and stays visible in fullscreen.
    if (host.shadowRoot) {
      const parent = host.parentElement;
      if (parent) {
        try {
          const hr = host.getBoundingClientRect();
          const pr = parent.getBoundingClientRect();
          if (hr.height > 0 && Math.abs(pr.height - hr.height) <= 24 && Math.abs(pr.width - hr.width) <= 24) {
            return parent;
          }
        } catch (_) {}
      }
      return host.shadowRoot;
    }
    if (host === session.video && session.video.parentElement) {
      return session.video.parentElement;
    }
    return host;
  }

  function formatEngineLabel(type) {
    if (type === 'hls.js') return 'HLS.js Smooth';
    if (type === 'videoRenditions') return 'Mux Renditions';
    if (type === 'videojs') return 'Video.js VHS';
    if (type === 'manifest') return 'Manifest Guard';
    return 'Detecting…';
  }

  const overlays = new Map(); // session.id -> PlayerOverlay

  class PlayerOverlay {
    constructor(session) {
      this.session = session;
      this.isOpen = false;
      this.showStats = engine.getSettings().showStatsBar;
      this.isHovering = false;
      this.hideTimer = null;
      this.toastTimer = null;
      this.normalContainer = null;
      this.currentContainer = null;
      this.destroyed = false;

      this.hostEl = document.createElement('div');
      this.hostEl.className = 'pqc-overlay-host';
      this.hostEl.setAttribute('data-pqc-player', session.id);

      this.shadow = this.hostEl.attachShadow({ mode: 'open' });
      attachStyles(this.shadow);

      this.buildDom();
      this.mount();
      this.bindInteraction();
      this.render();
    }

    buildDom() {
      this.toastEl = document.createElement('div');
      this.toastEl.className = 'pqc-toast';

      this.anchorEl = document.createElement('div');
      this.anchorEl.className = 'pqc-anchor is-visible';

      this.menuEl = document.createElement('div');
      this.menuEl.className = 'pqc-menu';
      this.menuEl.setAttribute('role', 'menu');

      this.triggerBtn = document.createElement('button');
      this.triggerBtn.type = 'button';
      this.triggerBtn.className = 'pqc-trigger';
      this.triggerBtn.title = 'Patreon Video Quality (Shift+Q)';
      this.triggerBtn.setAttribute('aria-haspopup', 'menu');
      this.triggerBtn.setAttribute('aria-expanded', 'false');

      this.anchorEl.appendChild(this.menuEl);
      this.anchorEl.appendChild(this.triggerBtn);

      this.shadow.appendChild(this.toastEl);
      this.shadow.appendChild(this.anchorEl);
    }

    ensurePositioned(container) {
      if (!container) return;
      const targetEl = container instanceof ShadowRoot ? container.host : container;
      if (!targetEl) return;
      try {
        const computed = root.getComputedStyle(targetEl);
        if (computed && computed.position === 'static') {
          targetEl.style.position = 'relative';
        }
      } catch (_) {}
    }

    mount() {
      const container = findMountContainer(this.session);
      if (!container || !container.isConnected) return;
      this.normalContainer = container;
      this.mountInto(container);
    }

    mountInto(target) {
      if (!target || target === this.currentContainer) return;
      this.ensurePositioned(target);
      try {
        target.appendChild(this.hostEl);
        this.currentContainer = target;
      } catch (_) {}
    }

    syncFullscreenMount() {
      const fsEl = document.fullscreenElement;
      if (fsEl) {
        const containsVideo =
          fsEl === this.session.host ||
          fsEl === this.session.video ||
          (fsEl.contains && fsEl.contains(this.session.host)) ||
          (fsEl.shadowRoot && fsEl.shadowRoot.contains(this.session.video));

        if (containsVideo) {
          const target = fsEl.shadowRoot ? fsEl.shadowRoot : fsEl;
          this.mountInto(target);
          return;
        }
      }
      if (this.normalContainer && this.normalContainer.isConnected) {
        this.mountInto(this.normalContainer);
      }
    }

    bindInteraction() {
      // Prevent click propagation to Patreon's video click-to-pause handler
      const stopProp = (e) => e.stopPropagation();
      this.triggerBtn.addEventListener('pointerdown', stopProp);
      this.menuEl.addEventListener('pointerdown', stopProp);
      this.menuEl.addEventListener('click', stopProp);

      this.triggerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleMenu();
      });

      this.onDocClick = (e) => {
        if (!this.isOpen) return;
        const path = e.composedPath ? e.composedPath() : [];
        if (!path.includes(this.hostEl)) {
          this.setOpen(false);
        }
      };
      document.addEventListener('click', this.onDocClick, true);

      this.onHoverShow = () => {
        this.isHovering = true;
        this.revealTemporarily();
      };
      this.onHoverLeave = () => {
        this.isHovering = false;
        this.scheduleAutoHide();
      };

      const hoverTarget =
        this.normalContainer instanceof ShadowRoot
          ? this.normalContainer.host
          : this.normalContainer || this.session.host || this.session.video;
      if (hoverTarget) {
        hoverTarget.addEventListener('mousemove', this.onHoverShow, { passive: true });
        hoverTarget.addEventListener('mouseenter', this.onHoverShow, { passive: true });
        hoverTarget.addEventListener('mouseleave', this.onHoverLeave, { passive: true });
      }
      this.anchorEl.addEventListener('mouseenter', () => {
        this.isHovering = true;
        clearTimeout(this.hideTimer);
        this.updateVisibility();
      });
      this.anchorEl.addEventListener('mouseleave', () => {
        this.isHovering = false;
        this.scheduleAutoHide();
      });

      this.onFullscreen = () => this.syncFullscreenMount();
      document.addEventListener('fullscreenchange', this.onFullscreen);

      this.scheduleAutoHide();
    }

    revealTemporarily() {
      clearTimeout(this.hideTimer);
      this.anchorEl.classList.add('is-visible');
      this.anchorEl.classList.remove('is-hidden');
      this.scheduleAutoHide();
    }

    scheduleAutoHide() {
      clearTimeout(this.hideTimer);
      const cfg = engine.getSettings();
      if (!cfg.autoHideOverlay || this.isOpen) {
        this.anchorEl.classList.add('is-visible');
        this.anchorEl.classList.remove('is-hidden');
        return;
      }
      this.hideTimer = setTimeout(() => {
        if (!this.isOpen && !this.isHovering && this.session.video && !this.session.video.paused) {
          this.anchorEl.classList.remove('is-visible');
          this.anchorEl.classList.add('is-hidden');
        }
      }, 2600);
    }

    updateVisibility() {
      const cfg = engine.getSettings();
      const rect = this.session.video ? this.session.video.getBoundingClientRect() : null;
      const tooSmall = rect && (rect.width < 200 || rect.height < 110);

      if (!cfg.enabled || !cfg.showPlayerOverlay || tooSmall) {
        this.hostEl.style.display = 'none';
        return;
      }
      this.hostEl.style.display = 'block';

      if (!cfg.autoHideOverlay || this.isOpen || this.isHovering || (this.session.video && this.session.video.paused)) {
        this.anchorEl.classList.add('is-visible');
        this.anchorEl.classList.remove('is-hidden');
      }
    }

    setOpen(open) {
      this.isOpen = Boolean(open);
      this.anchorEl.classList.toggle('is-open', this.isOpen);
      this.triggerBtn.setAttribute('aria-expanded', String(this.isOpen));
      if (this.isOpen) {
        this.revealTemporarily();
        this.render();
      } else {
        this.scheduleAutoHide();
      }
    }

    toggleMenu() {
      this.setOpen(!this.isOpen);
    }

    showToast(text) {
      this.toastEl.textContent = text;
      this.toastEl.classList.add('show');
      clearTimeout(this.toastTimer);
      this.toastTimer = setTimeout(() => {
        this.toastEl.classList.remove('show');
      }, 2100);
    }

    handleSelectHeight(height) {
      const snap = this.session.getSnapshot();
      if (height === 0) {
        engine.setPlayerQuality(this.session, MODES.AUTO, 0, false);
        this.showToast('Quality: Auto');
      } else {
        // Keep CAP if user is in Cap mode; otherwise Hard-Lock the chosen resolution
        const nextMode = snap.policyMode === MODES.CAP ? MODES.CAP : MODES.LOCK;
        engine.setPlayerQuality(this.session, nextMode, height, false);
        this.showToast(
          nextMode === MODES.CAP
            ? `Data Saver Cap: Max ${height}p`
            : `Hard-Locked: ${height}p`
        );
      }
      this.setOpen(false);
    }

    handleSelectMode(mode) {
      const snap = this.session.getSnapshot();
      let height = snap.preferredHeight || snap.playingHeight || 480;
      if (mode === MODES.AUTO) {
        height = 0;
      }
      engine.setPlayerQuality(this.session, mode, height, false);
      const label =
        mode === MODES.LOCK
          ? `Hard-Lock ${height}p`
          : mode === MODES.CAP
            ? `Max Cap ${height}p`
            : 'Auto (Adaptive)';
      this.showToast(`Mode: ${label}`);
      this.render();
    }

    render() {
      if (this.destroyed) return;
      if (!this.currentContainer || !this.currentContainer.isConnected) {
        this.mount();
      }
      this.updateVisibility();

      const snap = this.session.getSnapshot();
      const cfg = engine.getSettings();
      const stats = engine.getTelemetry();

      // ---- 1. Trigger Button ----
      this.triggerBtn.classList.remove('mode-lock', 'mode-cap', 'mode-auto');
      this.triggerBtn.classList.add('mode-' + snap.policyMode);

      const mainLabel = snap.isSwitching && snap.pendingTargetHeight
        ? `${snap.pendingTargetHeight}p…`
        : snap.playingHeight > 0
          ? `${snap.playingHeight}p`
          : snap.preferredHeight > 0 && snap.policyMode !== MODES.AUTO
            ? `${snap.preferredHeight}p`
            : 'Auto';

      const badgeText =
        snap.policyMode === MODES.LOCK
          ? 'LOCK'
          : snap.policyMode === MODES.CAP
            ? 'CAP'
            : 'AUTO';

      this.triggerBtn.innerHTML = `
        ${snap.isSwitching ? '<span class="pqc-spinner"></span>' : GEAR_SVG}
        <span>${mainLabel}</span>
        <span class="pqc-badge ${snap.policyMode}">${badgeText}</span>
      `;

      // Only rebuild full menu DOM when menu is open (keeps playback 100% lightweight)
      if (!this.isOpen) return;

      // ---- 2. Menu Header + Live Status ----
      const tiers =
        snap.tiers && snap.tiers.length > 0
          ? snap.tiers
          : QUALITY_PRESETS.filter((h) => h <= 1080).map((h) => ({ height: h, bandwidth: 0 }));

      const playingText = snap.isSwitching && snap.pendingTargetHeight
        ? `Switching smoothly → ${snap.pendingTargetHeight}p…`
        : snap.playingHeight > 0
          ? `Playing ${snap.playingHeight}p${snap.activeBitrate ? ' · ' + formatBitrate(snap.activeBitrate) : ''}`
          : 'Waiting for stream…';

      const savingBadge =
        snap.savingsPercent > 0
          ? `<span class="pqc-saving-pill">-${snap.savingsPercent}% data</span>`
          : '';

      const selectedHeight = snap.policyMode === MODES.AUTO ? 0 : snap.resolvedTarget || snap.preferredHeight;

      const listItemsHtml = tiers
        .map((tier) => {
          const isSelected = snap.policyMode !== MODES.AUTO && tier.height === selectedHeight;
          const tag = getResolutionTag(tier.height);
          const tagClass = tier.height >= 720 ? 'hd' : tier.height <= 360 ? 'saver' : '';
          const br = formatBitrate(tier.bandwidth);
          const modeSelClass = isSelected ? `selected mode-${snap.policyMode}-selected` : '';
          return `
            <button type="button" class="pqc-item ${modeSelClass}" data-height="${tier.height}" role="menuitemradio" aria-checked="${isSelected}">
              <span class="pqc-item-left">
                <span class="pqc-check">${isSelected ? CHECK_SVG : ''}</span>
                <span>${tier.height}p</span>
                ${tag ? `<span class="pqc-res-tag ${tagClass}">${tag}</span>` : ''}
              </span>
              <span class="pqc-bitrate">${br}</span>
            </button>
          `;
        })
        .join('');

      const isAutoSelected = snap.policyMode === MODES.AUTO;
      const autoSub = snap.playingHeight > 0 ? ` (${snap.playingHeight}p)` : '';
      const autoRowHtml = `
        <button type="button" class="pqc-item ${isAutoSelected ? 'selected mode-auto-selected' : ''}" data-height="0" role="menuitemradio" aria-checked="${isAutoSelected}">
          <span class="pqc-item-left">
            <span class="pqc-check">${isAutoSelected ? CHECK_SVG : ''}</span>
            <span>Auto${autoSub}</span>
          </span>
          <span class="pqc-bitrate">Adaptive</span>
        </button>
      `;

      const statsDrawerHtml = this.showStats
        ? `
          <div class="pqc-stats-drawer">
            <div class="pqc-stat-row">
              <span class="pqc-stat-label">Frame</span>
              <span class="pqc-stat-val">${snap.videoWidth && snap.videoHeight ? snap.videoWidth + '×' + snap.videoHeight : '—'}</span>
            </div>
            <div class="pqc-stat-row">
              <span class="pqc-stat-label">Engine</span>
              <span class="pqc-stat-val">${formatEngineLabel(snap.engineType)}</span>
            </div>
            <div class="pqc-stat-row">
              <span class="pqc-stat-label">Switch Mode</span>
              <span class="pqc-stat-val">${cfg.switchStyle}</span>
            </div>
            <div class="pqc-stat-row">
              <span class="pqc-stat-label">Est. Saved</span>
              <span class="pqc-stat-val green">${formatBytes(stats.estimatedSavedBytes)}</span>
            </div>
          </div>
        `
        : '';

      this.menuEl.innerHTML = `
        <div class="pqc-menu-header">
          <span class="pqc-menu-title">
            <span class="pqc-live-dot ${snap.isSwitching ? 'switching' : ''}"></span>
            Quality
          </span>
          <button type="button" class="pqc-stats-btn ${this.showStats ? 'active' : ''}" data-action="toggle-stats">Stats</button>
        </div>
        <div class="pqc-substatus">
          <strong>${playingText}</strong>
          ${savingBadge}
        </div>
        <div class="pqc-list">
          ${listItemsHtml}
          ${autoRowHtml}
        </div>
        ${statsDrawerHtml}
        <div class="pqc-mode-bar" role="group" aria-label="Quality enforcement mode">
          <button type="button" class="pqc-mode-btn ${snap.policyMode === MODES.AUTO ? 'active-auto' : ''}" data-mode="${MODES.AUTO}" title="Adaptive bitrate">Auto</button>
          <button type="button" class="pqc-mode-btn ${snap.policyMode === MODES.CAP ? 'active-cap' : ''}" data-mode="${MODES.CAP}" title="Never exceed chosen resolution (Data Saver)">Max Cap</button>
          <button type="button" class="pqc-mode-btn ${snap.policyMode === MODES.LOCK ? 'active-lock' : ''}" data-mode="${MODES.LOCK}" title="Strictly lock to chosen resolution">Hard Lock</button>
        </div>
      `;

      // Bind menu clicks
      this.menuEl.querySelectorAll('.pqc-item').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const h = parseInt(btn.getAttribute('data-height'), 10);
          if (Number.isFinite(h)) this.handleSelectHeight(h);
        });
      });

      this.menuEl.querySelectorAll('.pqc-mode-btn').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const mode = btn.getAttribute('data-mode');
          if (mode) this.handleSelectMode(mode);
        });
      });

      const statsBtn = this.menuEl.querySelector('[data-action="toggle-stats"]');
      if (statsBtn) {
        statsBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.showStats = !this.showStats;
          this.render();
        });
      }
    }

    destroy() {
      this.destroyed = true;
      clearTimeout(this.hideTimer);
      clearTimeout(this.toastTimer);
      document.removeEventListener('click', this.onDocClick, true);
      document.removeEventListener('fullscreenchange', this.onFullscreen);
      if (this.hostEl && this.hostEl.parentNode) {
        this.hostEl.parentNode.removeChild(this.hostEl);
      }
    }
  }

  function syncOverlays() {
    const activeSessions = engine.getPlayers();
    const activeIds = new Set(activeSessions.map((s) => s.id));

    // Remove stale overlays
    for (const [id, overlay] of overlays.entries()) {
      if (!activeIds.has(id)) {
        overlay.destroy();
        overlays.delete(id);
      }
    }

    // Create or update overlays
    for (const session of activeSessions) {
      let overlay = overlays.get(session.id);
      if (!overlay) {
        overlay = new PlayerOverlay(session);
        overlays.set(session.id, overlay);
      } else {
        overlay.render();
      }
    }
  }

  // Keyboard shortcuts: Shift+Q toggles quality menu on active player; Escape closes menus
  document.addEventListener('keydown', (e) => {
    const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : '';
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;

    if (e.key === 'Escape') {
      for (const overlay of overlays.values()) {
        if (overlay.isOpen) overlay.setOpen(false);
      }
      return;
    }

    if (e.shiftKey && (e.key === 'Q' || e.key === 'q')) {
      const players = engine.getPlayers();
      const targetSession = players.find((s) => s.video && !s.video.paused) || players[0];
      if (targetSession) {
        const overlay = overlays.get(targetSession.id);
        if (overlay) {
          e.preventDefault();
          overlay.toggleMenu();
        }
      }
    }
  });

  engine.subscribe(() => {
    syncOverlays();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncOverlays);
  } else {
    syncOverlays();
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
