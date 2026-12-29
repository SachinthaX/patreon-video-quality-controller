/**
 * Native Patreon-styled In-Player Quality Selector Overlay (Shadow DOM isolated).
 * Built strictly with DOM APIs (zero innerHTML) for XSS safety.
 */
(function (root) {
  'use strict';

  const shared = root.__PQC_SHARED__;
  const engine = root.__PQC_ENGINE__;
  if (!shared || !engine || root.__PQC_UI_LOADED__) return;
  root.__PQC_UI_LOADED__ = true;

  const { MODES, QUALITY_PRESETS, formatQualityLabel, resolveDisplayQuality } = shared;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const OVERLAY_CSS = `
    :host {
      position: absolute !important;
      inset: 0 !important;
      pointer-events: none !important;
      z-index: 2147483640 !important;
      font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      color: #ffffff;
      -webkit-font-smoothing: antialiased;
      user-select: none;
      -webkit-user-select: none;
    }

    * {
      box-sizing: border-box;
    }

    .pqc-anchor {
      position: absolute;
      right: 14px;
      bottom: var(--pqc-bottom, 72px);
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      pointer-events: none;
      transition: opacity 0.18s ease;
    }

    .pqc-anchor.is-compact {
      right: 10px;
    }

    .pqc-anchor.is-compact .pqc-trigger {
      height: 26px;
      padding: 0 8px 0 9px;
      gap: 5px;
      font-size: 11.5px;
    }

    .pqc-anchor.is-compact .pqc-icon-slot {
      width: 13px;
      height: 13px;
    }

    .pqc-anchor.is-compact .pqc-icon {
      width: 13px;
      height: 13px;
    }

    .pqc-anchor.is-compact .pqc-menu {
      bottom: 34px;
      width: 168px;
    }

    .pqc-anchor.is-synced {
      transition: none;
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
      justify-content: flex-end;
      gap: 6px;
      height: 30px;
      padding: 0 10px 0 11px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      border-radius: 9999px;
      background: rgba(0, 0, 0, 0.72);
      color: #ffffff;
      font-size: 12px;
      font-weight: 600;
      line-height: 1;
      font-variant-numeric: tabular-nums;
      white-space: nowrap;
      cursor: pointer;
      transition: background 0.14s ease, border-color 0.14s ease;
      outline: none;
    }

    .pqc-trigger:hover,
    .pqc-trigger:focus-visible,
    .pqc-anchor.is-open .pqc-trigger {
      background: rgba(20, 20, 20, 0.94);
      border-color: rgba(255, 255, 255, 0.36);
    }

    .pqc-trigger:active {
      background: rgba(32, 32, 32, 0.96);
    }

    .pqc-trigger-label {
      display: inline-block;
      line-height: 1;
    }

    .pqc-icon-slot {
      position: relative;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 14px;
      height: 14px;
      flex-shrink: 0;
    }

    .pqc-icon {
      width: 14px;
      height: 14px;
      display: block;
      flex-shrink: 0;
    }

    .pqc-icon-slot .pqc-icon {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      transform-origin: 50% 50%;
    }

    .pqc-gear {
      visibility: visible;
    }

    .pqc-spinner-svg {
      visibility: hidden;
      animation: pqc-spin 0.75s linear infinite;
      animation-play-state: paused;
    }

    .pqc-trigger.is-switching .pqc-gear {
      visibility: hidden;
    }

    .pqc-trigger.is-switching .pqc-spinner-svg {
      visibility: visible;
      animation-play-state: running;
    }

    @keyframes pqc-spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    .pqc-menu {
      pointer-events: none;
      position: absolute;
      right: 0;
      bottom: 38px;
      width: 184px;
      max-height: min(var(--pqc-menu-max-h, 320px), calc(100vh - 130px));
      display: flex;
      flex-direction: column;
      border-radius: 12px;
      background: #141414;
      border: 1px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
      overflow: hidden;
      contain: layout style;
      opacity: 0;
      transition: opacity 0.12s ease, visibility 0s linear 0.12s;
      visibility: hidden;
    }

    .pqc-anchor.is-open .pqc-menu {
      pointer-events: auto;
      opacity: 1;
      transition: opacity 0.12s ease, visibility 0s linear 0s;
      visibility: visible;
    }

    .pqc-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 10px 14px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.1);
      font-size: 12.5px;
      white-space: nowrap;
    }

    .pqc-header-title {
      font-weight: 700;
      color: #ffffff;
      flex-shrink: 0;
    }

    .pqc-header-state {
      font-size: 11.5px;
      color: #a3a3a3;
      font-variant-numeric: tabular-nums;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .pqc-list {
      overflow-y: auto;
      padding: 6px;
      display: flex;
      flex-direction: column;
      gap: 2px;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, 0.2) transparent;
    }

    .pqc-item {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 7px 9px;
      border: 0;
      border-radius: 8px;
      background: transparent;
      color: #e5e5e5;
      font-size: 13px;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      text-align: left;
      transition: background 0.1s ease, color 0.1s ease;
    }

    .pqc-item:hover,
    .pqc-item:focus-visible {
      background: rgba(255, 255, 255, 0.1);
      color: #ffffff;
      outline: none;
    }

    .pqc-item:active {
      background: rgba(255, 255, 255, 0.16);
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

    @media (prefers-reduced-motion: reduce) {
      .pqc-anchor,
      .pqc-trigger,
      .pqc-menu,
      .pqc-item {
        transition-duration: 0.01ms !important;
        transition-delay: 0s !important;
      }
    }
  `;

  function createSvg(className, viewBox, children) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    if (className) svg.setAttribute('class', className);
    svg.setAttribute('viewBox', viewBox);
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('shape-rendering', 'geometricPrecision');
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
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'pqc-icon pqc-gear');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('stroke', 'none');
    svg.setAttribute('shape-rendering', 'geometricPrecision');
    svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute(
      'd',
      'M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58a.49.49 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96a7.04 7.04 0 0 0-1.62-.94l-.36-2.54a.48.48 0 0 0-.48-.41h-3.84a.48.48 0 0 0-.48.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.74 8.87a.48.48 0 0 0 .12.61l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.49.49 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.37 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.48-.41l.36-2.54c.59-.24 1.13-.57 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.49.49 0 0 0-.12-.61l-2.03-1.58zM12 15.6A3.6 3.6 0 1 1 12 8.4a3.6 3.6 0 0 1 0 7.2z'
    );
    svg.appendChild(path);
    return svg;
  }

  function createSpinnerIcon() {
    const svg = createSvg('pqc-icon pqc-spinner-svg', '0 0 24 24', [
      { tag: 'circle', attrs: { cx: '12', cy: '12', r: '9', 'stroke-opacity': '0.25' } },
      { tag: 'path', attrs: { d: 'M12 3a9 9 0 0 1 9 9' } },
    ]);
    svg.setAttribute('stroke-width', '2.2');
    svg.setAttribute('shape-rendering', 'geometricPrecision');
    return svg;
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
          if (
            hr.height > 0 &&
            Math.abs(pr.height - hr.height) <= 24 &&
            Math.abs(pr.width - hr.width) <= 24
          ) {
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
      this.isHoveringAnchor = false;
      this.hideTimer = null;
      this.syncRafId = null;
      this.syncUntil = 0;
      this.normalContainer = null;
      this.currentContainer = null;
      this.hoverTarget = null;
      this.nativeBar = null;
      this.nativeBarObs = null;
      this.hostChildObs = null;
      this.resizeObs = null;
      this.observedHost = null;
      this.videoSize = null;
      this.nativeBarClearance = 0;
      this.isCompact = false;
      this.lastTriggerKey = '';
      this.lastMenuKey = '';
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
      this.triggerBtn.title = 'Video quality (Shift+Q)';
      this.triggerBtn.setAttribute('aria-haspopup', 'menu');
      this.triggerBtn.setAttribute('aria-expanded', 'false');

      this.triggerLabelEl = document.createElement('span');
      this.triggerLabelEl.className = 'pqc-trigger-label';

      this.iconSlotEl = document.createElement('span');
      this.iconSlotEl.className = 'pqc-icon-slot';
      this.iconSlotEl.setAttribute('aria-hidden', 'true');
      this.iconSlotEl.appendChild(createGearIcon());
      this.iconSlotEl.appendChild(createSpinnerIcon());

      this.triggerBtn.appendChild(this.triggerLabelEl);
      this.triggerBtn.appendChild(this.iconSlotEl);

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
      const containerChanged = container !== this.normalContainer;
      this.normalContainer = container;
      this.mountInto(container);
      if (containerChanged && this.onHoverShow) {
        this.bindHoverTarget();
        this.attachNativeControlsSync();
      }
    }

    bindHoverTarget() {
      const nextTarget =
        this.normalContainer instanceof ShadowRoot
          ? this.normalContainer.host
          : this.normalContainer || this.session.host || this.session.video;
      if (nextTarget === this.hoverTarget) return;
      if (this.hoverTarget) {
        this.hoverTarget.removeEventListener('mousemove', this.onHoverShow);
        this.hoverTarget.removeEventListener('mouseenter', this.onHoverShow);
        this.hoverTarget.removeEventListener('mouseleave', this.onHoverLeave);
      }
      this.hoverTarget = nextTarget;
      if (this.hoverTarget) {
        this.hoverTarget.addEventListener('mousemove', this.onHoverShow, { passive: true });
        this.hoverTarget.addEventListener('mouseenter', this.onHoverShow, { passive: true });
        this.hoverTarget.addEventListener('mouseleave', this.onHoverLeave, { passive: true });
      }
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
      this.videoSize = null;
      this.nativeBarClearance = 0;
      const fsEl = document.fullscreenElement;
      if (fsEl) {
        const containsVideo =
          fsEl === this.session.host ||
          fsEl === this.session.video ||
          (fsEl.contains && fsEl.contains(this.session.host)) ||
          (fsEl.shadowRoot && fsEl.shadowRoot.contains(this.session.video));

        if (containsVideo) {
          this.mountInto(fsEl.shadowRoot ? fsEl.shadowRoot : fsEl);
          this.measureNativeBarClearance();
          this.updateVisibility();
          return;
        }
      }
      if (this.normalContainer && this.normalContainer.isConnected) {
        this.mountInto(this.normalContainer);
        this.measureNativeBarClearance();
        this.updateVisibility();
      }
    }

    bindInteraction() {
      const stopProp = (e) => e.stopPropagation();
      const stopDblClick = (e) => {
        e.preventDefault();
        e.stopPropagation();
      };
      this.triggerBtn.addEventListener('pointerdown', stopProp);
      this.triggerBtn.addEventListener('dblclick', stopDblClick);
      this.menuEl.addEventListener('pointerdown', stopProp);
      this.menuEl.addEventListener('click', stopProp);
      this.menuEl.addEventListener('dblclick', stopDblClick);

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
        if (this.nativeBar) {
          this.startNativeFadeSync(420);
        } else {
          this.revealTemporarily();
        }
      };
      this.onHoverLeave = () => {
        this.isHovering = false;
        if (this.nativeBar) {
          this.startNativeFadeSync(420);
        } else {
          this.scheduleAutoHide();
        }
      };

      this.bindHoverTarget();

      this.anchorEl.addEventListener('mouseenter', () => {
        this.isHovering = true;
        this.isHoveringAnchor = true;
        clearTimeout(this.hideTimer);
        this.updateVisibility();
      });
      this.anchorEl.addEventListener('mouseleave', () => {
        this.isHovering = false;
        this.isHoveringAnchor = false;
        if (this.nativeBar) {
          this.startNativeFadeSync(420);
        } else {
          this.scheduleAutoHide();
        }
      });

      this.onFullscreen = () => this.syncFullscreenMount();
      document.addEventListener('fullscreenchange', this.onFullscreen);

      this.onNativeBarTransition = () => this.startNativeFadeSync(420);
      this.attachResizeObserver();
      this.attachNativeControlsSync();
      this.scheduleAutoHide();
    }

    attachResizeObserver() {
      if (typeof ResizeObserver !== 'function' || this.resizeObs) return;
      try {
        this.resizeObs = new ResizeObserver((entries) => {
          if (this.destroyed) return;
          let needsVisibilityUpdate = false;
          let needsBarMeasure = false;
          for (const entry of entries) {
            if (entry.target === this.session.video) {
              const cr = entry.contentRect;
              this.videoSize = {
                width: Math.round(cr.width),
                height: Math.round(cr.height),
              };
              needsVisibilityUpdate = true;
            } else if (entry.target === this.nativeBar) {
              needsBarMeasure = true;
            }
          }
          if (needsBarMeasure) {
            this.measureNativeBarClearance();
            needsVisibilityUpdate = true;
          }
          if (needsVisibilityUpdate) {
            this.updateVisibility();
          }
        });
        if (this.session.video) {
          this.resizeObs.observe(this.session.video);
        }
      } catch (_) {}
    }

    measureNativeBarClearance() {
      if (!this.nativeBar || !this.nativeBar.isConnected) {
        this.nativeBarClearance = 0;
        return;
      }
      try {
        const barRect = this.nativeBar.getBoundingClientRect();
        const hostRect = this.hostEl.getBoundingClientRect();
        if (
          hostRect.height > 0 &&
          barRect.height > 20 &&
          barRect.height <= 110 &&
          barRect.top >= hostRect.top &&
          barRect.bottom <= hostRect.bottom + 8
        ) {
          const clearance = Math.round(hostRect.bottom - barRect.top + 10);
          this.nativeBarClearance = Math.max(48, Math.min(108, clearance));
        }
      } catch (_) {}
    }

    findNativeControlsBar() {
      const scope = this.session.host || this.normalContainer;
      if (!scope || !scope.querySelector) return null;
      try {
        return scope.querySelector(
          '.controls-container, [class*="controlsContainer"], [class*="controlsLayer"], [data-tag*="controls"], [aria-label*="video controls" i]'
        );
      } catch (_) {
        return null;
      }
    }

    detachNativeBarListeners() {
      if (this.nativeBarObs) {
        this.nativeBarObs.disconnect();
        this.nativeBarObs = null;
      }
      if (this.nativeBar) {
        if (this.resizeObs) {
          try {
            this.resizeObs.unobserve(this.nativeBar);
          } catch (_) {}
        }
        this.nativeBar.removeEventListener('transitionrun', this.onNativeBarTransition);
        this.nativeBar.removeEventListener('transitionstart', this.onNativeBarTransition);
        this.nativeBar.removeEventListener('transitionend', this.onNativeBarTransition);
        this.nativeBar.removeEventListener('transitioncancel', this.onNativeBarTransition);
        this.nativeBar = null;
      }
      this.nativeBarClearance = 0;
    }

    attachNativeControlsSync() {
      const host = this.session.host;
      if (host && host !== this.observedHost) {
        if (this.hostChildObs) {
          this.hostChildObs.disconnect();
          this.hostChildObs = null;
        }
        this.observedHost = host;
        try {
          this.hostChildObs = new MutationObserver((mutations) => {
            let relevant = false;
            for (const m of mutations) {
              if (m.target === this.hostEl) continue;
              const onlySelf =
                m.addedNodes.length === 1 &&
                m.addedNodes[0] === this.hostEl &&
                m.removedNodes.length === 0;
              if (!onlySelf) {
                relevant = true;
                break;
              }
            }
            if (!relevant) return;
            if (!this.nativeBar || !this.nativeBar.isConnected) {
              this.bindCurrentNativeBar();
            }
            this.startNativeFadeSync(320);
          });
          this.hostChildObs.observe(host, { childList: true, subtree: true });
        } catch (_) {}
      }
      this.bindCurrentNativeBar();
    }

    bindCurrentNativeBar() {
      const bar = this.findNativeControlsBar();
      if (bar === this.nativeBar) return;
      this.detachNativeBarListeners();
      if (!bar) return;

      this.nativeBar = bar;
      bar.addEventListener('transitionrun', this.onNativeBarTransition, { passive: true });
      bar.addEventListener('transitionstart', this.onNativeBarTransition, { passive: true });
      bar.addEventListener('transitionend', this.onNativeBarTransition, { passive: true });
      bar.addEventListener('transitioncancel', this.onNativeBarTransition, { passive: true });

      if (this.resizeObs) {
        try {
          this.resizeObs.observe(bar);
        } catch (_) {}
      }
      this.measureNativeBarClearance();

      try {
        this.nativeBarObs = new MutationObserver(() => {
          this.startNativeFadeSync(360);
        });
        this.nativeBarObs.observe(bar, { attributes: true, attributeFilter: ['class', 'style'] });
      } catch (_) {}

      this.applyNativeFadeFrame();
    }

    startNativeFadeSync(durationMs) {
      if (this.destroyed) return;
      const now = performance.now();
      this.syncUntil = Math.max(this.syncUntil, now + (durationMs || 350));
      if (this.syncRafId !== null) return;

      const tick = () => {
        this.syncRafId = null;
        if (this.destroyed) return;
        this.applyNativeFadeFrame();
        if (performance.now() < this.syncUntil) {
          this.syncRafId = requestAnimationFrame(tick);
        }
      };
      this.syncRafId = requestAnimationFrame(tick);
    }

    applyNativeFadeFrame() {
      const cfg = engine.getSettings();
      if (!cfg.autoHideOverlay || this.isOpen || this.isHoveringAnchor) {
        this.anchorEl.classList.remove('is-synced');
        this.anchorEl.style.opacity = '';
        this.anchorEl.classList.add('is-visible');
        this.anchorEl.classList.remove('is-hidden');
        return true;
      }

      if (!this.nativeBar || !this.nativeBar.isConnected) {
        this.bindCurrentNativeBar();
      }
      if (!this.nativeBar) {
        this.anchorEl.classList.remove('is-synced');
        this.anchorEl.style.opacity = '';
        return false;
      }

      try {
        const cs = root.getComputedStyle(this.nativeBar);
        const hiddenByLayout = cs.display === 'none' || cs.visibility === 'hidden';
        const opacity = hiddenByLayout ? 0 : parseFloat(cs.opacity);
        const clamped = Number.isFinite(opacity) ? Math.max(0, Math.min(1, opacity)) : 1;

        this.anchorEl.classList.add('is-synced');
        this.anchorEl.style.opacity = String(clamped);
        if (clamped < 0.08) {
          this.anchorEl.classList.remove('is-visible');
          this.anchorEl.classList.add('is-hidden');
        } else {
          this.anchorEl.classList.add('is-visible');
          this.anchorEl.classList.remove('is-hidden');
        }
        return true;
      } catch (_) {
        this.anchorEl.classList.remove('is-synced');
        this.anchorEl.style.opacity = '';
        return false;
      }
    }

    revealTemporarily() {
      clearTimeout(this.hideTimer);
      this.anchorEl.style.opacity = '';
      this.anchorEl.classList.add('is-visible');
      this.anchorEl.classList.remove('is-hidden');
      this.scheduleAutoHide();
    }

    scheduleAutoHide() {
      clearTimeout(this.hideTimer);
      if (this.applyNativeFadeFrame()) {
        return;
      }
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

    getCachedVideoSize() {
      if (this.videoSize && this.videoSize.width > 0 && this.videoSize.height > 0) {
        return this.videoSize;
      }
      if (!this.session.video) return null;
      try {
        const r = this.session.video.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          this.videoSize = { width: Math.round(r.width), height: Math.round(r.height) };
          return this.videoSize;
        }
        return r;
      } catch (_) {
        return null;
      }
    }

    updateLayoutMetrics(videoRect) {
      if (!videoRect || videoRect.width <= 0 || videoRect.height <= 0) return;

      const compact = videoRect.width < 420 || videoRect.height < 260;
      if (compact !== this.isCompact) {
        this.isCompact = compact;
        this.anchorEl.classList.toggle('is-compact', compact);
      }

      const anchorBottom = this.nativeBarClearance || (compact ? 56 : 72);
      const menuMaxH = Math.max(
        120,
        Math.min(320, Math.floor(videoRect.height - anchorBottom - 44))
      );
      this.anchorEl.style.setProperty('--pqc-bottom', anchorBottom + 'px');
      this.menuEl.style.setProperty('--pqc-menu-max-h', menuMaxH + 'px');
    }

    updateVisibility() {
      const cfg = engine.getSettings();
      const rect = this.getCachedVideoSize();
      const tooSmall = rect && (rect.width < 200 || rect.height < 110);

      if (!cfg.enabled || !cfg.showPlayerOverlay || tooSmall) {
        this.hostEl.style.display = 'none';
        return;
      }
      this.hostEl.style.display = 'block';
      this.updateLayoutMetrics(rect);

      if (this.applyNativeFadeFrame()) {
        return;
      }

      if (
        !cfg.autoHideOverlay ||
        this.isOpen ||
        this.isHovering ||
        (this.session.video && this.session.video.paused)
      ) {
        this.anchorEl.classList.add('is-visible');
        this.anchorEl.classList.remove('is-hidden');
      }
    }

    focusMenuItem(index) {
      const items = Array.from(this.menuEl.querySelectorAll('.pqc-item'));
      if (items.length === 0) return;
      const wrapped = ((index % items.length) + items.length) % items.length;
      try {
        items[wrapped].focus({ preventScroll: true });
      } catch (_) {
        try {
          items[wrapped].focus();
        } catch (_) {}
      }
    }

    focusActiveMenuItem() {
      const items = Array.from(this.menuEl.querySelectorAll('.pqc-item'));
      if (items.length === 0) return;
      const selectedIdx = items.findIndex((el) => el.classList.contains('selected'));
      this.focusMenuItem(selectedIdx >= 0 ? selectedIdx : 0);
    }

    handleMenuKeydown(e) {
      if (!this.isOpen) return false;
      const items = Array.from(this.menuEl.querySelectorAll('.pqc-item'));
      if (items.length === 0) return false;

      const activeEl = this.shadow.activeElement;
      const curIdx = items.indexOf(activeEl);

      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        this.focusMenuItem(curIdx >= 0 ? curIdx + 1 : 0);
        return true;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        this.focusMenuItem(curIdx >= 0 ? curIdx - 1 : items.length - 1);
        return true;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        this.focusMenuItem(0);
        return true;
      }
      if (e.key === 'End') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        this.focusMenuItem(items.length - 1);
        return true;
      }
      if ((e.key === 'Enter' || e.key === ' ') && curIdx >= 0) {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        items[curIdx].click();
        return true;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        this.setOpen(false, { restoreFocus: true });
        return true;
      }
      if (e.key === 'Tab') {
        this.setOpen(false);
        return false;
      }
      return false;
    }

    setOpen(open, options) {
      const opts = options || {};
      this.isOpen = Boolean(open);
      this.triggerBtn.setAttribute('aria-expanded', String(this.isOpen));
      if (this.isOpen) {
        // Populate menu content and layout metrics BEFORE toggling .is-open to avoid height-pop shift.
        this.render();
        if (!this.applyNativeFadeFrame()) {
          this.revealTemporarily();
        }
        void this.menuEl.offsetHeight;
        this.anchorEl.classList.add('is-open');
        if (opts.focusMenu) {
          this.focusActiveMenuItem();
        }
      } else {
        this.anchorEl.classList.remove('is-open');
        this.scheduleAutoHide();
        if (opts.restoreFocus) {
          try {
            this.triggerBtn.focus({ preventScroll: true });
          } catch (_) {
            try {
              this.triggerBtn.focus();
            } catch (_) {}
          }
        }
      }
    }

    toggleMenu(options) {
      this.setOpen(!this.isOpen, options);
    }

    handleSelectHeight(height, viaKeyboard) {
      if (height === 0) {
        engine.setPlayerQuality(this.session, MODES.AUTO, 0);
      } else {
        const cfg = engine.getSettings();
        const nextMode = cfg.allowLowerQuality ? MODES.CAP : MODES.LOCK;
        engine.setPlayerQuality(this.session, nextMode, height);
      }
      this.setOpen(false, { restoreFocus: Boolean(viaKeyboard) });
    }

    resolvePendingLabel(snap, pendingHeight) {
      if (!pendingHeight) return '';
      const tiers = snap && Array.isArray(snap.tiers) ? snap.tiers : [];
      const pendingTier = tiers.find((t) => t.height === pendingHeight);
      return formatQualityLabel(pendingHeight, pendingTier ? pendingTier.frameRate : 0);
    }

    renderTrigger(snap) {
      const display = resolveDisplayQuality(snap, engine.getSettings());
      const pendingLabel = display.isSwitching
        ? this.resolvePendingLabel(snap, display.pendingHeight)
        : '';
      const pillText = display.isSwitching && pendingLabel ? pendingLabel : display.label;
      const triggerKey =
        pillText +
        '|' +
        (display.isSwitching ? '1' : '0') +
        '|' +
        pendingLabel +
        '|' +
        display.label;
      if (triggerKey === this.lastTriggerKey) return;
      this.lastTriggerKey = triggerKey;

      if (display.isSwitching && pendingLabel) {
        this.triggerBtn.title = 'Switching to ' + pendingLabel + ' (Shift+Q)';
        this.triggerBtn.setAttribute(
          'aria-label',
          'Switching video quality from ' + display.label + ' to ' + pendingLabel
        );
      } else {
        this.triggerBtn.title = 'Video quality: ' + display.label + ' (Shift+Q)';
        this.triggerBtn.setAttribute('aria-label', 'Video quality: ' + display.label);
      }

      this.triggerBtn.classList.toggle('is-switching', display.isSwitching);
      this.triggerLabelEl.textContent = pillText;
    }

    buildMenuItem(labelText, isSelected, onClick) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isSelected ? 'pqc-item selected' : 'pqc-item';
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', String(isSelected));

      const left = document.createElement('span');
      left.className = 'pqc-item-left';

      const check = document.createElement('span');
      check.className = 'pqc-check';
      if (isSelected) check.appendChild(createCheckIcon());
      left.appendChild(check);

      const label = document.createElement('span');
      label.textContent = labelText;
      left.appendChild(label);

      btn.appendChild(left);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        onClick(e.detail === 0);
      });
      return btn;
    }

    renderMenu(snap) {
      const display = resolveDisplayQuality(snap, engine.getSettings());
      const tiers =
        snap.tiers && snap.tiers.length > 0
          ? snap.tiers
          : QUALITY_PRESETS.filter((h) => h <= 1080).map((h) => ({ height: h, frameRate: 0 }));

      const selectedHeight =
        snap.policyMode === MODES.AUTO ? 0 : snap.resolvedTarget || snap.preferredHeight;
      const pendingLabel = this.resolvePendingLabel(snap, display.pendingHeight);

      const menuKey =
        display.label +
        '|' +
        (display.isSwitching ? pendingLabel : '') +
        '|' +
        snap.policyMode +
        '|' +
        selectedHeight +
        '|' +
        snap.playingHeight +
        '|' +
        snap.playingFrameRate +
        '|' +
        tiers.map((t) => formatQualityLabel(t.height, t.frameRate)).join(',');

      if (menuKey === this.lastMenuKey) return;
      this.lastMenuKey = menuKey;

      const prevList = this.menuEl.querySelector('.pqc-list');
      const prevScrollTop = prevList ? prevList.scrollTop : 0;
      const prevItems = Array.from(this.menuEl.querySelectorAll('.pqc-item'));
      const prevFocusedIdx = prevItems.indexOf(this.shadow.activeElement);

      const header = document.createElement('div');
      header.className = 'pqc-header';
      const title = document.createElement('span');
      title.className = 'pqc-header-title';
      title.textContent = 'Quality';
      const state = document.createElement('span');
      state.className = 'pqc-header-state';
      if (display.isSwitching && pendingLabel) {
        state.textContent = display.label + ' -> ' + pendingLabel;
      } else if (snap.policyMode === MODES.AUTO && snap.playingHeight > 0) {
        state.textContent = 'Auto - ' + display.label;
      } else {
        state.textContent = display.label;
      }
      header.appendChild(title);
      header.appendChild(state);

      const list = document.createElement('div');
      list.className = 'pqc-list';

      for (const tier of tiers) {
        const isSelected = snap.policyMode !== MODES.AUTO && tier.height === selectedHeight;
        list.appendChild(
          this.buildMenuItem(
            formatQualityLabel(tier.height, tier.frameRate),
            isSelected,
            (viaKeyboard) => this.handleSelectHeight(tier.height, viaKeyboard)
          )
        );
      }

      const autoLabel =
        snap.playingHeight > 0
          ? 'Auto (' + formatQualityLabel(snap.playingHeight, snap.playingFrameRate) + ')'
          : 'Auto';
      list.appendChild(
        this.buildMenuItem(autoLabel, snap.policyMode === MODES.AUTO, (viaKeyboard) =>
          this.handleSelectHeight(0, viaKeyboard)
        )
      );

      this.menuEl.replaceChildren(header, list);
      if (prevScrollTop > 0) {
        list.scrollTop = prevScrollTop;
      }

      if (prevFocusedIdx >= 0) {
        this.focusMenuItem(prevFocusedIdx);
      }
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
      if (this.syncRafId !== null) {
        cancelAnimationFrame(this.syncRafId);
        this.syncRafId = null;
      }
      this.detachNativeBarListeners();
      if (this.resizeObs) {
        this.resizeObs.disconnect();
        this.resizeObs = null;
      }
      if (this.hostChildObs) {
        this.hostChildObs.disconnect();
        this.hostChildObs = null;
      }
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

  function pickMostVisibleSession(players) {
    const vh = root.innerHeight || 720;
    const vw = root.innerWidth || 1280;
    const centerY = vh / 2;
    let best = null;
    let bestScore = -1;

    for (const s of players) {
      if (!s || !s.video || !s.video.isConnected) continue;
      if (typeof engine.isSessionVisible === 'function' && !engine.isSessionVisible(s)) continue;
      try {
        const r = s.video.getBoundingClientRect();
        const visW = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
        const visH = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
        const visArea = visW * visH;
        if (visArea <= 0) continue;
        const distFromCenter = Math.abs((r.top + r.bottom) / 2 - centerY);
        const centerBonus = Math.max(0.25, 1 - distFromCenter / vh);
        const score = visArea * centerBonus;
        if (score > bestScore) {
          bestScore = score;
          best = s;
        }
      } catch (_) {}
    }
    return best;
  }

  document.addEventListener(
    'keydown',
    (e) => {
      const target = (e.composedPath && e.composedPath()[0]) || e.target;
      const tag = target && target.tagName ? target.tagName.toUpperCase() : '';
      if (
        tag === 'INPUT' ||
        tag === 'TEXTAREA' ||
        tag === 'SELECT' ||
        (target && target.isContentEditable)
      ) {
        return;
      }

      let openOverlay = null;
      for (const overlay of overlays.values()) {
        if (overlay.isOpen) {
          openOverlay = overlay;
          break;
        }
      }

      if (openOverlay && openOverlay.handleMenuKeydown(e)) {
        return;
      }

      if (!openOverlay && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        for (const overlay of overlays.values()) {
          if (target === overlay.triggerBtn) {
            e.preventDefault();
            e.stopPropagation();
            if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
            overlay.setOpen(true, { focusMenu: true });
            return;
          }
        }
      }

      if (e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'Q' || e.key === 'q')) {
        const players = engine.getPlayers();
        let targetOverlay = openOverlay;
        if (!targetOverlay) {
          const inModal = players.find(
            (s) =>
              s.video && s.video.closest && s.video.closest('[role="dialog"], [aria-modal="true"]')
          );
          const playing = players.find((s) => s.video && !s.video.paused);
          const hovered = players.find((s) => {
            const ov = overlays.get(s.id);
            return ov && (ov.isHovering || ov.isHoveringAnchor);
          });
          const visible = pickMostVisibleSession(players);
          const targetSession = playing || inModal || hovered || visible || players[0];
          if (targetSession) targetOverlay = overlays.get(targetSession.id) || null;
        }
        if (targetOverlay) {
          e.preventDefault();
          e.stopPropagation();
          targetOverlay.toggleMenu({ focusMenu: true, restoreFocus: true });
        }
      }
    },
    true
  );

  engine.subscribe(() => {
    syncOverlays();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', syncOverlays);
  } else {
    syncOverlays();
  }
})(typeof globalThis !== 'undefined' ? globalThis : self);
