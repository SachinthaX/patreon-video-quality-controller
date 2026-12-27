/**
 * MAIN-world Streaming Engine & Smooth Quality Controller.
 *
 * Architecture for zero-stutter switching + real data reduction:
 * 1. Intercepts fetch() and XMLHttpRequest at document_start to parse Mux/Patreon .m3u8 manifests,
 *    reorder Segment #0 startup quality, or enforce Strict Manifest Lock when requested.
 * 2. Discovers live playback engines across Shadow DOMs (<mux-player>, <mux-video>, <hls-video>,
 *    hls.js instances, W3C videoRenditions, Video.js VHS qualityLevels).
 * 3. Applies smooth mid-playback quality switches (Seamless nextLevel / Zero-Waste loadLevel /
 *    Instant currentLevel) and Data-Saver Caps (autoLevelCapping) without page reloads.
 * 4. Measures real transferred video segment bytes and calculates session bandwidth saved.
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

  // ---------------------------------------------------------------------------
  // 1. Synchronous settings bootstrap (runs before first .m3u8 request)
  // ---------------------------------------------------------------------------
  function readCachedSettings() {
    try {
      const raw = root.localStorage && root.localStorage.getItem(LOCAL_CACHE_KEY);
      if (raw) return sanitizeSettings(JSON.parse(raw));
    } catch (_) {
      // Ignore storage access failures
    }
    return sanitizeSettings(DEFAULT_SETTINGS);
  }

  let settings = readCachedSettings();

  // Captured master manifests keyed by normalized base URL (and ordered list of recent captures)
  const manifestRegistry = new Map();
  const recentManifests = [];
  let latestManifest = null;

  // Player session registry keyed by <video> element
  const playerMap = new Map();
  let playerIdSeq = 1;
  let activePlayerId = null;

  // Session data telemetry
  const telemetry = {
    xhrBytes: 0,           // Segment bytes observed via fetch / XHR responses
    perfBytes: 0,          // Segment bytes observed via PerformanceObserver
    measuredBytes: 0,      // Max of xhrBytes / perfBytes (prevents double-counting)
    estimatedBytes: 0,     // Fallback bitrate * watchedSeconds
    estimatedSavedBytes: 0, // Estimated bytes avoided vs max available rendition
    watchedSeconds: 0,
    startedAt: Date.now(),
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

  // Subscribers (e.g. player-ui.js)
  const listeners = new Set();

  function emitChange(reason, playerSession) {
    for (const fn of listeners) {
      try {
        fn(reason, playerSession || null);
      } catch (_) {
        // Isolate subscriber errors
      }
    }
    scheduleTelemetryReport();
  }

  const TARGET_ORIGIN = root.location && root.location.origin ? root.location.origin : '';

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
    } catch (_) {
      // Ignore detached window
    }
  }

  // ---------------------------------------------------------------------------
  // 2. Network-layer HLS .m3u8 sniffer & transformer (fetch + XMLHttpRequest)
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
      (lower.includes('mux.com') && !lower.includes('.m3u8') && !lower.includes('.vtt') && !lower.includes('.jpg') && !lower.includes('.png'))
    );
  }

  function registerParsedManifest(parsed, url) {
    if (!parsed || !parsed.tiers || parsed.tiers.length === 0) return;
    const entry = {
      url: url || '',
      parsed,
      tiers: parsed.tiers,
      capturedAt: Date.now(),
    };
    const key = (url || '').split('?')[0] || 'manifest_' + Date.now();
    manifestRegistry.set(key, entry);
    recentManifests.push(entry);
    if (recentManifests.length > 20) recentManifests.shift();
    latestManifest = entry;

    // Attach manifest info to any existing player that does not yet have tiers
    for (const session of playerMap.values()) {
      session.attachManifestHint(entry);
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

  // Hook window.fetch
  if (typeof root.fetch === 'function') {
    const origFetch = root.fetch;
    root.fetch = async function pqcFetch(input, init) {
      const url = typeof input === 'string' ? input : input && input.url ? input.url : '';
      const response = await origFetch.apply(this, arguments);

      try {
        const contentType = (response.headers && response.headers.get('content-type')) || '';
        const maybeM3u8 =
          looksLikeHlsUrl(url) ||
          contentType.toLowerCase().includes('mpegurl') ||
          contentType.toLowerCase().includes('x-mpegurl');

        if (maybeM3u8 && response.ok && response.status === 200) {
          const clone = response.clone();
          const bodyText = await clone.text();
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
      } catch (_) {
        // Always fail open so playback is never disrupted
      }

      return response;
    };
  }

  // Hook XMLHttpRequest (hls.js default XHRLoader uses XHR)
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
          if (xhr.__pqcProcessed) return;
          if (xhr.readyState < 4) return;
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
          } catch (_) {
            // Fail open
          }
        };

        try {
          Object.defineProperty(this, 'responseText', {
            configurable: true,
            get() {
              computeTransformed(this);
              if (this.__pqcTransformedText !== null) {
                return this.__pqcTransformedText;
              }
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
        } catch (_) {
          // Ignore if non-configurable
        }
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

  // Backup real transfer-size tracking via PerformanceObserver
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
    } catch (_) {
      // Ignore unsupported observer options
    }
  }

  // ---------------------------------------------------------------------------
  // 3. Engine Discovery Utilities (hls.js, Mux Elements, videoRenditions, Video.js)
  // ---------------------------------------------------------------------------
  function isHlsJsInstance(obj) {
    if (!obj || typeof obj !== 'object') return false;
    try {
      return (
        Array.isArray(obj.levels) &&
        typeof obj.autoLevelCapping === 'number' &&
        typeof obj.loadLevel === 'number' &&
        typeof obj.on === 'function'
      );
    } catch (_) {
      return false;
    }
  }

  function findHlsOnObject(obj, depth) {
    if (!obj || typeof obj !== 'object' || depth > 3) return null;
    if (isHlsJsInstance(obj)) return obj;

    // Fast path for known Mux / hls-video / custom wrapper properties
    const fastKeys = ['_hls', 'hls', 'hlsInstance', 'engine', 'media', 'nativeEl', 'player', 'tech_'];
    for (const key of fastKeys) {
      try {
        const val = obj[key];
        if (!val || typeof val !== 'object') continue;
        if (isHlsJsInstance(val)) return val;
        if (depth < 2 && key !== 'nativeEl') {
          const nested = findHlsOnObject(val, depth + 1);
          if (nested) return nested;
        }
      } catch (_) {}
    }

    // Shallow duck-type scan over own properties (catches minified/renamed wrappers)
    if (depth <= 1) {
      let keys = [];
      try {
        keys = Object.getOwnPropertyNames(obj);
      } catch (_) {
        return null;
      }
      for (const k of keys) {
        if (k === 'parentNode' || k === 'parentElement' || k === 'ownerDocument' || k === 'window') continue;
        if (k.startsWith('__pqc')) continue;
        try {
          const val = obj[k];
          if (!val || typeof val !== 'object') continue;
          if (isHlsJsInstance(val)) return val;

          // Inspect React Fiber hooks/refs on wrapper elements (covers custom React hls.js players)
          if (k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$')) {
            let fiber = val;
            for (let hop = 0; hop < 4 && fiber; hop++) {
              let hook = fiber.memoizedState;
              let hookSteps = 0;
              while (hook && hookSteps < 15) {
                const candidate = hook.memoizedState;
                if (candidate && typeof candidate === 'object') {
                  if (isHlsJsInstance(candidate)) return candidate;
                  if (candidate.current && isHlsJsInstance(candidate.current)) return candidate.current;
                }
                hook = hook.next;
                hookSteps++;
              }
              fiber = fiber.return;
            }
          }
        } catch (_) {}
      }
    }

    return null;
  }

  function collectHostChain(videoEl) {
    const chain = [videoEl];
    let node = videoEl;
    let steps = 0;
    while (node && steps < 12) {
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
    // Prefer Mux outer custom elements or media-controller or video-js container
    const preferredTags = ['MUX-PLAYER', 'MEDIA-CONTROLLER', 'MUX-VIDEO', 'HLS-VIDEO'];
    for (const tag of preferredTags) {
      const hit = chain.find((el) => el && el.tagName === tag);
      if (hit) return hit;
    }
    // Patreon custom React player root (holds both <video> and .controls-container)
    const patreonRoot = chain.find(
      (el) =>
        el &&
        el.tagName === 'DIV' &&
        typeof el.className === 'string' &&
        (el.className.includes('player') ||
          el.className.includes('videoRoot') ||
          (el.querySelector && el.querySelector('.controls-container')))
    );
    if (patreonRoot) return patreonRoot;

    const vjs = chain.find((el) => el && el.classList && el.classList.contains('video-js'));
    if (vjs) return vjs;

    // Fallback: closest positioned wrapper matching video dimensions
    const parent = videoEl.parentElement;
    return parent || videoEl;
  }

  function detectEngine(videoEl) {
    const chain = collectHostChain(videoEl);

    // Priority 1: Direct hls.js instance anywhere in the host chain
    for (const el of chain) {
      const hls = findHlsOnObject(el, 0);
      if (hls) {
        return { type: 'hls.js', hls, host: el };
      }
    }

    // Priority 2: W3C / Mux Elements videoRenditions API
    for (const el of chain) {
      try {
        if (el.videoRenditions && typeof el.videoRenditions.selectedIndex === 'number') {
          return { type: 'videoRenditions', renditions: el.videoRenditions, host: el };
        }
      } catch (_) {}
    }

    // Priority 3: Video.js / VHS qualityLevels()
    for (const el of chain) {
      try {
        const player = el.player || (root.videojs && el.id && root.videojs.getPlayer && root.videojs.getPlayer(el.id));
        if (player && typeof player.qualityLevels === 'function') {
          return { type: 'videojs', player, qualityLevels: player.qualityLevels(), host: el };
        }
      } catch (_) {}
    }

    return null;
  }

  // Capture BOTH globally-exposed Hls AND privately-bundled Hls (e.g. Next.js Turbopack/Webpack)
  const capturedHlsInstances = new WeakMap();
  const discoveredHlsPool = new Set();
  const patchedHlsProtos = new WeakSet();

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

  // Self-unhooking Function.prototype.bind bootstrap trap:
  // Captures privately-bundled hls.js instances on first controller initialization
  // (e.g. BufferController/FpsController calling fn.bind(this) where this.hls is the Hls instance),
  // patches Hls.prototype.attachMedia once, and immediately restores native Function.prototype.bind!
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
            if (patchHlsPrototype(proto)) {
              // Restore native bind immediately - zero ongoing overhead
              Function.prototype.bind = origBind;
            }
            registerCapturedHls(candidate, candidate._media || candidate.media);
          } catch (_) {}
        }
      }
      return origBind.apply(this, arguments);
    };
  }

  // Hook customElements.define so Mux/HLS elements are spotted immediately upon mount
  if (root.customElements && typeof root.customElements.define === 'function') {
    const origDefine = root.customElements.define.bind(root.customElements);
    root.customElements.define = function pqcDefine(name, ctor, options) {
      if (typeof name === 'string' && /(mux|hls|media-controller|video)/i.test(name) && ctor && ctor.prototype) {
        const origConnected = ctor.prototype.connectedCallback;
        ctor.prototype.connectedCallback = function pqcConnected() {
          const res = origConnected ? origConnected.apply(this, arguments) : undefined;
          setTimeout(scanForVideos, 50);
          setTimeout(scanForVideos, 400);
          return res;
        };
      }
      return origDefine(name, ctor, options);
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Per-Video PlayerSession (Engine Adapter + Smooth Switching + Telemetry)
  // ---------------------------------------------------------------------------
  class PlayerSession {
    constructor(videoEl) {
      this.id = 'pqc_player_' + playerIdSeq++;
      this.video = videoEl;
      this.host = findOuterPlayerHost(videoEl);
      this.engine = null;
      this.engineType = 'detecting';
      this.hlsBound = false;
      this.renditionsBound = false;
      this.manifestHint = latestManifest;

      // Per-player quality override (inherits global settings unless overridden locally)
      this.localOverride = null; // { mode, preferredHeight } or null
      this.pendingTargetHeight = 0;
      this.isSwitching = false;
      this.lastTime = 0;
      this.applyingLock = false;
      this.destroyed = false;

      // Retry discovery briefly as Mux mounts its shadow DOM & initializes hls.js asynchronously
      this.discoveryTicks = 0;
      this.discoveryTimer = setInterval(() => this.tryDiscoverEngine(), 350);

      this.bindVideoEvents();
      this.tryDiscoverEngine();
    }

    getEffectivePolicy() {
      if (!settings.enabled) {
        return { mode: MODES.AUTO, preferredHeight: 0, switchStyle: settings.switchStyle };
      }
      if (this.localOverride) {
        return {
          mode: this.localOverride.mode,
          preferredHeight: this.localOverride.preferredHeight,
          switchStyle: settings.switchStyle,
        };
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
      // If we are in fallback mode, apply policy once manifest arrives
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
        if (!this.video.isConnected && this.discoveryTicks > 10) {
          this.destroy();
        }
        return;
      }

      this.host = findOuterPlayerHost(this.video);
      this.discoveryTicks++;

      // Check captured Hls instances (both global & privately-bundled via attachMedia hook)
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

      const detected = detectEngine(this.video);
      if (detected) {
        // Upgrade from videoRenditions/manifest to hls.js if hls.js becomes available
        const isUpgrade =
          !this.engine ||
          (this.engine.type !== 'hls.js' && detected.type === 'hls.js');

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

      if (this.discoveryTicks > 40) {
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

        // Watchdog: enforce hard-lock or cap if Patreon's wrapper tries to reset hls.js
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

      const onLevelUpdated = () => {
        emitChange('level-updated', this);
      };

      const onFragLoaded = (_evt, data) => {
        try {
          const bytes =
            (data && data.payload && data.payload.byteLength) ||
            (data && data.frag && data.frag.stats && (data.frag.stats.loaded || data.frag.stats.total)) ||
            0;
          if (bytes > 0) {
            recordXhrBytes(bytes);
          }
        } catch (_) {}
      };

      try {
        hls.on('hlsManifestParsed', onManifestParsed);
        hls.on('hlsLevelSwitched', onLevelSwitched);
        hls.on('hlsLevelUpdated', onLevelUpdated);
        hls.on('hlsFragLoaded', onFragLoaded);
      } catch (_) {}
    }

    attachRenditionsListeners(renditions) {
      if (this.renditionsBound || !renditions || typeof renditions.addEventListener !== 'function') return;
      this.renditionsBound = true;

      const refresh = () => {
        this.applyQualityPolicy(false);
        emitChange('renditions-updated', this);
      };
      try {
        renditions.addEventListener('addrendition', refresh);
        renditions.addEventListener('change', () => {
          this.isSwitching = false;
          this.pendingTargetHeight = 0;
          emitChange('rendition-changed', this);
        });
      } catch (_) {}
    }

    bindVideoEvents() {
      const v = this.video;

      v.addEventListener('play', () => {
        activePlayerId = this.id;
        this.lastTime = v.currentTime || 0;
        this.tryDiscoverEngine();
        this.applyQualityPolicy(false);
        emitChange('play', this);
      });

      v.addEventListener('loadedmetadata', () => {
        this.tryDiscoverEngine();
        this.applyQualityPolicy(false);
        emitChange('loadedmetadata', this);
      });

      v.addEventListener('resize', () => {
        const playingH = this.getPlayingHeight();
        if (this.pendingTargetHeight && playingH === this.pendingTargetHeight) {
          this.isSwitching = false;
          this.pendingTargetHeight = 0;
        }
        emitChange('video-resize', this);
      });

      v.addEventListener('timeupdate', () => {
        if (v.paused || v.ended) return;
        const now = v.currentTime || 0;
        const delta = now - this.lastTime;
        this.lastTime = now;

        // Accumulate clean playback seconds (ignore seeks)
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
      });

      v.addEventListener('seeking', () => {
        this.lastTime = v.currentTime || 0;
      });
    }

    /**
     * Returns deduplicated available quality tiers sorted highest -> lowest.
     */
    getAvailableTiers() {
      const tierMap = new Map();

      if (this.engine && this.engine.type === 'hls.js' && Array.isArray(this.engine.hls.levels)) {
        this.engine.hls.levels.forEach((lvl, index) => {
          const height = manifestApi.normalizeQualityHeight(lvl.width, lvl.height);
          if (!height) return;
          const bitrate = lvl.bitrate || (lvl.attrs && parseInt(lvl.attrs.BANDWIDTH, 10)) || 0;
          const existing = tierMap.get(height);
          if (!existing || bitrate > existing.bandwidth) {
            tierMap.set(height, {
              height,
              width: lvl.width || 0,
              rawHeight: lvl.height || height,
              bandwidth: bitrate,
              frameRate: lvl.frameRate || 0,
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
            tierMap.set(height, {
              height,
              width: r.width || 0,
              rawHeight: r.height || height,
              bandwidth: bitrate,
              frameRate: r.frameRate || 0,
              levelIndex: i,
            });
          }
        }
      } else if (this.engine && this.engine.type === 'videojs' && this.engine.qualityLevels) {
        const ql = this.engine.qualityLevels;
        for (let i = 0; i < ql.length; i++) {
          const r = ql[i];
          const height = manifestApi.normalizeQualityHeight(r.width, r.height);
          if (!height) continue;
          const bitrate = r.bitrate || 0;
          const existing = tierMap.get(height);
          if (!existing || bitrate > existing.bandwidth) {
            tierMap.set(height, {
              height,
              width: r.width || 0,
              rawHeight: r.height || height,
              bandwidth: bitrate,
              levelIndex: i,
            });
          }
        }
      }

      // Supplement or fallback using captured .m3u8 manifest tiers
      if (tierMap.size === 0 && this.manifestHint && this.manifestHint.tiers) {
        for (const t of this.manifestHint.tiers) {
          tierMap.set(t.height, Object.assign({ levelIndex: -1 }, t));
        }
      }

      return Array.from(tierMap.values()).sort((a, b) => b.height - a.height);
    }

    getPlayingHeight() {
      // Actual decoded video frame resolution is the single source of truth
      if (this.video && this.video.videoWidth > 0 && this.video.videoHeight > 0) {
        return manifestApi.normalizeQualityHeight(this.video.videoWidth, this.video.videoHeight);
      }
      if (this.engine && this.engine.type === 'hls.js') {
        const idx = this.engine.hls.currentLevel;
        const lvl = this.engine.hls.levels && this.engine.hls.levels[idx];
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
      const tiers = this.getAvailableTiers();
      const match = tiers.find((t) => t.height === playingH);
      return match ? match.bandwidth : 0;
    }

    getMaxBitrate() {
      const tiers = this.getAvailableTiers();
      if (tiers.length === 0) return 0;
      return tiers.reduce((max, t) => Math.max(max, t.bandwidth || 0), 0);
    }

    /**
     * Find all level indices matching a condition in hls.js
     */
    findBestHlsLevelIndex(targetHeight, mode) {
      if (!this.engine || this.engine.type !== 'hls.js') return -1;
      const levels = this.engine.hls.levels || [];
      if (levels.length === 0) return -1;

      const heights = levels.map((l) => manifestApi.normalizeQualityHeight(l.width, l.height));
      const resolvedHeight = manifestApi.resolveTargetHeight(heights, targetHeight, mode);
      if (!resolvedHeight) return -1;

      // Pick the highest-bitrate level that matches resolvedHeight (or highest <= resolvedHeight for CAP)
      let bestIdx = -1;
      let bestBitrate = -1;
      for (let i = 0; i < levels.length; i++) {
        const h = manifestApi.normalizeQualityHeight(levels[i].width, levels[i].height);
        if (h === resolvedHeight) {
          const br = levels[i].bitrate || 0;
          if (br >= bestBitrate) {
            bestBitrate = br;
            bestIdx = i;
          }
        }
      }
      return bestIdx;
    }

    /**
     * Apply the active quality policy smoothly without disrupting playback.
     * @param {boolean} userInitiated - True when user explicitly clicked a quality option
     */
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
        // ---- Adapter 1: hls.js (Best smooth mid-playback experience) ----
        if (this.engine && this.engine.type === 'hls.js') {
          const hls = this.engine.hls;
          if (!hls.levels || hls.levels.length === 0) return;

          if (policy.mode === MODES.AUTO || !resolvedHeight) {
            hls.autoLevelCapping = -1;
            if (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
              hls.currentLevel = -1;
            } else if (policy.switchStyle === SWITCH_STYLES.ZERO_WASTE) {
              hls.loadLevel = -1;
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
                // Flush forward buffer & drop immediately while staying in Auto-Capped mode
                hls.currentLevel = -1;
              } else if (policy.switchStyle === SWITCH_STYLES.ZERO_WASTE) {
                hls.loadLevel = -1;
              } else {
                hls.nextLevel = -1;
              }

              if (currentlyAboveCap) {
                this.isSwitching = true;
                this.pendingTargetHeight = resolvedHeight;
              } else {
                this.isSwitching = false;
                this.pendingTargetHeight = 0;
              }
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
                !hls.autoLevelEnabled &&
                hls.currentLevel === targetIdx &&
                hls.nextLevel === targetIdx;

              if (!alreadyPinned) {
                if (policy.switchStyle === SWITCH_STYLES.INSTANT && userInitiated) {
                  hls.currentLevel = targetIdx;
                } else if (policy.switchStyle === SWITCH_STYLES.ZERO_WASTE) {
                  hls.loadLevel = targetIdx;
                } else {
                  // Default SEAMLESS: switch at next fragment boundary without stopping video
                  hls.nextLevel = targetIdx;
                }
              }

              if (playingH && playingH !== resolvedHeight) {
                this.isSwitching = true;
                this.pendingTargetHeight = resolvedHeight;
              } else {
                this.isSwitching = false;
                this.pendingTargetHeight = 0;
              }
            }
          }
          return;
        }

        // ---- Adapter 2: W3C / Mux Elements videoRenditions ----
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
              if (this.getPlayingHeight() !== resolvedHeight) {
                this.isSwitching = true;
                this.pendingTargetHeight = resolvedHeight;
              }
            }
          }
          return;
        }

        // ---- Adapter 3: Video.js / VHS qualityLevels() ----
        if (this.engine && this.engine.type === 'videojs' && this.engine.qualityLevels) {
          const ql = this.engine.qualityLevels;
          for (let i = 0; i < ql.length; i++) {
            const h = manifestApi.normalizeQualityHeight(ql[i].width, ql[i].height);
            if (policy.mode === MODES.AUTO || !resolvedHeight) {
              ql[i].enabled = true;
            } else if (policy.mode === MODES.CAP) {
              ql[i].enabled = h <= resolvedHeight;
            } else {
              ql[i].enabled = h === resolvedHeight;
            }
          }
          return;
        }

        // ---- Adapter 4: Strict Manifest Reload Fallback ----
        if (userInitiated && settings.strictManifestFilter) {
          this.seamlessSourceReload();
        }
      } finally {
        this.applyingLock = false;
        emitChange('policy-applied', this);
      }
    }

    /**
     * Seek-preserved stream reload used only when Strict Manifest Filter is active
     * and the player engine does not expose live level switching.
     */
    seamlessSourceReload() {
      const v = this.video;
      if (!v) return;
      const resumeTime = v.currentTime || 0;
      const wasPlaying = !v.paused && !v.ended;
      const playbackRate = v.playbackRate || 1;
      const host = this.host;

      // Trigger re-fetch on Mux element or video element
      try {
        if (host && (host.tagName === 'MUX-PLAYER' || host.tagName === 'MUX-VIDEO')) {
          const pbId = host.getAttribute('playback-id');
          if (pbId) {
            host.setAttribute('playback-id', pbId);
          } else if (host.src) {
            const s = host.src;
            host.src = '';
            host.src = s;
          }
        } else if (v.currentSrc && !v.currentSrc.startsWith('blob:')) {
          const s = v.currentSrc;
          v.src = s;
          v.load();
        }

        const onReady = () => {
          v.removeEventListener('loadedmetadata', onReady);
          if (resumeTime > 0.2) {
            try {
              v.currentTime = resumeTime;
            } catch (_) {}
          }
          v.playbackRate = playbackRate;
          if (wasPlaying) {
            v.play().catch(() => {});
          }
        };
        v.addEventListener('loadedmetadata', onReady);
      } catch (_) {}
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
        hasLocalOverride: Boolean(this.localOverride),
        tiers,
      };
    }

    destroy() {
      this.destroyed = true;
      clearInterval(this.discoveryTimer);
      playerMap.delete(this.video);
      if (activePlayerId === this.id) {
        activePlayerId = null;
      }
      emitChange('player-removed', this);
    }
  }

  // ---------------------------------------------------------------------------
  // 5. Recursive Shadow DOM Video Scanner & MutationObserver
  // ---------------------------------------------------------------------------
  const observedShadowRoots = new WeakSet();

  function walkForVideos(rootNode, found) {
    if (!rootNode) return;
    try {
      const videos = rootNode.querySelectorAll ? rootNode.querySelectorAll('video') : [];
      for (const v of videos) found.push(v);

      const all = rootNode.querySelectorAll ? rootNode.querySelectorAll('*') : [];
      for (const el of all) {
        if (el.shadowRoot) {
          observeRoot(el.shadowRoot);
          walkForVideos(el.shadowRoot, found);
        }
      }
    } catch (_) {}
  }

  function observeRoot(targetRoot) {
    if (!targetRoot || observedShadowRoots.has(targetRoot)) return;
    observedShadowRoots.add(targetRoot);
    try {
      const obs = new MutationObserver(() => {
        scheduleScan();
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
    }, 180);
  }

  function scanForVideos() {
    if (!document || !document.documentElement) return;
    const found = [];
    walkForVideos(document, found);

    // Clean up detached players
    for (const [videoEl, session] of playerMap.entries()) {
      if (!videoEl.isConnected) {
        session.destroy();
      }
    }

    // Register newly found videos (skip tiny preview/background loops if < 100px unless Mux host)
    for (const videoEl of found) {
      if (playerMap.has(videoEl)) continue;
      const session = new PlayerSession(videoEl);
      playerMap.set(videoEl, session);
      if (!activePlayerId) activePlayerId = session.id;
      emitChange('player-added', session);
    }
  }

  // Start observing as soon as DOM exists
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
    // Periodic safety scan for lazy shadow roots on SPA transitions
    setInterval(scanForVideos, 2500);
  }

  // ---------------------------------------------------------------------------
  // 6. Telemetry Reporting & Command Handling (Popup <-> MAIN World)
  // ---------------------------------------------------------------------------
  let reportTimer = null;

  function getActiveSession() {
    // Prefer currently playing video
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
    const players = Array.from(playerMap.values()).map((s) => s.getSnapshot());

    return {
      playerCount: players.length,
      activePlayer: active ? active.getSnapshot() : null,
      players,
      capturedManifests: recentManifests.length,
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

  // Listen to strictly validated same-origin bridge messages from ISOLATED world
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
      if (JSON.stringify(next) === JSON.stringify(settings)) {
        return;
      }
      const prevStrict = settings.strictManifestFilter;
      settings = next;
      // Clear local overrides when user applies global settings from toolbar toolbox
      for (const s of playerMap.values()) {
        s.localOverride = null;
      }
      applySettingsToAllPlayers(true);
      if (prevStrict !== settings.strictManifestFilter && settings.strictManifestFilter) {
        const active = getActiveSession();
        if (active && active.engineType === 'manifest') {
          active.seamlessSourceReload();
        }
      }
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
        return;
      }
      if (payload.action === 'SET_QUALITY') {
        const patch = {};
        if (payload.mode) patch.mode = payload.mode;
        if (typeof payload.preferredHeight === 'number') patch.preferredHeight = payload.preferredHeight;
        updateGlobalSettings(patch, true);
        return;
      }
      if (payload.action === 'RELOAD_STREAM') {
        const active = getActiveSession();
        if (active) active.seamlessSourceReload();
      }
    }
  });

  // Request latest synced chrome.storage settings from bridge right away
  postToBridge(MSG.REQUEST_SETTINGS, null);
  initObserver();

  // ---------------------------------------------------------------------------
  // 7. Public Engine API for player-ui.js
  // ---------------------------------------------------------------------------
  const engineApi = Object.freeze({
    getSettings: () => Object.assign({}, settings),
    updateGlobalSettings,
    getPlayers: () => Array.from(playerMap.values()),
    getPlayerForVideo: (videoEl) => playerMap.get(videoEl) || null,
    getTelemetry: () => Object.assign({}, telemetry),
    resetStats: () => {
      telemetry.xhrBytes = 0;
      telemetry.perfBytes = 0;
      telemetry.measuredBytes = 0;
      telemetry.estimatedBytes = 0;
      telemetry.estimatedSavedBytes = 0;
      telemetry.watchedSeconds = 0;
      emitChange('stats-reset', null);
    },
    setPlayerQuality: (session, mode, preferredHeight, persistGlobal) => {
      if (!session) return;
      if (persistGlobal || settings.rememberPreference) {
        // Clear local overrides and save globally
        for (const s of playerMap.values()) s.localOverride = null;
        updateGlobalSettings({ mode, preferredHeight, enabled: true }, true);
      } else {
        session.localOverride = { mode, preferredHeight };
        session.applyQualityPolicy(true);
      }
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
