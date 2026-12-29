/**
 * MAIN-world Streaming Engine & Smooth Quality Controller.
 *
 * 1. Intercepts fetch() and XMLHttpRequest at document_start to read Mux/Patreon .m3u8 manifests
 *    and reorder Segment #0 startup quality.
 * 2. Captures Patreon's privately-bundled hls.js instance via a self-unhooking bootstrap trap
 *    (restoring native Function.prototype.bind immediately after patching Hls.prototype.attachMedia),
 *    with W3C videoRenditions as fallback for Mux Elements.
 * 3. Switches quality seamlessly mid-playback without reloads.
 */
(function (root) {
  'use strict';

  const shared = root.__PQC_SHARED__;
  const manifestApi = root.__PQC_MANIFEST__;
  if (!shared || !manifestApi || root.__PQC_ENGINE__) return;

  const {
    LOCAL_CACHE_KEY,
    MESSAGE_CHANNEL,
    MODES,
    SWITCH_STYLES,
    DEFAULT_SETTINGS,
    MSG,
    sanitizeSettings,
  } = shared;

  const TARGET_ORIGIN = root.location && root.location.origin ? root.location.origin : '';

  // ---------------------------------------------------------------------------
  // 1. Synchronous settings bootstrap (runs before first .m3u8 request)
  // ---------------------------------------------------------------------------
  function readCachedSettings() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(LOCAL_CACHE_KEY);
      if (raw) return sanitizeSettings(JSON.parse(raw));
    } catch (_) {}
    return sanitizeSettings(DEFAULT_SETTINGS);
  }

  let settings = readCachedSettings();
  // Per-tab YouTube-style quality isolation: once a tab loads or picks a quality, other tabs
  // changing quality will not yank this tab's active playback, while global preferences
  // (enabled, allowLowerQuality, switchStyle, overlay toggles) still sync across all tabs.
  let tabQuality = null;
  let userSetTabQuality = false;
  let hasHydratedInitialSync = false;
  let latestManifest = null;

  function getTabEffectiveSettings() {
    if (!tabQuality) return settings;
    return Object.assign({}, settings, {
      mode: tabQuality.mode,
      preferredHeight: tabQuality.preferredHeight,
    });
  }

  const playerMap = new Map();
  let playerIdSeq = 1;
  let activePlayerId = null;

  const listeners = new Set();
  let changeScheduled = false;
  let pendingChangeReason = '';
  let pendingChangeSession = null;

  function emitChange(reason, playerSession) {
    pendingChangeReason = reason || pendingChangeReason;
    if (playerSession) pendingChangeSession = playerSession;
    if (changeScheduled) return;
    changeScheduled = true;

    const flush = () => {
      changeScheduled = false;
      const r = pendingChangeReason;
      const s = pendingChangeSession;
      pendingChangeReason = '';
      pendingChangeSession = null;
      for (const fn of listeners) {
        try {
          fn(r, s);
        } catch (_) {}
      }
      flushStateNow();
    };

    if (typeof queueMicrotask === 'function') {
      queueMicrotask(flush);
    } else {
      Promise.resolve().then(flush);
    }
  }

  function postToBridge(type, payload) {
    if (!TARGET_ORIGIN || TARGET_ORIGIN === 'null') return;
    try {
      root.postMessage(
        {
          channel: MESSAGE_CHANNEL,
          source: 'main',
          type,
          payload,
        },
        TARGET_ORIGIN
      );
    } catch (_) {}
  }

  // ---------------------------------------------------------------------------
  // 2. Network-layer HLS .m3u8 sniffer & startup variant reorderer
  // ---------------------------------------------------------------------------
  const BINARY_MEDIA_EXT_RE =
    /\.(ts|m4s|mp4|m4a|aac|cmfv|cmfa|vtt|jpg|jpeg|png|webp|gif|svg)(?:$|[?#])/i;

  function looksLikeHlsUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.toLowerCase();
    if (BINARY_MEDIA_EXT_RE.test(lower)) return false;
    return (
      lower.includes('.m3u8') || lower.includes('stream.mux.com/') || lower.includes('/playlist')
    );
  }

  function registerParsedManifest(parsed, url) {
    if (!parsed || !parsed.tiers || parsed.tiers.length === 0) return;
    latestManifest = {
      url: url || '',
      tiers: parsed.tiers,
      capturedAt: Date.now(),
    };
    for (const session of playerMap.values()) {
      session.attachManifestHint(latestManifest);
    }
    emitChange('manifest-captured', null);
  }

  function processManifestText(text, url) {
    if (!manifestApi.isMasterPlaylist(text)) {
      return { text, modified: false };
    }
    const result = manifestApi.transformMasterPlaylist(text, getTabEffectiveSettings(), url);
    if (result.parsed) {
      registerParsedManifest(result.parsed, url);
    }
    return result;
  }

  if (typeof root.fetch === 'function') {
    const origFetch = root.fetch;
    root.fetch = async function pqcFetch(input) {
      const url =
        typeof input === 'string'
          ? input
          : input && typeof input.url === 'string'
            ? input.url
            : input && typeof input.href === 'string'
              ? input.href
              : '';
      const response = await origFetch.apply(this, arguments);

      try {
        const contentType = (
          (response.headers && response.headers.get('content-type')) ||
          ''
        ).toLowerCase();
        const isBinaryMedia =
          contentType.startsWith('video/') ||
          contentType.startsWith('audio/') ||
          contentType.startsWith('image/') ||
          contentType.includes('application/octet-stream');
        const maybeM3u8 =
          !isBinaryMedia &&
          (looksLikeHlsUrl(url) ||
            contentType.includes('mpegurl') ||
            contentType.includes('x-mpegurl'));

        if (maybeM3u8 && response.ok && response.status === 200) {
          const bodyText = await response.clone().text();
          if (manifestApi.isMasterPlaylist(bodyText)) {
            const transformed = processManifestText(bodyText, url);
            if (transformed.modified) {
              const headers = new Headers(response.headers);
              headers.delete('content-length');
              const modifiedResp = new Response(transformed.text, {
                status: response.status,
                statusText: response.statusText,
                headers,
              });
              try {
                Object.defineProperty(modifiedResp, 'url', { value: response.url });
              } catch (_) {}
              return modifiedResp;
            }
          }
        }
      } catch (_) {}

      return response;
    };
  }

  if (typeof root.XMLHttpRequest === 'function') {
    const XHRProto = root.XMLHttpRequest.prototype;
    const origOpen = XHRProto.open;
    const respTextDesc = Object.getOwnPropertyDescriptor(XHRProto, 'responseText');
    const respDesc = Object.getOwnPropertyDescriptor(XHRProto, 'response');

    XHRProto.open = function pqcOpen(method, url) {
      this.__pqcUrl = typeof url === 'string' ? url : String(url || '');
      this.__pqcProcessed = false;
      this.__pqcTransformedText = null;
      this.__pqcTransformedBuf = null;

      if (looksLikeHlsUrl(this.__pqcUrl) && respTextDesc && respDesc) {
        const computeTransformed = (xhr) => {
          if (xhr.__pqcProcessed || xhr.readyState < 4) return;
          xhr.__pqcProcessed = true;

          try {
            const rt = xhr.responseType;
            let rawText = '';
            if (rt === '' || rt === 'text') {
              rawText = respTextDesc.get.call(xhr);
            } else if (rt === 'arraybuffer') {
              const buf = respDesc.get.call(xhr);
              if (buf && buf.byteLength && buf.byteLength < 256 * 1024) {
                rawText = new TextDecoder('utf-8').decode(buf);
              }
            }

            if (rawText && manifestApi.isMasterPlaylist(rawText)) {
              const res = processManifestText(rawText, xhr.responseURL || xhr.__pqcUrl);
              if (res.modified) {
                xhr.__pqcTransformedText = res.text;
                if (rt === 'arraybuffer') {
                  xhr.__pqcTransformedBuf = new TextEncoder().encode(res.text).buffer;
                }
              }
            }
          } catch (_) {}
        };

        try {
          Object.defineProperty(this, 'responseText', {
            configurable: true,
            get() {
              computeTransformed(this);
              if (this.__pqcTransformedText !== null) return this.__pqcTransformedText;
              return respTextDesc.get.call(this);
            },
          });

          Object.defineProperty(this, 'response', {
            configurable: true,
            get() {
              computeTransformed(this);
              if (this.responseType === 'arraybuffer' && this.__pqcTransformedBuf !== null) {
                return this.__pqcTransformedBuf;
              }
              if (
                (this.responseType === '' || this.responseType === 'text') &&
                this.__pqcTransformedText !== null
              ) {
                return this.__pqcTransformedText;
              }
              return respDesc.get.call(this);
            },
          });
        } catch (_) {}
      }

      return origOpen.apply(this, arguments);
    };
  }

  // ---------------------------------------------------------------------------
  // 3. Engine Discovery & Self-Unhooking Private hls.js Capture
  // ---------------------------------------------------------------------------
  function looksLikeHlsInstance(obj) {
    if (!obj || typeof obj !== 'object') return false;
    try {
      return (
        typeof obj.attachMedia === 'function' &&
        typeof obj.loadSource === 'function' &&
        typeof obj.on === 'function' &&
        typeof obj.destroy === 'function' &&
        'autoLevelCapping' in obj
      );
    } catch (_) {
      return false;
    }
  }

  function collectHostChain(videoEl) {
    const chain = [videoEl];
    let node = videoEl;
    let steps = 0;
    while (node && steps < 10) {
      if (node.parentElement) {
        node = node.parentElement;
      } else if (node.getRootNode && node.getRootNode() instanceof ShadowRoot) {
        node = node.getRootNode().host;
      } else {
        break;
      }
      if (node) chain.push(node);
      steps++;
    }
    return chain;
  }

  function findOuterPlayerHost(videoEl) {
    const chain = collectHostChain(videoEl);
    for (const tag of ['MUX-PLAYER', 'MEDIA-CONTROLLER', 'MUX-VIDEO', 'HLS-VIDEO']) {
      const hit = chain.find((el) => el && el.tagName === tag);
      if (hit) return hit;
    }
    const patreonRoot = chain.find(
      (el) =>
        el &&
        el.tagName === 'DIV' &&
        typeof el.className === 'string' &&
        (el.className.includes('player') ||
          el.className.includes('videoRoot') ||
          (el.querySelector && el.querySelector('.controls-container')))
    );
    return patreonRoot || videoEl.parentElement || videoEl;
  }

  function detectFallbackEngine(videoEl) {
    const chain = collectHostChain(videoEl);
    for (const el of chain) {
      try {
        const candidate =
          el._hls || el.hls || (el.media && (el.media._hls || el.media.hls || el.media.engine));
        if (candidate && looksLikeHlsInstance(candidate)) {
          return { type: 'hls.js', hls: candidate, host: el };
        }
        if (el.videoRenditions && typeof el.videoRenditions.selectedIndex === 'number') {
          return { type: 'videoRenditions', renditions: el.videoRenditions, host: el };
        }
      } catch (_) {}
    }
    return null;
  }

  const capturedHlsInstances = new WeakMap();
  const boundHlsInstances = new WeakSet();
  const discoveredHlsPool = new Set();
  const patchedHlsProtos = new WeakSet();

  function registerCapturedHls(hls, media) {
    if (!hls) return;
    discoveredHlsPool.add(hls);
    const targetMedia = media || hls._media || hls.media || null;
    if (targetMedia && targetMedia.tagName === 'VIDEO') {
      capturedHlsInstances.set(targetMedia, hls);
      boundHlsInstances.add(hls);
      let session = playerMap.get(targetMedia);
      if (!session) {
        session = new PlayerSession(targetMedia);
        playerMap.set(targetMedia, session);
        if (!activePlayerId) activePlayerId = session.id;
        emitChange('player-added', session);
      }
      session.bindHlsDirect(hls);
    }
  }

  function patchHlsPrototype(proto) {
    if (!proto || patchedHlsProtos.has(proto) || typeof proto.attachMedia !== 'function')
      return false;
    patchedHlsProtos.add(proto);

    const origAttach = proto.attachMedia;
    proto.attachMedia = function pqcAttachMedia(mediaArg) {
      const mediaEl = mediaArg && 'media' in mediaArg ? mediaArg.media : mediaArg;
      const result = origAttach.apply(this, arguments);
      try {
        registerCapturedHls(this, mediaEl);
      } catch (_) {}
      return result;
    };

    // Clean up pool/weakset when Patreon destroys an old Hls instance (e.g. React remount / modal swap)
    if (typeof proto.destroy === 'function') {
      const origDestroy = proto.destroy;
      proto.destroy = function pqcDestroyHook() {
        try {
          discoveredHlsPool.delete(this);
          boundHlsInstances.delete(this);
        } catch (_) {}
        return origDestroy.apply(this, arguments);
      };
    }

    // Also catch any pre-existing Hls instances (e.g. first card on /feed) whose attachMedia
    // ran before Function.prototype.bind fired and patched Hls.prototype.
    for (const methodName of ['loadSource', 'startLoad', 'trigger', 'emit']) {
      if (typeof proto[methodName] === 'function') {
        const origMethod = proto[methodName];
        proto[methodName] = function pqcCaptureHook() {
          if (!boundHlsInstances.has(this)) {
            try {
              const m = this._media || this.media;
              if (m && m.tagName === 'VIDEO') {
                registerCapturedHls(this, m);
              }
            } catch (_) {}
          }
          return origMethod.apply(this, arguments);
        };
      }
    }

    return true;
  }

  if (typeof root.Hls === 'function' && root.Hls.prototype) {
    patchHlsPrototype(root.Hls.prototype);
  }

  // Self-unhooking Function.prototype.bind bootstrap trap for privately-bundled hls.js
  if (typeof Function.prototype.bind === 'function') {
    const origBind = Function.prototype.bind;
    Function.prototype.bind = function pqcBootstrapBind(thisArg) {
      if (thisArg && typeof thisArg === 'object') {
        let candidate = null;
        try {
          if (thisArg.hls && typeof thisArg.hls === 'object') {
            candidate = thisArg.hls;
          } else if (typeof thisArg.attachMedia === 'function') {
            candidate = thisArg;
          }
        } catch (_) {}

        if (candidate && looksLikeHlsInstance(candidate)) {
          try {
            const proto = Object.getPrototypeOf(candidate);
            if (patchHlsPrototype(proto) || (proto && patchedHlsProtos.has(proto))) {
              if (Function.prototype.bind === pqcBootstrapBind) {
                Function.prototype.bind = origBind;
              }
            }
            registerCapturedHls(candidate, candidate._media || candidate.media);
          } catch (_) {}
        }
      }
      return origBind.apply(this, arguments);
    };
  }

  // Detect embedded third-party video iframes (YouTube / Vimeo) so popup shows a clear explanation
  function detectEmbeddedProvider() {
    if (!document || !document.querySelectorAll) return null;
    try {
      const iframes = document.querySelectorAll('iframe[src]');
      for (const frame of iframes) {
        const src = (frame.getAttribute('src') || '').toLowerCase();
        if (src.includes('youtube.com/embed') || src.includes('youtube-nocookie.com/embed'))
          return 'YouTube';
        if (src.includes('player.vimeo.com')) return 'Vimeo';
      }
    } catch (_) {}
    return null;
  }

  // ---------------------------------------------------------------------------
  // 4. Per-Video PlayerSession (Smooth Switcher + Watchdog + Clean Teardown)
  // ---------------------------------------------------------------------------
  class PlayerSession {
    constructor(videoEl) {
      this.id = 'pqc_player_' + playerIdSeq++;
      this.video = videoEl;
      this.host = findOuterPlayerHost(videoEl);
      this.engine = null;
      this.engineType = 'detecting';
      this.hlsBound = false;
      this.hlsHandlers = null;
      this.renditionsBound = false;
      this.manifestHint = latestManifest;

      this.pendingTargetHeight = 0;
      this.pendingDirection = null;
      this.switchStartHeight = 0;
      this.switchClearTimer = null;
      this.pendingPausedRefresh = false;
      this.restoreCapAbrAfterSwitch = false;
      this.isSwitching = false;
      this.applyingLock = false;
      this.destroyed = false;
      this.abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;

      this.discoveryTicks = 0;
      this.discoveryTimer = setInterval(() => this.tryDiscoverEngine(), 350);

      observeVideoVisibility(videoEl);
      this.bindVideoEvents();
      this.tryDiscoverEngine();
    }

    clearSwitchingState() {
      this.isSwitching = false;
      this.pendingTargetHeight = 0;
      this.pendingDirection = null;
      this.switchStartHeight = 0;
      if (this.switchClearTimer) {
        clearTimeout(this.switchClearTimer);
        this.switchClearTimer = null;
      }
    }

    startSwitchingState(targetHeight, direction, startHeight) {
      this.isSwitching = true;
      this.pendingTargetHeight = targetHeight;
      this.pendingDirection = direction || 'exact';
      this.switchStartHeight = startHeight || 0;
      if (this.switchClearTimer) clearTimeout(this.switchClearTimer);
      this.switchClearTimer = setTimeout(() => {
        if (!this.destroyed && this.isSwitching) {
          if (this.restoreCapAbrAfterSwitch) {
            this.restoreCapAbrAfterSwitch = false;
            const policy = this.getEffectivePolicy();
            if (
              policy.mode === MODES.CAP &&
              this.engine &&
              this.engine.type === 'hls.js' &&
              this.engine.hls
            ) {
              try {
                this.engine.hls.nextLevel = -1;
              } catch (_) {}
            }
          }
          this.clearSwitchingState();
          emitChange('switch-timeout', this);
        }
      }, 12000);
    }

    checkSwitchComplete(height) {
      if (!this.isSwitching || !this.pendingTargetHeight || !height) return;
      if (this.pendingDirection === 'down' && height <= this.pendingTargetHeight) {
        this.clearSwitchingState();
      } else if (
        this.pendingDirection === 'up' &&
        (height >= this.pendingTargetHeight ||
          (this.switchStartHeight > 0 && height > this.switchStartHeight))
      ) {
        this.clearSwitchingState();
      } else if (height === this.pendingTargetHeight) {
        this.clearSwitchingState();
      }
    }

    nudgePausedPreview() {
      if (!this.pendingPausedRefresh) return;
      this.pendingPausedRefresh = false;
      try {
        if (
          this.video &&
          this.video.paused &&
          this.video.readyState >= 2 &&
          Number.isFinite(this.video.currentTime)
        ) {
          this.video.currentTime = this.video.currentTime;
        }
      } catch (_) {}
    }

    getEffectivePolicy() {
      if (!settings.enabled) {
        return { mode: MODES.AUTO, preferredHeight: 0, switchStyle: settings.switchStyle };
      }
      const eff = getTabEffectiveSettings();
      return {
        mode: eff.mode,
        preferredHeight: eff.preferredHeight,
        switchStyle: eff.switchStyle,
      };
    }

    attachManifestHint(entry) {
      if (!this.manifestHint || (entry && entry.capturedAt > this.manifestHint.capturedAt)) {
        this.manifestHint = entry;
      }
      if (!this.engine) {
        this.tryDiscoverEngine();
      }
    }

    detachHlsListeners() {
      if (
        this.hlsHandlers &&
        this.hlsHandlers.hls &&
        typeof this.hlsHandlers.hls.off === 'function'
      ) {
        try {
          const { hls, onManifestParsed, onLevelSwitched } = this.hlsHandlers;
          hls.off('hlsManifestParsed', onManifestParsed);
          hls.off('hlsLevelSwitched', onLevelSwitched);
        } catch (_) {}
      }
      this.hlsHandlers = null;
      this.hlsBound = false;
      this.restoreCapAbrAfterSwitch = false;
    }

    isBoundHlsAlive() {
      if (!this.engine || this.engine.type !== 'hls.js' || !this.engine.hls) return false;
      const h = this.engine.hls;
      return h._media === this.video || h.media === this.video;
    }

    bindHlsDirect(hls) {
      if (!hls) return;
      if (this.hlsBound && this.engine && this.engine.hls === hls) return;
      if (this.hlsBound) {
        this.detachHlsListeners();
      }
      if (!tabQuality) {
        tabQuality = { mode: settings.mode, preferredHeight: settings.preferredHeight };
      }
      this.engine = { type: 'hls.js', hls, host: this.host };
      this.engineType = 'hls.js';
      this.attachHlsListeners(hls);
      const isInitialStartup =
        !this.video || this.video.paused || (this.video.currentTime || 0) < 3;
      this.applyQualityPolicy(isInitialStartup);
      emitChange('engine-bound', this);
    }

    tryDiscoverEngine() {
      if (this.destroyed || !this.video.isConnected) {
        if (!this.video.isConnected && this.discoveryTicks > 6) {
          this.destroy();
        }
        return;
      }

      this.host = findOuterPlayerHost(this.video);
      this.discoveryTicks++;

      if (this.hlsBound && !this.isBoundHlsAlive()) {
        this.detachHlsListeners();
        this.engine = null;
        this.engineType = 'detecting';
      }

      let directHls = capturedHlsInstances.get(this.video);
      if (directHls && directHls._media !== this.video && directHls.media !== this.video) {
        directHls = null;
      }
      if (!directHls && discoveredHlsPool.size > 0) {
        for (const h of discoveredHlsPool) {
          if (h && (h._media === this.video || h.media === this.video)) {
            directHls = h;
            capturedHlsInstances.set(this.video, h);
            break;
          }
        }
      }
      if (directHls && (!this.hlsBound || !this.engine || this.engine.hls !== directHls)) {
        this.bindHlsDirect(directHls);
        clearInterval(this.discoveryTimer);
        return;
      }

      const detected = detectFallbackEngine(this.video);
      if (detected) {
        const isUpgrade =
          !this.engine || (this.engine.type !== 'hls.js' && detected.type === 'hls.js');
        if (isUpgrade) {
          if (!tabQuality) {
            tabQuality = { mode: settings.mode, preferredHeight: settings.preferredHeight };
          }
          this.engine = detected;
          this.engineType = detected.type;
          if (detected.type === 'hls.js') {
            this.attachHlsListeners(detected.hls);
            clearInterval(this.discoveryTimer);
          } else if (detected.type === 'videoRenditions') {
            this.attachRenditionsListeners(detected.renditions);
          }
          this.applyQualityPolicy(false);
          emitChange('engine-bound', this);
        }
      } else if (this.manifestHint && this.engineType === 'detecting') {
        this.engineType = 'manifest';
        emitChange('engine-fallback', this);
      }

      if (this.discoveryTicks > 30) {
        clearInterval(this.discoveryTimer);
      }
    }

    attachHlsListeners(hls) {
      if (this.hlsBound || !hls || typeof hls.on !== 'function') return;
      this.hlsBound = true;

      const onManifestParsed = () => {
        this.applyQualityPolicy(false);
        emitChange('manifest-parsed', this);
      };

      const onLevelSwitched = (_evt, data) => {
        const levelIdx = data && typeof data.level === 'number' ? data.level : hls.currentLevel;
        const level = hls.levels && hls.levels[levelIdx];
        const switchedHeight = level
          ? manifestApi.normalizeQualityHeight(level.width, level.height)
          : 0;

        this.checkSwitchComplete(switchedHeight);
        this.nudgePausedPreview();

        const policy = this.getEffectivePolicy();
        if (this.restoreCapAbrAfterSwitch && policy.mode === MODES.CAP) {
          this.restoreCapAbrAfterSwitch = false;
          try {
            hls.nextLevel = -1;
          } catch (_) {}
        }
        if (
          !this.applyingLock &&
          settings.enabled &&
          policy.mode !== MODES.AUTO &&
          policy.preferredHeight > 0
        ) {
          const tiers = this.getAvailableTiers();
          const resolved = manifestApi.resolveTargetHeight(
            tiers.map((t) => t.height),
            policy.preferredHeight,
            policy.mode
          );
          if (
            policy.mode === MODES.LOCK &&
            resolved &&
            switchedHeight &&
            switchedHeight !== resolved &&
            hls.autoLevelEnabled
          ) {
            this.applyQualityPolicy(false);
          } else if (
            policy.mode === MODES.CAP &&
            resolved &&
            switchedHeight &&
            switchedHeight > resolved
          ) {
            this.applyQualityPolicy(false);
          }
        }

        emitChange('level-switched', this);
      };

      this.hlsHandlers = { hls, onManifestParsed, onLevelSwitched };

      try {
        hls.on('hlsManifestParsed', onManifestParsed);
        hls.on('hlsLevelSwitched', onLevelSwitched);
      } catch (_) {}
    }

    attachRenditionsListeners(renditions) {
      if (this.renditionsBound || !renditions || typeof renditions.addEventListener !== 'function')
        return;
      this.renditionsBound = true;
      const opts = this.abortCtrl ? { signal: this.abortCtrl.signal } : undefined;
      try {
        renditions.addEventListener(
          'addrendition',
          () => {
            this.applyQualityPolicy(false);
            emitChange('renditions-updated', this);
          },
          opts
        );
        renditions.addEventListener(
          'change',
          () => {
            this.clearSwitchingState();
            emitChange('rendition-changed', this);
          },
          opts
        );
      } catch (_) {}
    }

    bindVideoEvents() {
      const v = this.video;
      const opts = this.abortCtrl ? { signal: this.abortCtrl.signal } : undefined;

      v.addEventListener(
        'play',
        () => {
          activePlayerId = this.id;
          this.tryDiscoverEngine();
          this.applyQualityPolicy(false);
          emitChange('play', this);
        },
        opts
      );

      v.addEventListener(
        'pause',
        () => {
          emitChange('pause', this);
        },
        opts
      );

      v.addEventListener(
        'emptied',
        () => {
          this.tryDiscoverEngine();
        },
        opts
      );

      v.addEventListener(
        'loadedmetadata',
        () => {
          this.tryDiscoverEngine();
          this.applyQualityPolicy(false);
          emitChange('loadedmetadata', this);
        },
        opts
      );

      v.addEventListener(
        'loadeddata',
        () => {
          this.checkSwitchComplete(this.getPlayingHeight());
          emitChange('loadeddata', this);
        },
        opts
      );

      v.addEventListener(
        'playing',
        () => {
          activePlayerId = this.id;
          this.checkSwitchComplete(this.getPlayingHeight());
          emitChange('playing', this);
        },
        opts
      );

      v.addEventListener(
        'resize',
        () => {
          this.checkSwitchComplete(this.getPlayingHeight());
          emitChange('video-resize', this);
        },
        opts
      );

      v.addEventListener(
        'enterpictureinpicture',
        () => {
          activePlayerId = this.id;
          emitChange('pip-enter', this);
        },
        opts
      );

      v.addEventListener(
        'leavepictureinpicture',
        () => {
          emitChange('pip-leave', this);
        },
        opts
      );
    }

    getAvailableTiers() {
      const tierMap = new Map();

      if (this.engine && this.engine.type === 'hls.js' && Array.isArray(this.engine.hls.levels)) {
        this.engine.hls.levels.forEach((lvl, index) => {
          const height = manifestApi.normalizeQualityHeight(lvl.width, lvl.height);
          if (!height) return;
          const bitrate = lvl.bitrate || (lvl.attrs && parseInt(lvl.attrs.BANDWIDTH, 10)) || 0;
          const frameRate =
            lvl.frameRate || (lvl.attrs && parseFloat(lvl.attrs['FRAME-RATE'])) || 0;
          const existing = tierMap.get(height);
          if (!existing || bitrate > existing.bandwidth) {
            tierMap.set(height, {
              height,
              width: lvl.width || 0,
              bandwidth: bitrate,
              frameRate,
              levelIndex: index,
            });
          }
        });
      } else if (this.engine && this.engine.type === 'videoRenditions' && this.engine.renditions) {
        const list = this.engine.renditions;
        for (let i = 0; i < list.length; i++) {
          const r = list[i];
          const height = manifestApi.normalizeQualityHeight(r.width, r.height);
          if (!height) continue;
          const bitrate = r.bitrate || 0;
          const existing = tierMap.get(height);
          if (!existing || bitrate > existing.bandwidth) {
            tierMap.set(height, { height, width: r.width || 0, bandwidth: bitrate, levelIndex: i });
          }
        }
      }

      if (tierMap.size === 0 && this.manifestHint && this.manifestHint.tiers) {
        for (const t of this.manifestHint.tiers) {
          tierMap.set(t.height, Object.assign({ levelIndex: -1 }, t));
        }
      }

      return Array.from(tierMap.values()).sort((a, b) => b.height - a.height);
    }

    getPlayingHeight() {
      if (this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0) {
        return manifestApi.normalizeQualityHeight(this.video.videoWidth, this.video.videoHeight);
      }
      if (this.engine && this.engine.type === 'hls.js') {
        const lvl = this.engine.hls.levels && this.engine.hls.levels[this.engine.hls.currentLevel];
        if (lvl) return manifestApi.normalizeQualityHeight(lvl.width, lvl.height);
      }
      return 0;
    }

    getPlayingFrameRate() {
      if (this.engine && this.engine.type === 'hls.js') {
        const idx =
          this.engine.hls.currentLevel >= 0
            ? this.engine.hls.currentLevel
            : this.engine.hls.loadLevel;
        const lvl = this.engine.hls.levels && this.engine.hls.levels[idx];
        if (lvl) {
          return lvl.frameRate || (lvl.attrs && parseFloat(lvl.attrs['FRAME-RATE'])) || 0;
        }
      }
      const playingH = this.getPlayingHeight();
      const match = this.getAvailableTiers().find((t) => t.height === playingH);
      return match ? match.frameRate || 0 : 0;
    }

    findBestHlsLevelIndex(targetHeight, mode) {
      if (!this.engine || this.engine.type !== 'hls.js') return -1;
      const levels = this.engine.hls.levels || [];
      if (levels.length === 0) return -1;

      const heights = levels.map((l) => manifestApi.normalizeQualityHeight(l.width, l.height));
      const resolvedHeight = manifestApi.resolveTargetHeight(heights, targetHeight, mode);
      if (!resolvedHeight) return -1;

      let bestIdx = -1;
      let bestBitrate = -1;
      for (let i = 0; i < levels.length; i++) {
        const h = manifestApi.normalizeQualityHeight(levels[i].width, levels[i].height);
        if (h === resolvedHeight && (levels[i].bitrate || 0) >= bestBitrate) {
          bestBitrate = levels[i].bitrate || 0;
          bestIdx = i;
        }
      }
      return bestIdx;
    }

    applyQualityPolicy(userInitiated) {
      const policy = this.getEffectivePolicy();
      const tiers = this.getAvailableTiers();
      const resolvedHeight = manifestApi.resolveTargetHeight(
        tiers.map((t) => t.height),
        policy.preferredHeight,
        policy.mode
      );

      this.applyingLock = true;
      try {
        if (this.engine && this.engine.type === 'hls.js' && !this.isBoundHlsAlive()) {
          this.tryDiscoverEngine();
        }
        if (this.engine && this.engine.type === 'hls.js') {
          const hls = this.engine.hls;
          if (!hls.levels || hls.levels.length === 0) return;

          if (policy.mode === MODES.AUTO || !resolvedHeight) {
            this.restoreCapAbrAfterSwitch = false;
            hls.autoLevelCapping = -1;
            if (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
              const autoIdx =
                typeof hls.nextAutoLevel === 'number' &&
                hls.nextAutoLevel >= 0 &&
                hls.nextAutoLevel < hls.levels.length
                  ? hls.nextAutoLevel
                  : hls.levels.length - 1;
              if (autoIdx >= 0 && autoIdx !== hls.currentLevel) {
                this.pendingPausedRefresh = Boolean(this.video && this.video.paused);
                hls.currentLevel = autoIdx;
              }
              hls.nextLevel = -1;
            } else {
              hls.nextLevel = -1;
            }
            this.clearSwitchingState();
          } else if (policy.mode === MODES.CAP) {
            const capIdx = this.findBestHlsLevelIndex(resolvedHeight, MODES.CAP);
            if (capIdx >= 0) {
              let cappingSafe = true;
              for (let i = 0; i <= capIdx; i++) {
                const lh = manifestApi.normalizeQualityHeight(
                  hls.levels[i].width,
                  hls.levels[i].height
                );
                if (lh > resolvedHeight) {
                  cappingSafe = false;
                  break;
                }
              }

              const playingH = this.getPlayingHeight();
              if (cappingSafe) {
                hls.autoLevelCapping = capIdx;
                if (hls.currentLevel === -1 && 'startLevel' in hls) {
                  try {
                    hls.startLevel = capIdx;
                  } catch (_) {}
                }
                const needsSwitch = Boolean(playingH && playingH !== resolvedHeight);
                const startupAboveCap =
                  playingH > resolvedHeight &&
                  (!this.video || this.video.paused || (this.video.currentTime || 0) < 3);
                if (
                  (needsSwitch && policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) ||
                  startupAboveCap
                ) {
                  // Flush forward buffer immediately at capIdx, then restore ABR (capped at capIdx)
                  this.restoreCapAbrAfterSwitch = false;
                  this.pendingPausedRefresh = Boolean(this.video && this.video.paused);
                  hls.currentLevel = capIdx;
                  hls.nextLevel = -1;
                } else if (needsSwitch && userInitiated) {
                  // Smooth next-segment switch: flush only beyond current fragment, then restore ABR
                  this.restoreCapAbrAfterSwitch = true;
                  hls.nextLevel = capIdx;
                } else {
                  this.restoreCapAbrAfterSwitch = false;
                  hls.nextLevel = -1;
                }
                if (playingH > resolvedHeight) {
                  this.startSwitchingState(resolvedHeight, 'down', playingH);
                } else if (userInitiated && playingH > 0 && playingH < resolvedHeight) {
                  this.startSwitchingState(resolvedHeight, 'up', playingH);
                } else {
                  this.clearSwitchingState();
                }
              } else {
                // Unsorted hls.levels fallback: pin target level directly so no higher tier leaks
                this.restoreCapAbrAfterSwitch = false;
                hls.autoLevelCapping = -1;
                if (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
                  this.pendingPausedRefresh = Boolean(this.video && this.video.paused);
                  hls.currentLevel = capIdx;
                } else {
                  hls.nextLevel = capIdx;
                }
                if (playingH && playingH !== resolvedHeight) {
                  this.startSwitchingState(resolvedHeight, 'exact', playingH);
                } else {
                  this.clearSwitchingState();
                }
              }
            }
          } else if (policy.mode === MODES.LOCK) {
            this.restoreCapAbrAfterSwitch = false;
            const targetIdx = this.findBestHlsLevelIndex(resolvedHeight, MODES.LOCK);
            if (targetIdx >= 0) {
              hls.autoLevelCapping = -1;
              if (hls.currentLevel === -1 && 'startLevel' in hls) {
                try {
                  hls.startLevel = targetIdx;
                } catch (_) {}
              }
              const playingH = this.getPlayingHeight();
              const alreadyPinned =
                !hls.autoLevelEnabled &&
                hls.currentLevel === targetIdx &&
                hls.nextLevel === targetIdx;

              if (!alreadyPinned) {
                const startupMismatch =
                  playingH > 0 &&
                  playingH !== resolvedHeight &&
                  (!this.video || this.video.paused || (this.video.currentTime || 0) < 3);
                if (
                  (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) ||
                  startupMismatch
                ) {
                  this.pendingPausedRefresh = Boolean(this.video && this.video.paused);
                  hls.currentLevel = targetIdx;
                } else {
                  hls.nextLevel = targetIdx;
                }
              }
              if (playingH && playingH !== resolvedHeight) {
                this.startSwitchingState(resolvedHeight, 'exact', playingH);
              } else {
                this.clearSwitchingState();
              }
            }
          }
          return;
        }

        if (this.engine && this.engine.type === 'videoRenditions' && this.engine.renditions) {
          const list = this.engine.renditions;
          if (list.length === 0) return;

          if (policy.mode === MODES.AUTO || !resolvedHeight) {
            list.selectedIndex = -1;
            this.clearSwitchingState();
          } else {
            let bestIdx = -1;
            let bestBr = -1;
            for (let i = 0; i < list.length; i++) {
              const h = manifestApi.normalizeQualityHeight(list[i].width, list[i].height);
              if (h === resolvedHeight && (list[i].bitrate || 0) >= bestBr) {
                bestBr = list[i].bitrate || 0;
                bestIdx = i;
              }
            }
            if (bestIdx >= 0) {
              list.selectedIndex = bestIdx;
              const playingH = this.getPlayingHeight();
              if (playingH && playingH !== resolvedHeight) {
                this.startSwitchingState(resolvedHeight, 'exact', playingH);
              } else {
                this.clearSwitchingState();
              }
            }
          }
        }
      } finally {
        this.applyingLock = false;
        emitChange('policy-applied', this);
      }
    }

    getSnapshot() {
      const policy = this.getEffectivePolicy();
      const tiers = this.getAvailableTiers();
      const playingHeight = this.getPlayingHeight();
      const resolvedTarget = manifestApi.resolveTargetHeight(
        tiers.map((t) => t.height),
        policy.preferredHeight,
        policy.mode
      );

      return {
        id: this.id,
        playingHeight,
        playingFrameRate: this.getPlayingFrameRate(),
        videoWidth: this.video ? this.video.videoWidth || 0 : 0,
        videoHeight: this.video ? this.video.videoHeight || 0 : 0,
        isPlaying: Boolean(this.video && !this.video.paused && !this.video.ended),
        isSwitching: this.isSwitching,
        pendingTargetHeight: this.pendingTargetHeight,
        policyMode: policy.mode,
        preferredHeight: policy.preferredHeight,
        resolvedTarget,
        tiers: tiers.map((t) => ({ height: t.height, frameRate: t.frameRate || 0 })),
      };
    }

    destroy() {
      this.destroyed = true;
      clearInterval(this.discoveryTimer);
      if (this.switchClearTimer) {
        clearTimeout(this.switchClearTimer);
        this.switchClearTimer = null;
      }
      if (this.abortCtrl) {
        try {
          this.abortCtrl.abort();
        } catch (_) {}
      }
      if (this.hlsHandlers && this.hlsHandlers.hls) {
        discoveredHlsPool.delete(this.hlsHandlers.hls);
      }
      this.detachHlsListeners();
      unobserveVideoVisibility(this.video);
      playerMap.delete(this.video);
      if (activePlayerId === this.id) activePlayerId = null;
      emitChange('player-removed', this);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Targeted Video Scanner & Layout-Free Viewport Visibility Observer
  // ---------------------------------------------------------------------------
  const VIDEO_HOST_SELECTOR = 'video, mux-player, mux-video, hls-video';
  const RELEVANT_TAGS = new Set(['VIDEO', 'MUX-PLAYER', 'MUX-VIDEO', 'HLS-VIDEO', 'IFRAME']);
  const observedRoots = new WeakSet();
  const viewportVisibleMap = new WeakMap();

  const viewportObserver =
    typeof IntersectionObserver === 'function'
      ? new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              viewportVisibleMap.set(entry.target, Boolean(entry.isIntersecting));
            }
          },
          { threshold: 0 }
        )
      : null;

  function observeVideoVisibility(videoEl) {
    if (!viewportObserver || !videoEl) return;
    try {
      viewportObserver.observe(videoEl);
    } catch (_) {}
  }

  function unobserveVideoVisibility(videoEl) {
    if (!videoEl) return;
    viewportVisibleMap.delete(videoEl);
    if (!viewportObserver) return;
    try {
      viewportObserver.unobserve(videoEl);
    } catch (_) {}
  }

  function hasRelevantNode(nodeList) {
    if (!nodeList || nodeList.length === 0) return false;
    for (let i = 0; i < nodeList.length; i++) {
      const node = nodeList[i];
      if (!node || node.nodeType !== 1) continue;
      if (node.classList && node.classList.contains('pqc-overlay-host')) continue;
      if (RELEVANT_TAGS.has(node.tagName) || node.childElementCount > 0) {
        return true;
      }
    }
    return false;
  }

  function isVideoRelevantMutation(mutations) {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      if (hasRelevantNode(m.addedNodes) || hasRelevantNode(m.removedNodes)) {
        return true;
      }
    }
    return false;
  }

  function walkForVideos(rootNode, found) {
    if (!rootNode || !rootNode.querySelectorAll) return;
    try {
      const nodes = rootNode.querySelectorAll(VIDEO_HOST_SELECTOR);
      for (const el of nodes) {
        if (el.tagName === 'VIDEO') {
          found.push(el);
        } else if (el.shadowRoot) {
          observeRoot(el.shadowRoot);
          walkForVideos(el.shadowRoot, found);
        }
      }
    } catch (_) {}
  }

  function observeRoot(targetRoot) {
    if (!targetRoot || observedRoots.has(targetRoot)) return;
    observedRoots.add(targetRoot);
    try {
      const obs = new MutationObserver((mutations) => {
        if (isVideoRelevantMutation(mutations)) {
          scheduleScan();
        }
      });
      obs.observe(targetRoot, { childList: true, subtree: true });
    } catch (_) {}
  }

  let scanScheduled = false;
  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    setTimeout(() => {
      scanScheduled = false;
      scanForVideos();
    }, 200);
  }

  function scanForVideos() {
    if (!document || !document.documentElement) return;
    const found = [];
    walkForVideos(document, found);

    for (const [videoEl, session] of playerMap.entries()) {
      if (!videoEl.isConnected) session.destroy();
    }

    if (discoveredHlsPool.size > 0) {
      for (const h of discoveredHlsPool) {
        const m = h && (h._media || h.media);
        if (m && !m.isConnected) {
          discoveredHlsPool.delete(h);
        }
      }
    }

    for (const videoEl of found) {
      if (playerMap.has(videoEl)) continue;
      const session = new PlayerSession(videoEl);
      playerMap.set(videoEl, session);
      if (!activePlayerId) activePlayerId = session.id;
      emitChange('player-added', session);
    }
  }

  function initObserver() {
    if (document.documentElement) {
      observeRoot(document.documentElement);
      scanForVideos();
    } else {
      document.addEventListener('DOMContentLoaded', () => {
        observeRoot(document.documentElement);
        scanForVideos();
      });
    }
    setInterval(() => {
      if (document.hidden && !document.pictureInPictureElement) return;
      scanForVideos();
    }, 3000);
  }

  // ---------------------------------------------------------------------------
  // 6. State Reporting & Bridge Messaging
  // ---------------------------------------------------------------------------
  function isSessionInPiP(session) {
    if (!session || !session.video) return false;
    try {
      return document.pictureInPictureElement === session.video;
    } catch (_) {
      return false;
    }
  }

  function isSessionInModal(session) {
    if (!session || !session.video || !session.video.closest) return false;
    try {
      return Boolean(session.video.closest('[role="dialog"], [aria-modal="true"]'));
    } catch (_) {
      return false;
    }
  }

  function getActiveSession() {
    const sessions = Array.from(playerMap.values()).filter((s) => s.video && s.video.isConnected);
    if (sessions.length === 0) return null;

    // 1. Active Picture-in-Picture video
    const inPiP = sessions.find(isSessionInPiP);
    if (inPiP) {
      activePlayerId = inPiP.id;
      return inPiP;
    }

    // 2. Playing video (prefer modal dialog video if present)
    const playing = sessions.filter((s) => !s.video.paused && !s.video.ended);
    if (playing.length > 0) {
      const chosen = playing.find(isSessionInModal) || playing[0];
      activePlayerId = chosen.id;
      return chosen;
    }

    // 3. Open modal / post-detail dialog video
    const inModal = sessions.find((s) => isSessionInModal(s) && isSessionVisibleInViewport(s));
    if (inModal) {
      activePlayerId = inModal.id;
      return inModal;
    }

    // 4. Previously active video if still visible in viewport
    if (activePlayerId) {
      const prev = sessions.find((s) => s.id === activePlayerId);
      if (prev && isSessionVisibleInViewport(prev)) return prev;
    }

    // 5. First visible video in viewport (important on scrollable /feed)
    const visible = sessions.find(isSessionVisibleInViewport);
    if (visible) {
      activePlayerId = visible.id;
      return visible;
    }

    return sessions[0];
  }

  function buildStatePayload() {
    const active = getActiveSession();
    return {
      playerCount: playerMap.size,
      activePlayer: active ? active.getSnapshot() : null,
      embedProvider: playerMap.size === 0 ? detectEmbeddedProvider() : null,
    };
  }

  function flushStateNow() {
    postToBridge(MSG.STATE_UPDATE, buildStatePayload());
  }

  function isSessionVisibleInViewport(session) {
    if (!session || !session.video || !session.video.isConnected) return false;
    if (viewportVisibleMap.has(session.video)) {
      return viewportVisibleMap.get(session.video);
    }
    try {
      const r = session.video.getBoundingClientRect();
      const vw = root.innerWidth || 1280;
      const vh = root.innerHeight || 720;
      return (
        r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw
      );
    } catch (_) {
      return true;
    }
  }

  function applySettingsToAllPlayers(userInitiated, targetSession) {
    const multiPlayer = playerMap.size > 1;
    for (const session of playerMap.values()) {
      let immediate = Boolean(userInitiated);
      if (immediate && multiPlayer) {
        const isTarget = Boolean(targetSession && session === targetSession);
        const isPlaying = Boolean(session.video && !session.video.paused && !session.video.ended);
        immediate =
          isTarget || isPlaying || isSessionInPiP(session) || isSessionVisibleInViewport(session);
      }
      session.applyQualityPolicy(immediate);
    }
  }

  function setTabQualitySelection(mode, preferredHeight, targetSession, syncGlobal) {
    const next = sanitizeSettings(
      Object.assign({}, settings, { mode, preferredHeight, enabled: true })
    );
    settings = next;
    tabQuality = { mode: next.mode, preferredHeight: next.preferredHeight };
    userSetTabQuality = true;
    try {
      if (root.localStorage) {
        root.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(settings));
      }
    } catch (_) {}
    if (syncGlobal) {
      postToBridge(MSG.UPDATE_SETTINGS, {
        mode: next.mode,
        preferredHeight: next.preferredHeight,
        enabled: true,
      });
    }
    if (targetSession) activePlayerId = targetSession.id;
    applySettingsToAllPlayers(true, targetSession || null);
    emitChange('settings-changed', targetSession || null);
  }

  root.addEventListener('message', (event) => {
    if (
      event.source !== root ||
      (TARGET_ORIGIN && TARGET_ORIGIN !== 'null' && event.origin !== TARGET_ORIGIN) ||
      !event.data ||
      event.data.channel !== MESSAGE_CHANNEL ||
      event.data.source !== 'isolated'
    ) {
      return;
    }

    const { type, payload } = event.data;

    if (type === MSG.SET_TAB_QUALITY && payload) {
      setTabQualitySelection(payload.mode, payload.preferredHeight, getActiveSession(), false);
      return;
    }

    if (type === MSG.SETTINGS_UPDATE && payload) {
      const next = sanitizeSettings(payload);
      const prev = settings;
      settings = next;

      // Initial hydration from chrome.storage.sync (important on cold Chrome start if default
      // changed from a non-Patreon tab before closing Chrome): adopt unless user already clicked here.
      if (!hasHydratedInitialSync) {
        hasHydratedInitialSync = true;
        if (!userSetTabQuality) {
          if (playerMap.size > 0 || tabQuality) {
            tabQuality = { mode: next.mode, preferredHeight: next.preferredHeight };
          }
          if (
            prev.mode !== next.mode ||
            prev.preferredHeight !== next.preferredHeight ||
            prev.enabled !== next.enabled ||
            prev.allowLowerQuality !== next.allowLowerQuality ||
            prev.switchStyle !== next.switchStyle ||
            prev.showPlayerOverlay !== next.showPlayerOverlay ||
            prev.autoHideOverlay !== next.autoHideOverlay
          ) {
            applySettingsToAllPlayers(false);
            emitChange('settings-hydrated', null);
          }
        }
        return;
      }

      // Subsequent updates from other tabs or Options:
      // Always sync global behavior flags (enabled, allowLowerQuality, switchStyle, overlay UI),
      // while keeping this tab's active video quality isolated once a player is active on this tab.
      const globalBehaviorChanged =
        prev.enabled !== next.enabled ||
        prev.allowLowerQuality !== next.allowLowerQuality ||
        prev.switchStyle !== next.switchStyle ||
        prev.showPlayerOverlay !== next.showPlayerOverlay ||
        prev.autoHideOverlay !== next.autoHideOverlay;

      if (
        tabQuality &&
        tabQuality.mode !== MODES.AUTO &&
        prev.allowLowerQuality !== next.allowLowerQuality
      ) {
        tabQuality = {
          mode: next.allowLowerQuality ? MODES.CAP : MODES.LOCK,
          preferredHeight: tabQuality.preferredHeight,
        };
      }

      const hasActiveTabVideo = Boolean(tabQuality || playerMap.size > 0);
      if (!hasActiveTabVideo) {
        if (JSON.stringify(prev) !== JSON.stringify(next)) {
          emitChange('settings-synced', null);
        }
        return;
      }

      if (globalBehaviorChanged) {
        applySettingsToAllPlayers(false);
        emitChange('settings-synced', null);
      }
      return;
    }

    if (type === MSG.PING_STATE) {
      scanForVideos();
      flushStateNow();
    }
  });

  postToBridge(MSG.REQUEST_SETTINGS, null);
  initObserver();

  // ---------------------------------------------------------------------------
  // 7. Public Engine API for player-ui.js
  // ---------------------------------------------------------------------------
  const engineApi = Object.freeze({
    getSettings: () => Object.assign({}, getTabEffectiveSettings()),
    getPlayers: () => Array.from(playerMap.values()),
    isSessionVisible: isSessionVisibleInViewport,
    setPlayerQuality: (session, mode, preferredHeight) => {
      setTabQualitySelection(mode, preferredHeight, session || null, true);
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    scanNow: scanForVideos,
  });

  Object.defineProperty(root, '__PQC_ENGINE__', {
    value: engineApi,
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
