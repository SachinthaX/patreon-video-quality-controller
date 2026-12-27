/**
 * HLS Master Playlist (.m3u8) parser, rendition selector, smart reorderer, and strict filter.
 * Pure logic with zero DOM dependency so it can be unit-tested standalone.
 */
(function (root) {
  'use strict';

  if (root.__PQC_MANIFEST__) return;

  const MODES = (root.__PQC_SHARED__ && root.__PQC_SHARED__.MODES) || {
    AUTO: 'auto',
    CAP: 'cap',
    LOCK: 'lock',
  };

  /**
   * Parse an attribute list such as:
   * BANDWIDTH=2100000,RESOLUTION=854x480,CODECS="avc1.4d401f,mp4a.40.2",AUDIO="audio-0"
   */
  function parseAttributes(attrString) {
    const attrs = {};
    if (!attrString) return attrs;
    const regex = /([A-Z0-9-]+)=("([^"]*)"|([^,]*))/g;
    let match;
    while ((match = regex.exec(attrString)) !== null) {
      const key = match[1];
      const val = match[3] !== undefined ? match[3] : match[4];
      attrs[key] = val;
    }
    return attrs;
  }

  /**
   * Normalize display quality tier (e.g. 1920x1080 -> 1080, 1080x1920 portrait -> 1080).
   */
  function normalizeQualityHeight(width, height) {
    const w = Number(width) || 0;
    const h = Number(height) || 0;
    if (w > 0 && h > 0) {
      return Math.min(w, h);
    }
    return h || w || 0;
  }

  /**
   * Quick test to check if a text payload is an HLS master playlist containing variants.
   */
  function isMasterPlaylist(text) {
    if (typeof text !== 'string' || text.length < 16) return false;
    const trimmed = text.trimStart();
    return trimmed.startsWith('#EXTM3U') && text.includes('#EXT-X-STREAM-INF');
  }

  /**
   * Parse an HLS master playlist into header lines, variant entries, and trailing lines.
   */
  function parseMasterPlaylist(text, sourceUrl) {
    if (!isMasterPlaylist(text)) return null;

    const lineBreak = text.includes('\r\n') ? '\r\n' : '\n';
    const rawLines = text.split(/\r?\n/);

    const nonVariantLines = []; // Preserves line index order via slots
    const variants = [];

    let i = 0;
    let firstVariantSlot = -1;

    while (i < rawLines.length) {
      const line = rawLines[i];
      const trimmed = line.trim();

      if (trimmed.startsWith('#EXT-X-STREAM-INF:')) {
        if (firstVariantSlot === -1) {
          firstVariantSlot = nonVariantLines.length;
        }
        const attrPart = trimmed.slice('#EXT-X-STREAM-INF:'.length);
        const attrs = parseAttributes(attrPart);

        let width = 0;
        let height = 0;
        if (attrs.RESOLUTION) {
          const dims = attrs.RESOLUTION.toLowerCase().split('x');
          if (dims.length === 2) {
            width = parseInt(dims[0], 10) || 0;
            height = parseInt(dims[1], 10) || 0;
          }
        }

        const bandwidth = parseInt(attrs.BANDWIDTH, 10) || 0;
        const avgBandwidth = parseInt(attrs['AVERAGE-BANDWIDTH'], 10) || bandwidth;
        const frameRate = parseFloat(attrs['FRAME-RATE']) || 0;
        const codecs = attrs.CODECS || '';
        const qualityHeight = normalizeQualityHeight(width, height);

        // Find the associated URI line (next non-empty, non-comment line)
        const extraBlockLines = [line];
        let uri = '';
        let j = i + 1;
        while (j < rawLines.length) {
          const nextLine = rawLines[j];
          const nextTrimmed = nextLine.trim();
          extraBlockLines.push(nextLine);
          if (nextTrimmed && !nextTrimmed.startsWith('#')) {
            uri = nextTrimmed;
            j++;
            break;
          }
          j++;
        }

        variants.push({
          index: variants.length,
          width,
          height,
          qualityHeight,
          bandwidth,
          avgBandwidth,
          frameRate,
          codecs,
          audioGroup: attrs.AUDIO || '',
          uri,
          lines: extraBlockLines,
          attrs,
        });

        i = j;
      } else {
        nonVariantLines.push(line);
        i++;
      }
    }

    if (variants.length === 0) return null;

    // Build deduplicated sorted quality tiers (highest -> lowest) for UI display
    const tierMap = new Map();
    for (const v of variants) {
      const q = v.qualityHeight;
      if (!q) continue;
      const existing = tierMap.get(q);
      if (!existing || v.bandwidth > existing.bandwidth) {
        tierMap.set(q, {
          height: q,
          width: v.width,
          rawHeight: v.height,
          bandwidth: v.bandwidth,
          avgBandwidth: v.avgBandwidth,
          frameRate: v.frameRate,
          codecs: v.codecs,
        });
      }
    }

    const tiers = Array.from(tierMap.values()).sort((a, b) => b.height - a.height);

    return {
      sourceUrl: sourceUrl || '',
      lineBreak,
      firstVariantSlot: firstVariantSlot === -1 ? nonVariantLines.length : firstVariantSlot,
      nonVariantLines,
      variants,
      tiers,
    };
  }

  /**
   * Choose the best matching target height from a list of available heights (e.g. [1080, 720, 480, 360]).
   * - In CAP mode: highest available <= targetHeight (fallback: lowest available if all exceed cap).
   * - In LOCK mode: exact match if available; otherwise highest available <= targetHeight,
   *   or nearest available if targetHeight is below all available renditions.
   */
  function resolveTargetHeight(availableHeights, preferredHeight, mode) {
    if (!availableHeights || availableHeights.length === 0) return 0;
    const uniqueSortedAsc = Array.from(
      new Set(availableHeights.filter((h) => Number.isFinite(h) && h > 0))
    ).sort((a, b) => a - b);

    if (uniqueSortedAsc.length === 0) return 0;
    if (!preferredHeight || preferredHeight <= 0 || mode === MODES.AUTO) return 0;

    // Exact match
    if (uniqueSortedAsc.includes(preferredHeight)) {
      return preferredHeight;
    }

    // All candidates <= preferredHeight
    const belowOrEqual = uniqueSortedAsc.filter((h) => h <= preferredHeight);
    if (mode === MODES.CAP) {
      // Never exceed the cap if a lower rendition exists
      return belowOrEqual.length > 0 ? belowOrEqual[belowOrEqual.length - 1] : uniqueSortedAsc[0];
    }

    // LOCK mode: find nearest height, breaking ties in favor of lower (saves data)
    let best = uniqueSortedAsc[0];
    let bestDist = Math.abs(best - preferredHeight);
    for (let i = 1; i < uniqueSortedAsc.length; i++) {
      const candidate = uniqueSortedAsc[i];
      const dist = Math.abs(candidate - preferredHeight);
      if (dist < bestDist) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best;
  }

  /**
   * Reassemble an HLS master playlist using a chosen subset/order of variants,
   * preserving all #EXT-X-MEDIA audio/subtitle lines and header tags untouched.
   */
  function serializeMasterPlaylist(parsed, selectedVariants) {
    const before = parsed.nonVariantLines.slice(0, parsed.firstVariantSlot);
    const after = parsed.nonVariantLines.slice(parsed.firstVariantSlot);
    const variantLines = [];
    for (const v of selectedVariants) {
      for (const l of v.lines) {
        variantLines.push(l);
      }
    }
    return before.concat(variantLines, after).join(parsed.lineBreak);
  }

  /**
   * Transform a master playlist according to settings:
   * - If enabled === false or mode === 'auto': returns original text untouched.
   * - If strictManifestFilter === true:
   *     * LOCK mode: keeps ONLY variants matching the resolved target height.
   *     * CAP mode: keeps ONLY variants with qualityHeight <= resolved target height.
   * - If strictManifestFilter === false (Smooth Engine default):
   *     * Keeps ALL variants (so mid-playback upgrading to 1080p works smoothly with zero reload!),
   *       but REORDERS variants so the target rendition appears FIRST (helping hls.js start Segment #0
   *       at the desired quality instead of wasting an initial high-res burst).
   */
  function transformMasterPlaylist(text, settings, sourceUrl) {
    const parsed = parseMasterPlaylist(text, sourceUrl);
    if (!parsed) {
      return { text, parsed: null, modified: false, action: 'passthrough' };
    }

    if (!settings || !settings.enabled || settings.mode === MODES.AUTO || !settings.preferredHeight) {
      return { text, parsed, modified: false, action: 'auto' };
    }

    const availableHeights = parsed.variants.map((v) => v.qualityHeight).filter((h) => h > 0);
    const resolvedHeight = resolveTargetHeight(availableHeights, settings.preferredHeight, settings.mode);
    if (!resolvedHeight) {
      return { text, parsed, modified: false, action: 'unresolved' };
    }

    if (settings.strictManifestFilter) {
      let kept;
      if (settings.mode === MODES.LOCK) {
        kept = parsed.variants.filter((v) => v.qualityHeight === resolvedHeight);
      } else {
        kept = parsed.variants.filter((v) => v.qualityHeight > 0 && v.qualityHeight <= resolvedHeight);
      }

      // Safety guard: never return an empty variant list
      if (kept.length === 0) {
        kept = [parsed.variants[0]];
      }

      // Put resolvedHeight first so playback starts cleanly on target
      kept.sort((a, b) => {
        const aMatch = a.qualityHeight === resolvedHeight ? 0 : 1;
        const bMatch = b.qualityHeight === resolvedHeight ? 0 : 1;
        if (aMatch !== bMatch) return aMatch - bMatch;
        return a.bandwidth - b.bandwidth;
      });

      return {
        text: serializeMasterPlaylist(parsed, kept),
        parsed,
        modified: true,
        action: settings.mode === MODES.LOCK ? 'strict-lock' : 'strict-cap',
        resolvedHeight,
        keptCount: kept.length,
      };
    }

    // Smooth Engine Mode: keep every variant intact, place target first for low-waste initial startup
    const reordered = parsed.variants.slice().sort((a, b) => {
      const aMatch = a.qualityHeight === resolvedHeight ? 0 : 1;
      const bMatch = b.qualityHeight === resolvedHeight ? 0 : 1;
      if (aMatch !== bMatch) return aMatch - bMatch;
      return a.qualityHeight - b.qualityHeight;
    });

    return {
      text: serializeMasterPlaylist(parsed, reordered),
      parsed,
      modified: true,
      action: 'reorder-start',
      resolvedHeight,
      keptCount: reordered.length,
    };
  }

  const api = Object.freeze({
    parseAttributes,
    normalizeQualityHeight,
    isMasterPlaylist,
    parseMasterPlaylist,
    resolveTargetHeight,
    serializeMasterPlaylist,
    transformMasterPlaylist,
  });

  Object.defineProperty(root, '__PQC_MANIFEST__', {
    value: api,
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
