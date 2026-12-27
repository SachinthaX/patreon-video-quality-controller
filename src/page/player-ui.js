/**
 * Minimal YouTube-style In-Player Quality Selector Overlay (Shadow DOM isolated).
 * Built strictly with DOM APIs (zero innerHTML) for XSS safety and clean neutral styling.
 */
(function (root) {
  'use strict';

  const shared = root.__PQC_SHARED__;
  const engine = root.__PQC_ENGINE__;
  if (!shared || !engine || root.__PQC_UI_LOADED__) return;
  root.__PQC_UI_LOADED__ = true;

  const { MODES, QUALITY_PRESETS, formatBitrate } = shared;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const OVERLAY_CSS = `
    :host {
      position: absolute !important;
      inset: 0 !important;
      pointer-events: none !important;
      z-index: 2147483640 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;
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
      transition: opacity 0.18s ease;
    }

    .pqc-anchor.is-hidden {
      opacity: 0;
    }

    .pqc-anchor.is-hidden .pqc-trigger {
      pointer-events: none;
    }

    .pqc-anchor.is-visible {
      opacity: 1;
    }

    .pqc-trigger {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      height: 30px;
      padding: 0 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      border-radius: 6px;
      background: rgba(18, 18, 20, 0.86);
      color: #f4f4f5;
      font-size: 12px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.35);
      transition: background 0.14s ease, border-color 0.14s ease;
      outline: none;
    }

    .pqc-trigger:hover,
    .pqc-trigger:focus-visible {
      background: rgba(28, 28, 32, 0.96);
      border-color: rgba(255, 255, 255, 0.3);
    }

    .pqc-icon {
      width: 14px;
      height: 14px;
      flex-shrink: 0;
      opacity: 0.9;
      transition: transform 0.2s ease;
    }

    .pqc-anchor.is-open .pqc-gear {
      transform: rotate(45deg);
    }

    .pqc-spinner {
      width: 12px;
      height: 12px;
      border-radius: 50%;
      border: 1.8px solid rgba(255, 255, 255, 0.25);
      border-top-color: #ffffff;
      animation: pqc-spin 0.7s linear infinite;
      flex-shrink: 0;
    }

    @keyframes pqc-spin {
      to { transform: rotate(360deg); }
    }

    .pqc-menu {
      pointer-events: auto;
      position: absolute;
      right: 0;
      bottom: 38px;
      width: 214px;
      max-height: min(320px, calc(100vh - 130px));
      display: flex;
      flex-direction: column;
      border-radius: 8px;
      background: rgba(20, 20, 22, 0.96);
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.55);
      overflow: hidden;
      opacity: 0;
      transform: translateY(4px);
      transition: opacity 0.14s ease, transform 0.14s ease;
      visibility: hidden;
    }

    .pqc-anchor.is-open .pqc-menu {
      opacity: 1;
      transform: translateY(0);
      visibility: visible;
    }

    .pqc-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 9px 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      font-size: 12px;
    }

    .pqc-header-title {
      font-weight: 600;
      color: #f4f4f5;
    }

    .pqc-header-state {
      font-size: 11px;
      color: #a1a1aa;
      font-variant-numeric: tabular-nums;
    }

    .pqc-list {
      overflow-y: auto;
      padding: 4px 0;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
    }

    .pqc-item {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 12px;
      border: 0;
      background: transparent;
      color: #d4d4d8;
      font-size: 12.5px;
      font-weight: 400;
      cursor: pointer;
      text-align: left;
      transition: background 0.1s ease;
    }

    .pqc-item:hover,
    .pqc-item:focus-visible {
      background: rgba(255, 255, 255, 0.09);
      color: #ffffff;
      outline: none;
    }

    .pqc-item.selected {
      color: #ffffff;
      font-weight: 600;
    }

    .pqc-item-left {
      display: flex;
      align-items: center;
      gap: 8px;
    }

    .pqc-check {
      width: 14px;
      height: 14px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      color: #ffffff;
      flex-shrink: 0;
    }

    .pqc-bitrate {
      font-size: 11px;
      color: #71717a;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
    }

    .pqc-mode-bar {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 3px;
      padding: 6px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(0, 0, 0, 0.2);
    }

    .pqc-mode-btn {
      padding: 5px 4px;
      border: 1px solid transparent;
      border-radius: 5px;
      background: transparent;
      color: #a1a1aa;
      font-size: 11px;
      font-weight: 500;
      cursor: pointer;
      transition: background 0.12s ease, color 0.12s ease;
    }

    .pqc-mode-btn:hover,
    .pqc-mode-btn:focus-visible {
      background: rgba(255, 255, 255, 0.08);
      color: #ffffff;
      outline: none;
    }

    .pqc-mode-btn.active {
      background: rgba(255, 255, 255, 0.15);
      color: #ffffff;
      font-weight: 600;
    }
  `;

  function createSvg(className, viewBox, children) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    if (className) svg.setAttribute('class', className);
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const child of children) {
      const node = document.createElementNS(SVG_NS, child.tag);
      for (const [k, v] of Object.entries(child.attrs)) {
        node.setAttribute(k, v);
      }
      svg.appendChild(node);
    }
    return svg;
  }

  function createGearIcon() {
    return createSvg('pqc-icon pqc-gear', '0 0 24 24', [
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
      {
        tag: 'path',
        attrs: {
          d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 .99-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51.99H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
        },
      },
    ]);
  }

  function createLockIcon() {
    return createSvg('pqc-icon', '0 0 24 24', [
      { tag: 'rect', attrs: { x: '4', y: '11', width: '16', height: '10', rx: '2' } },
      { tag: 'path', attrs: { d: 'M8 11V7a4 4 0 0 1 8 0v4' } },
    ]);
  }

  function createCheckIcon() {
    return createSvg('pqc-icon', '0 0 24 24', [
      { tag: 'polyline', attrs: { points: '20 6 9 17 4 12' } },
    ]);
  }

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

  const overlays = new Map();

  class PlayerOverlay {
    constructor(session) {
      this.session = session;
      this.isOpen = false;
      this.isHovering = false;
      this.hideTimer = null;
      this.normalContainer = null;
      this.currentContainer = null;
      this.hoverTarget = null;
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
      this.anchorEl = document.createElement('div');
      this.anchorEl.className = 'pqc-anchor is-visible';

      this.menuEl = document.createElement('div');
      this.menuEl.className = 'pqc-menu';
      this.menuEl.setAttribute('role', 'menu');

      this.triggerBtn = document.createElement('button');
      this.triggerBtn.type = 'button';
      this.triggerBtn.className = 'pqc-trigger';
      this.triggerBtn.title = 'Video Quality (Shift+Q)';
      this.triggerBtn.setAttribute('aria-haspopup', 'menu');
      this.triggerBtn.setAttribute('aria-expanded', 'false');

      this.anchorEl.appendChild(this.menuEl);
      this.anchorEl.appendChild(this.triggerBtn);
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

      this.hoverTarget =
        this.normalContainer instanceof ShadowRoot
          ? this.normalContainer.host
          : this.normalContainer || this.session.host || this.session.video;
      if (this.hoverTarget) {
        this.hoverTarget.addEventListener('mousemove', this.onHoverShow, { passive: true });
        this.hoverTarget.addEventListener('mouseenter', this.onHoverShow, { passive: true });
        this.hoverTarget.addEventListener('mouseleave', this.onHoverLeave, { passive: true });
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
      }, 2400);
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

    handleSelectHeight(height) {
      const snap = this.session.getSnapshot();
      if (height === 0) {
        engine.setPlayerQuality(this.session, MODES.AUTO, 0, false);
      } else {
        const nextMode = snap.policyMode === MODES.CAP ? MODES.CAP : MODES.LOCK;
        engine.setPlayerQuality(this.session, nextMode, height, false);
      }
      this.setOpen(false);
    }

    handleSelectMode(mode) {
      const snap = this.session.getSnapshot();
      const height = mode === MODES.AUTO ? 0 : snap.preferredHeight || snap.playingHeight || 480;
      engine.setPlayerQuality(this.session, mode, height, false);
      this.render();
    }

    renderTrigger(snap) {
      this.triggerBtn.textContent = '';

      if (snap.isSwitching) {
        const spin = document.createElement('span');
        spin.className = 'pqc-spinner';
        this.triggerBtn.appendChild(spin);
      } else if (snap.policyMode === MODES.LOCK) {
        this.triggerBtn.appendChild(createLockIcon());
      } else {
        this.triggerBtn.appendChild(createGearIcon());
      }

      const labelSpan = document.createElement('span');
      if (snap.isSwitching && snap.pendingTargetHeight) {
        labelSpan.textContent = snap.pendingTargetHeight + 'p...';
      } else if (snap.playingHeight > 0) {
        labelSpan.textContent = snap.playingHeight + 'p';
      } else if (snap.preferredHeight > 0 && snap.policyMode !== MODES.AUTO) {
        labelSpan.textContent = snap.preferredHeight + 'p';
      } else {
        labelSpan.textContent = 'Auto';
      }
      this.triggerBtn.appendChild(labelSpan);
    }

    buildMenuItem(labelText, rightText, isSelected, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSelected ? 'pqc-item selected' : 'pqc-item';
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(isSelected));

      const left = document.createElement('span');
      left.className = 'pqc-item-left';

      const check = document.createElement('span');
      check.className = 'pqc-check';
      if (isSelected) {
        check.appendChild(createCheckIcon());
      }
      left.appendChild(check);

      const label = document.createElement('span');
      label.textContent = labelText;
      left.appendChild(label);

      const right = document.createElement('span');
      right.className = 'pqc-bitrate';
      right.textContent = rightText || '';

      btn.appendChild(left);
      btn.appendChild(right);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick();
      });
      return btn;
    }

    renderMenu(snap) {
      this.menuEl.textContent = '';

      // Header
      const header = document.createElement('div');
      header.className = 'pqc-header';
      const title = document.createElement('span');
      title.className = 'pqc-header-title';
      title.textContent = 'Quality';
      const state = document.createElement('span');
      state.className = 'pqc-header-state';
      if (snap.isSwitching && snap.pendingTargetHeight) {
        state.textContent = 'Switching to ' + snap.pendingTargetHeight + 'p';
      } else if (snap.playingHeight > 0) {
        state.textContent = snap.playingHeight + 'p';
      } else {
        state.textContent = 'Auto';
      }
      header.appendChild(title);
      header.appendChild(state);
      this.menuEl.appendChild(header);

      // Quality list
      const list = document.createElement('div');
      list.className = 'pqc-list';

      const tiers =
        snap.tiers && snap.tiers.length > 0
          ? snap.tiers
          : QUALITY_PRESETS.filter((h) => h <= 1080).map((h) => ({ height: h, bandwidth: 0 }));

      const selectedHeight = snap.policyMode === MODES.AUTO ? 0 : snap.resolvedTarget || snap.preferredHeight;

      for (const tier of tiers) {
        const isSelected = snap.policyMode !== MODES.AUTO && tier.height === selectedHeight;
        const row = this.buildMenuItem(
          tier.height + 'p',
          formatBitrate(tier.bandwidth),
          isSelected,
          () => this.handleSelectHeight(tier.height)
        );
        list.appendChild(row);
      }

      const autoLabel = snap.playingHeight > 0 ? 'Auto (' + snap.playingHeight + 'p)' : 'Auto';
      const autoRow = this.buildMenuItem(autoLabel, '', snap.policyMode === MODES.AUTO, () =>
        this.handleSelectHeight(0)
      );
      list.appendChild(autoRow);
      this.menuEl.appendChild(list);

      // Compact mode selector footer
      const modeBar = document.createElement('div');
      modeBar.className = 'pqc-mode-bar';
      modeBar.setAttribute('role', 'group');
      modeBar.setAttribute('aria-label', 'Quality mode');

      const modes = [
        { id: MODES.AUTO, label: 'Auto', title: 'Adaptive quality' },
        { id: MODES.CAP, label: 'Cap', title: 'Never exceed selected resolution' },
        { id: MODES.LOCK, label: 'Lock', title: 'Hard-lock selected resolution' },
      ];
      for (const m of modes) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = snap.policyMode === m.id ? 'pqc-mode-btn active' : 'pqc-mode-btn';
        btn.textContent = m.label;
        btn.title = m.title;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handleSelectMode(m.id);
        });
        modeBar.appendChild(btn);
      }
      this.menuEl.appendChild(modeBar);
    }

    render() {
      if (this.destroyed) return;
      if (!this.currentContainer || !this.currentContainer.isConnected) {
        this.mount();
      }
      this.updateVisibility();

      const snap = this.session.getSnapshot();
      this.renderTrigger(snap);
      if (this.isOpen) {
        this.renderMenu(snap);
      }
    }

    destroy() {
      this.destroyed = true;
      clearTimeout(this.hideTimer);
      document.removeEventListener('click', this.onDocClick, true);
      document.removeEventListener('fullscreenchange', this.onFullscreen);
      if (this.hoverTarget) {
        this.hoverTarget.removeEventListener('mousemove', this.onHoverShow);
        this.hoverTarget.removeEventListener('mouseenter', this.onHoverShow);
        this.hoverTarget.removeEventListener('mouseleave', this.onHoverLeave);
      }
      if (this.hostEl && this.hostEl.parentNode) {
        this.hostEl.parentNode.removeChild(this.hostEl);
      }
    }
  }

  function syncOverlays() {
    const activeSessions = engine.getPlayers();
    const activeIds = new Set(activeSessions.map((s) => s.id));

    for (const [id, overlay] of overlays.entries()) {
      if (!activeIds.has(id)) {
        overlay.destroy();
        overlays.delete(id);
      }
    }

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
