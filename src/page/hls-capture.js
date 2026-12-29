/**
 * MAIN-world Network & HLS.js Capture Layer.
 *
 * 1. Intercepts fetch() and XMLHttpRequest at document_start to read Mux/Patreon .m3u8 manifests
 *    and reorder Segment #0 startup quality while skipping binary media segments.
 * 2. Captures Patreon's privately-bundled hls.js instance via a self-unhooking bootstrap trap
 *    that patches Hls.prototype once and immediately restores native Function.prototype.bind.
 */
(function (root) {
  'use strict';

  const shared = root.__PQC_SHARED__;
  const manifestApi = root.__PQC_MANIFEST__;
  if (!shared || !manifestApi || root.__PQC_CAPTURE__) return;

  const { DEFAULT_SETTINGS } = shared;

  const BINARY_MEDIA_EXT_RE =
    /\.(ts|m4s|mp4|m4a|aac|cmfv|cmfa|vtt|jpg|jpeg|png|webp|gif|svg)(?:$|[?#])/i;

  let latestManifest = null;
  const callbacks = {
    getSettings: () => DEFAULT_SETTINGS,
    onManifestCaptured: null,
    onHlsCaptured: null,
  };

  function looksLikeHlsUrl(url) {
    if (!url || typeof url !== 'string') return false;
    const lower = url.toLowerCase();
    if (BINARY_MEDIA_EXT_RE.test(lower)) return false;
    return (
      lower.includes('.m3u8') || lower.includes('stream.mux.com/') || lower.includes('/playlist')
    );
  }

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

  function registerParsedManifest(parsed, url) {
    if (!parsed || !parsed.tiers || parsed.tiers.length === 0) return;
    latestManifest = {
      url: url || '',
      tiers: parsed.tiers,
      capturedAt: Date.now(),
    };
    if (typeof callbacks.onManifestCaptured === 'function') {
      try {
        callbacks.onManifestCaptured(latestManifest);
      } catch (_) {}
    }
  }

  function processManifestText(text, url) {
    if (!manifestApi.isMasterPlaylist(text)) {
      return { text, modified: false };
    }
    const effectiveSettings =
      typeof callbacks.getSettings === 'function' ? callbacks.getSettings() : DEFAULT_SETTINGS;
    const result = manifestApi.transformMasterPlaylist(text, effectiveSettings, url);
    if (result.parsed) {
      registerParsedManifest(result.parsed, url);
    }
    return result;
  }

  // ---------------------------------------------------------------------------
  // 1. Network-layer HLS .m3u8 sniffer & startup variant reorderer
  // ---------------------------------------------------------------------------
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
  // 2. Self-Unhooking Private hls.js Capture
  // ---------------------------------------------------------------------------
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
      if (typeof callbacks.onHlsCaptured === 'function') {
        try {
          callbacks.onHlsCaptured(hls, targetMedia);
        } catch (_) {}
      }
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

  function findLiveHlsForVideo(videoEl) {
    if (!videoEl) return null;
    let directHls = capturedHlsInstances.get(videoEl);
    if (directHls && directHls._media !== videoEl && directHls.media !== videoEl) {
      directHls = null;
    }
    if (!directHls && discoveredHlsPool.size > 0) {
      for (const h of discoveredHlsPool) {
        if (h && (h._media === videoEl || h.media === videoEl)) {
          directHls = h;
          capturedHlsInstances.set(videoEl, h);
          break;
        }
      }
    }
    return directHls || null;
  }

  function pruneDisconnectedPool() {
    if (discoveredHlsPool.size === 0) return;
    for (const h of discoveredHlsPool) {
      const m = h && (h._media || h.media);
      if (m && !m.isConnected) {
        discoveredHlsPool.delete(h);
      }
    }
  }

  function removeFromPool(hls) {
    if (hls) discoveredHlsPool.delete(hls);
  }

  function setCallbacks(next) {
    if (!next || typeof next !== 'object') return;
    if (typeof next.getSettings === 'function') callbacks.getSettings = next.getSettings;
    if (typeof next.onManifestCaptured === 'function') {
      callbacks.onManifestCaptured = next.onManifestCaptured;
    }
    if (typeof next.onHlsCaptured === 'function') callbacks.onHlsCaptured = next.onHlsCaptured;
  }

  const api = Object.freeze({
    looksLikeHlsUrl,
    looksLikeHlsInstance,
    setCallbacks,
    getLatestManifest: () => latestManifest,
    findLiveHlsForVideo,
    pruneDisconnectedPool,
    removeFromPool,
  });

  Object.defineProperty(root, '__PQC_CAPTURE__', {
    value: api,
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
