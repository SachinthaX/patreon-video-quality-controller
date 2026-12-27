/**
 * MAIN-world Streaming Engine & Smooth Quality Controller.
 *
 * 1. Intercepts fetch() and XMLHttpRequest at document_start to read Mux/Patreon .m3u8 manifests,
 *    reorder Segment #0 startup quality, and measure real video segment bytes.
 * 2. Captures Patreon's privately-bundled hls.js instance via a self-unhooking bootstrap trap
 *    (restoring native Function.prototype.bind immediately after patching Hls.prototype.attachMedia),
 *    with W3C videoRenditions as fallback for Mux Elements.
 * 3. Switches quality smoothly mid-playback without reloads and tracks live data savings.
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
  let latestManifest = null;

  const playerMap = new Map();
  let playerIdSeq = 1;
  let activePlayerId = null;

  const telemetry = {
    xhrBytes: 0,
    perfBytes: 0,
    measuredBytes: 0,
    estimatedBytes: 0,
    estimatedSavedBytes: 0,
    watchedSeconds: 0,
  };

  function recordXhrBytes(bytes) {
    if (Number.isFinite(bytes) && bytes > 0) {
      telemetry.xhrBytes += bytes;
      telemetry.measuredBytes = Math.max(telemetry.xhrBytes, telemetry.perfBytes);
    }
  }

  function recordPerfBytes(bytes) {
    if (Number.isFinite(bytes) && bytes > 0) {
      telemetry.perfBytes += bytes;
      telemetry.measuredBytes = Math.max(telemetry.xhrBytes, telemetry.perfBytes);
    }
  }

  const listeners = new Set();

  function emitChange(reason, playerSession) {
    for (const fn of listeners) {
      try {
        fn(reason, playerSession || null);
      } catch (_) {}
    }
    scheduleTelemetryReport();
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
  // 2. Network-layer HLS .m3u8 sniffer & segment byte tracker
  // ---------------------------------------------------------------------------
  function looksLikeHlsUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.toLowerCase();
    return (
      lower.includes('.m3u8') ||
      lower.includes('stream.mux.com') ||
      lower.includes('mux.com/') ||
      lower.includes('/playlist')
    );
  }

  function looksLikeVideoSegmentUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.toLowerCase();
    return (
      lower.includes('.m4s') ||
      lower.includes('.ts') ||
      lower.includes('.cmfv') ||
      lower.includes('chunk-') ||
      (lower.includes('mux.com') &&
        !lower.includes('.m3u8') &&
        !lower.includes('.vtt') &&
        !lower.includes('.jpg') &&
        !lower.includes('.png'))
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
    const result = manifestApi.transformMasterPlaylist(text, settings, url);
    if (result.parsed) {
      registerParsedManifest(result.parsed, url);
    }
    return result;
  }

  if (typeof root.fetch === 'function') {
    const origFetch = root.fetch;
    root.fetch = async function pqcFetch(input) {
      const url = typeof input === 'string' ? input : input && input.url ? input.url : '';
      const response = await origFetch.apply(this, arguments);

      try {
        const contentType = (response.headers && response.headers.get('content-type')) || '';
        const maybeM3u8 =
          looksLikeHlsUrl(url) ||
          contentType.toLowerCase().includes('mpegurl') ||
          contentType.toLowerCase().includes('x-mpegurl');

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
        } else if (looksLikeVideoSegmentUrl(url) && response.ok) {
          const cl = parseInt(response.headers && response.headers.get('content-length'), 10);
          if (Number.isFinite(cl) && cl > 0) {
            recordXhrBytes(cl);
          }
        }
      } catch (_) {}

      return response;
    };
  }

  if (typeof root.XMLHttpRequest === 'function') {
    const XHRProto = root.XMLHttpRequest.prototype;
    const origOpen = XHRProto.open;
    const origSend = XHRProto.send;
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
              if ((this.responseType === '' || this.responseType === 'text') && this.__pqcTransformedText !== null) {
                return this.__pqcTransformedText;
              }
              return respDesc.get.call(this);
            },
          });
        } catch (_) {}
      }

      return origOpen.apply(this, arguments);
    };

    XHRProto.send = function pqcSend() {
      if (looksLikeVideoSegmentUrl(this.__pqcUrl)) {
        this.addEventListener('load', () => {
          try {
            const cl = parseInt(this.getResponseHeader('content-length'), 10);
            if (Number.isFinite(cl) && cl > 0) {
              recordXhrBytes(cl);
            } else if (this.response && this.response.byteLength) {
              recordXhrBytes(this.response.byteLength);
            }
          } catch (_) {}
        });
      }
      return origSend.apply(this, arguments);
    };
  }

  if (typeof root.PerformanceObserver === 'function') {
    try {
      const perfObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.transferSize > 0 && looksLikeVideoSegmentUrl(entry.name)) {
            recordPerfBytes(entry.transferSize);
          }
        }
      });
      perfObs.observe({ type: 'resource', buffered: false });
    } catch (_) {}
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
        const candidate = el._hls || el.hls || (el.media && (el.media._hls || el.media.hls || el.media.engine));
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
  const discoveredHlsPool = new Set();
  const patchedHlsProtos = new WeakSet();

  function registerCapturedHls(hls, media) {
    if (!hls) return;
    discoveredHlsPool.add(hls);
    const targetMedia = media || hls._media || hls.media || null;
    if (targetMedia && targetMedia.tagName === 'VIDEO') {
      capturedHlsInstances.set(targetMedia, hls);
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
    if (!proto || patchedHlsProtos.has(proto) || typeof proto.attachMedia !== 'function') return false;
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
            if (patchHlsPrototype(Object.getPrototypeOf(candidate))) {
              Function.prototype.bind = origBind;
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
        if (src.includes('youtube.com/embed') || src.includes('youtube-nocookie.com/embed')) return 'YouTube';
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
      this.isSwitching = false;
      this.lastTime = 0;
      this.applyingLock = false;
      this.destroyed = false;
      this.abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;

      this.discoveryTicks = 0;
      this.discoveryTimer = setInterval(() => this.tryDiscoverEngine(), 350);

      this.bindVideoEvents();
      this.tryDiscoverEngine();
    }

    getEffectivePolicy() {
      if (!settings.enabled) {
        return { mode: MODES.AUTO, preferredHeight: 0, switchStyle: settings.switchStyle };
      }
      return {
        mode: settings.mode,
        preferredHeight: settings.preferredHeight,
        switchStyle: settings.switchStyle,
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

    bindHlsDirect(hls) {
      if (!hls || this.hlsBound) return;
      this.engine = { type: 'hls.js', hls, host: this.host };
      this.engineType = 'hls.js';
      this.attachHlsListeners(hls);
      this.applyQualityPolicy(false);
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

      let directHls = capturedHlsInstances.get(this.video);
      if (!directHls && discoveredHlsPool.size > 0) {
        for (const h of discoveredHlsPool) {
          if (h && (h._media === this.video || h.media === this.video)) {
            directHls = h;
            capturedHlsInstances.set(this.video, h);
            break;
          }
        }
      }
      if (directHls && !this.hlsBound) {
        this.bindHlsDirect(directHls);
        clearInterval(this.discoveryTimer);
        return;
      }

      const detected = detectFallbackEngine(this.video);
      if (detected) {
        const isUpgrade = !this.engine || (this.engine.type !== 'hls.js' && detected.type === 'hls.js');
        if (isUpgrade) {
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
        const switchedHeight = level ? manifestApi.normalizeQualityHeight(level.width, level.height) : 0;

        if (this.pendingTargetHeight && switchedHeight === this.pendingTargetHeight) {
          this.isSwitching = false;
          this.pendingTargetHeight = 0;
        }

        const policy = this.getEffectivePolicy();
        if (!this.applyingLock && settings.enabled && policy.mode !== MODES.AUTO && policy.preferredHeight > 0) {
          const tiers = this.getAvailableTiers();
          const resolved = manifestApi.resolveTargetHeight(
            tiers.map((t) => t.height),
            policy.preferredHeight,
            policy.mode
          );
          if (policy.mode === MODES.LOCK && resolved && switchedHeight && switchedHeight !== resolved && hls.autoLevelEnabled) {
            this.applyQualityPolicy(false);
          } else if (policy.mode === MODES.CAP && resolved && switchedHeight && switchedHeight > resolved) {
            this.applyQualityPolicy(false);
          }
        }

        emitChange('level-switched', this);
      };

      const onFragLoaded = (_evt, data) => {
        try {
          const bytes =
            (data && data.payload && data.payload.byteLength) ||
            (data && data.frag && data.frag.stats && (data.frag.stats.loaded || data.frag.stats.total)) ||
            0;
          if (bytes > 0) recordXhrBytes(bytes);
        } catch (_) {}
      };

      this.hlsHandlers = { hls, onManifestParsed, onLevelSwitched, onFragLoaded };

      try {
        hls.on('hlsManifestParsed', onManifestParsed);
        hls.on('hlsLevelSwitched', onLevelSwitched);
        hls.on('hlsFragLoaded', onFragLoaded);
      } catch (_) {}
    }

    attachRenditionsListeners(renditions) {
      if (this.renditionsBound || !renditions || typeof renditions.addEventListener !== 'function') return;
      this.renditionsBound = true;
      const opts = this.abortCtrl ? { signal: this.abortCtrl.signal } : undefined;
      try {
        renditions.addEventListener('addrendition', () => {
          this.applyQualityPolicy(false);
          emitChange('renditions-updated', this);
        }, opts);
        renditions.addEventListener('change', () => {
          this.isSwitching = false;
          this.pendingTargetHeight = 0;
          emitChange('rendition-changed', this);
        }, opts);
      } catch (_) {}
    }

    bindVideoEvents() {
      const v = this.video;
      const opts = this.abortCtrl ? { signal: this.abortCtrl.signal } : undefined;

      v.addEventListener('play', () => {
        activePlayerId = this.id;
        this.lastTime = v.currentTime || 0;
        this.tryDiscoverEngine();
        this.applyQualityPolicy(false);
        emitChange('play', this);
      }, opts);

      v.addEventListener('loadedmetadata', () => {
        this.tryDiscoverEngine();
        this.applyQualityPolicy(false);
        emitChange('loadedmetadata', this);
      }, opts);

      v.addEventListener('resize', () => {
        const playingH = this.getPlayingHeight();
        if (this.pendingTargetHeight && playingH === this.pendingTargetHeight) {
          this.isSwitching = false;
          this.pendingTargetHeight = 0;
        }
        emitChange('video-resize', this);
      }, opts);

      v.addEventListener('timeupdate', () => {
        if (v.paused || v.ended) return;
        const now = v.currentTime || 0;
        const delta = now - this.lastTime;
        this.lastTime = now;

        if (delta > 0 && delta < 3) {
          telemetry.watchedSeconds += delta;
          const activeBps = this.getActiveBitrate();
          const maxBps = this.getMaxBitrate();
          if (activeBps > 0) {
            telemetry.estimatedBytes += (activeBps / 8) * delta;
          }
          if (maxBps > 0 && activeBps > 0 && maxBps > activeBps) {
            telemetry.estimatedSavedBytes += ((maxBps - activeBps) / 8) * delta;
          }
          scheduleTelemetryReport();
        }
      }, opts);

      v.addEventListener('seeking', () => {
        this.lastTime = v.currentTime || 0;
      }, opts);
    }

    getAvailableTiers() {
      const tierMap = new Map();

      if (this.engine && this.engine.type === 'hls.js' && Array.isArray(this.engine.hls.levels)) {
        this.engine.hls.levels.forEach((lvl, index) => {
          const height = manifestApi.normalizeQualityHeight(lvl.width, lvl.height);
          if (!height) return;
          const bitrate = lvl.bitrate || (lvl.attrs && parseInt(lvl.attrs.BANDWIDTH, 10)) || 0;
          const existing = tierMap.get(height);
          if (!existing || bitrate > existing.bandwidth) {
            tierMap.set(height, { height, width: lvl.width || 0, bandwidth: bitrate, levelIndex: index });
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

    getActiveBitrate() {
      if (this.engine && this.engine.type === 'hls.js') {
        const idx = this.engine.hls.currentLevel >= 0 ? this.engine.hls.currentLevel : this.engine.hls.loadLevel;
        const lvl = this.engine.hls.levels && this.engine.hls.levels[idx];
        if (lvl && lvl.bitrate) return lvl.bitrate;
      }
      const playingH = this.getPlayingHeight();
      const match = this.getAvailableTiers().find((t) => t.height === playingH);
      return match ? match.bandwidth : 0;
    }

    getMaxBitrate() {
      return this.getAvailableTiers().reduce((max, t) => Math.max(max, t.bandwidth || 0), 0);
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
        if (this.engine && this.engine.type === 'hls.js') {
          const hls = this.engine.hls;
          if (!hls.levels || hls.levels.length === 0) return;

          if (policy.mode === MODES.AUTO || !resolvedHeight) {
            hls.autoLevelCapping = -1;
            if (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
              hls.currentLevel = -1;
            } else {
              hls.nextLevel = -1;
            }
            this.isSwitching = false;
            this.pendingTargetHeight = 0;
          } else if (policy.mode === MODES.CAP) {
            const capIdx = this.findBestHlsLevelIndex(resolvedHeight, MODES.CAP);
            if (capIdx >= 0) {
              hls.autoLevelCapping = capIdx;
              if (hls.currentLevel === -1 && 'startLevel' in hls) {
                try { hls.startLevel = capIdx; } catch (_) {}
              }
              const currentlyAboveCap = this.getPlayingHeight() > resolvedHeight;
              if (currentlyAboveCap && policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
                hls.currentLevel = -1;
              } else {
                hls.nextLevel = -1;
              }
              this.isSwitching = currentlyAboveCap;
              this.pendingTargetHeight = currentlyAboveCap ? resolvedHeight : 0;
            }
          } else if (policy.mode === MODES.LOCK) {
            const targetIdx = this.findBestHlsLevelIndex(resolvedHeight, MODES.LOCK);
            if (targetIdx >= 0) {
              hls.autoLevelCapping = -1;
              if (hls.currentLevel === -1 && 'startLevel' in hls) {
                try { hls.startLevel = targetIdx; } catch (_) {}
              }
              const playingH = this.getPlayingHeight();
              const alreadyPinned =
                !hls.autoLevelEnabled && hls.currentLevel === targetIdx && hls.nextLevel === targetIdx;

              if (!alreadyPinned) {
                if (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
                  hls.currentLevel = targetIdx;
                } else {
                  hls.nextLevel = targetIdx;
                }
              }
              const needsSwitch = Boolean(playingH && playingH !== resolvedHeight);
              this.isSwitching = needsSwitch;
              this.pendingTargetHeight = needsSwitch ? resolvedHeight : 0;
            }
          }
          return;
        }

        if (this.engine && this.engine.type === 'videoRenditions' && this.engine.renditions) {
          const list = this.engine.renditions;
          if (list.length === 0) return;

          if (policy.mode === MODES.AUTO || !resolvedHeight) {
            list.selectedIndex = -1;
            this.isSwitching = false;
            this.pendingTargetHeight = 0;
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
              const needsSwitch = this.getPlayingHeight() !== resolvedHeight;
              this.isSwitching = needsSwitch;
              this.pendingTargetHeight = needsSwitch ? resolvedHeight : 0;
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
      const activeBitrate = this.getActiveBitrate();
      const maxBitrate = this.getMaxBitrate();
      const resolvedTarget = manifestApi.resolveTargetHeight(
        tiers.map((t) => t.height),
        policy.preferredHeight,
        policy.mode
      );
      const savingsPercent =
        maxBitrate > 0 && activeBitrate > 0 && maxBitrate > activeBitrate
          ? Math.round(((maxBitrate - activeBitrate) / maxBitrate) * 100)
          : 0;

      return {
        id: this.id,
        engineType: this.engineType,
        playingHeight,
        videoWidth: this.video ? this.video.videoWidth || 0 : 0,
        videoHeight: this.video ? this.video.videoHeight || 0 : 0,
        activeBitrate,
        maxBitrate,
        savingsPercent,
        isPlaying: Boolean(this.video && !this.video.paused && !this.video.ended),
        isSwitching: this.isSwitching,
        pendingTargetHeight: this.pendingTargetHeight,
        policyMode: policy.mode,
        preferredHeight: policy.preferredHeight,
        resolvedTarget,
        tiers,
      };
    }

    destroy() {
      this.destroyed = true;
      clearInterval(this.discoveryTimer);
      if (this.abortCtrl) {
        try { this.abortCtrl.abort(); } catch (_) {}
      }
      if (this.hlsHandlers && this.hlsHandlers.hls && typeof this.hlsHandlers.hls.off === 'function') {
        try {
          const { hls, onManifestParsed, onLevelSwitched, onFragLoaded } = this.hlsHandlers;
          hls.off('hlsManifestParsed', onManifestParsed);
          hls.off('hlsLevelSwitched', onLevelSwitched);
          hls.off('hlsFragLoaded', onFragLoaded);
          discoveredHlsPool.delete(hls);
        } catch (_) {}
      }
      playerMap.delete(this.video);
      if (activePlayerId === this.id) activePlayerId = null;
      emitChange('player-removed', this);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Targeted Video Scanner (avoids expensive querySelectorAll('*') sweeps)
  // ---------------------------------------------------------------------------
  const VIDEO_HOST_SELECTOR = 'video, mux-player, mux-video, hls-video';
  const observedRoots = new WeakSet();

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
      const obs = new MutationObserver(() => scheduleScan());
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
    setInterval(scanForVideos, 3000);
  }

  // ---------------------------------------------------------------------------
  // 6. Telemetry Reporting & Bridge Messaging
  // ---------------------------------------------------------------------------
  let reportTimer = null;

  function getActiveSession() {
    for (const s of playerMap.values()) {
      if (s.video && !s.video.paused && !s.video.ended) {
        activePlayerId = s.id;
        return s;
      }
    }
    if (activePlayerId) {
      for (const s of playerMap.values()) {
        if (s.id === activePlayerId) return s;
      }
    }
    const first = playerMap.values().next();
    return first.done ? null : first.value;
  }

  function buildTelemetryPayload() {
    const active = getActiveSession();
    return {
      playerCount: playerMap.size,
      activePlayer: active ? active.getSnapshot() : null,
      embedProvider: playerMap.size === 0 ? detectEmbeddedProvider() : null,
      telemetry: {
        measuredBytes: Math.round(telemetry.measuredBytes),
        estimatedBytes: Math.round(telemetry.estimatedBytes),
        estimatedSavedBytes: Math.round(telemetry.estimatedSavedBytes),
        watchedSeconds: Math.round(telemetry.watchedSeconds),
      },
    };
  }

  function scheduleTelemetryReport() {
    if (reportTimer) return;
    reportTimer = setTimeout(() => {
      reportTimer = null;
      postToBridge(MSG.TELEMETRY_UPDATE, buildTelemetryPayload());
    }, 350);
  }

  function applySettingsToAllPlayers(userInitiated) {
    for (const session of playerMap.values()) {
      session.applyQualityPolicy(userInitiated);
    }
  }

  function updateGlobalSettings(patch, userInitiated) {
    settings = sanitizeSettings(Object.assign({}, settings, patch));
    try {
      if (root.localStorage) {
        root.localStorage.setItem(LOCAL_CACHE_KEY, JSON.stringify(settings));
      }
    } catch (_) {}
    postToBridge(MSG.UPDATE_SETTINGS, patch);
    applySettingsToAllPlayers(Boolean(userInitiated));
    emitChange('settings-changed', null);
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

    if (type === MSG.SETTINGS_UPDATE && payload) {
      const next = sanitizeSettings(payload);
      if (JSON.stringify(next) === JSON.stringify(settings)) return;
      settings = next;
      applySettingsToAllPlayers(true);
      emitChange('settings-synced', null);
      return;
    }

    if (type === MSG.COMMAND && payload) {
      if (payload.action === 'PING_TELEMETRY') {
        scanForVideos();
        postToBridge(MSG.TELEMETRY_UPDATE, buildTelemetryPayload());
        return;
      }
      if (payload.action === 'RESET_STATS') {
        telemetry.xhrBytes = 0;
        telemetry.perfBytes = 0;
        telemetry.measuredBytes = 0;
        telemetry.estimatedBytes = 0;
        telemetry.estimatedSavedBytes = 0;
        telemetry.watchedSeconds = 0;
        emitChange('stats-reset', null);
      }
    }
  });

  postToBridge(MSG.REQUEST_SETTINGS, null);
  initObserver();

  // ---------------------------------------------------------------------------
  // 7. Public Engine API for player-ui.js
  // ---------------------------------------------------------------------------
  const engineApi = Object.freeze({
    getSettings: () => Object.assign({}, settings),
    getPlayers: () => Array.from(playerMap.values()),
    setPlayerQuality: (_session, mode, preferredHeight) => {
      updateGlobalSettings({ mode, preferredHeight, enabled: true }, true);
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
