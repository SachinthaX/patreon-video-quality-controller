/**
 * HLS Master Playlist (.m3u8) parser, rendition selector, and startup variant reorderer.
 * Pure logic with zero DOM dependency.
 */
(function (root) {
  'use strict';

  if (root.__PQC_MANIFEST__) return;

  const MODES = (root.__PQC_SHARED__ && root.__PQC_SHARED__.MODES) || {
    AUTO: 'auto',
    CAP: 'cap',
    LOCK: 'lock',
  };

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

  function isMasterPlaylist(text) {
    if (typeof text !== 'string' || text.length < 16) return false;
    return text.trimStart().startsWith('#EXTM3U') && text.includes('#EXT-X-STREAM-INF');
  }

  function parseMasterPlaylist(text, sourceUrl) {
    if (!isMasterPlaylist(text)) return null;

    const lineBreak = text.includes('\r\n') ? '\r\n' : '\n';
    const rawLines = text.split(/\r?\n/);

    const nonVariantLines = [];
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
        const attrs = parseAttributes(trimmed.slice('#EXT-X-STREAM-INF:'.length));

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
        const frameRate = parseFloat(attrs['FRAME-RATE']) || 0;
        const qualityHeight = normalizeQualityHeight(width, height);

        const blockLines = [line];
        let j = i + 1;
        while (j < rawLines.length) {
          const nextLine = rawLines[j];
          const nextTrimmed = nextLine.trim();
          blockLines.push(nextLine);
          if (nextTrimmed && !nextTrimmed.startsWith('#')) {
            j++;
            break;
          }
          j++;
        }

        variants.push({
          width,
          height,
          qualityHeight,
          bandwidth,
          frameRate,
          lines: blockLines,
        });

        i = j;
      } else {
        nonVariantLines.push(line);
        i++;
      }
    }

    if (variants.length === 0) return null;

    const tierMap = new Map();
    for (const v of variants) {
      const q = v.qualityHeight;
      if (!q) continue;
      const existing = tierMap.get(q);
      if (!existing || v.bandwidth > existing.bandwidth) {
        tierMap.set(q, {
          height: q,
          width: v.width,
          bandwidth: v.bandwidth,
          frameRate: v.frameRate || 0,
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
   * Resolve best target height from available heights:
   * - CAP: highest available <= preferredHeight (fallback: lowest available).
   * - LOCK: exact match if present; otherwise nearest available (tie-break lower to save data).
   */
  function resolveTargetHeight(availableHeights, preferredHeight, mode) {
    if (!availableHeights || availableHeights.length === 0) return 0;
    const uniqueAsc = Array.from(
      new Set(availableHeights.filter((h) => Number.isFinite(h) && h > 0))
    ).sort((a, b) => a - b);

    if (uniqueAsc.length === 0 || !preferredHeight || preferredHeight <= 0 || mode === MODES.AUTO) {
      return 0;
    }

    if (uniqueAsc.includes(preferredHeight)) {
      return preferredHeight;
    }

    if (mode === MODES.CAP) {
      const belowOrEqual = uniqueAsc.filter((h) => h <= preferredHeight);
      return belowOrEqual.length > 0 ? belowOrEqual[belowOrEqual.length - 1] : uniqueAsc[0];
    }

    let best = uniqueAsc[0];
    let bestDist = Math.abs(best - preferredHeight);
    for (let i = 1; i < uniqueAsc.length; i++) {
      const candidate = uniqueAsc[i];
      const dist = Math.abs(candidate - preferredHeight);
      if (dist < bestDist) {
        best = candidate;
        bestDist = dist;
      }
    }
    return best;
  }

  function serializeMasterPlaylist(parsed, orderedVariants) {
    const before = parsed.nonVariantLines.slice(0, parsed.firstVariantSlot);
    const after = parsed.nonVariantLines.slice(parsed.firstVariantSlot);
    const variantLines = [];
    for (const v of orderedVariants) {
      for (const l of v.lines) {
        variantLines.push(l);
      }
    }
    return before.concat(variantLines, after).join(parsed.lineBreak);
  }

  /**
   * Keeps all variants intact (so mid-playback upgrading to 1080p works smoothly with zero reload)
   * while reordering the target rendition first so Segment #0 avoids a 1080p burst.
   */
  function transformMasterPlaylist(text, settings, sourceUrl) {
    const parsed = parseMasterPlaylist(text, sourceUrl);
    if (!parsed) {
      return { text, parsed: null, modified: false, action: 'passthrough' };
    }

    if (
      !settings ||
      !settings.enabled ||
      settings.mode === MODES.AUTO ||
      !settings.preferredHeight
    ) {
      return { text, parsed, modified: false, action: 'auto' };
    }

    const availableHeights = parsed.variants.map((v) => v.qualityHeight).filter((h) => h > 0);
    const resolvedHeight = resolveTargetHeight(
      availableHeights,
      settings.preferredHeight,
      settings.mode
    );
    if (!resolvedHeight) {
      return { text, parsed, modified: false, action: 'unresolved' };
    }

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
    normalizeQualityHeight,
    isMasterPlaylist,
    parseMasterPlaylist,
    resolveTargetHeight,
    transformMasterPlaylist,
  });

  Object.defineProperty(root, '__PQC_MANIFEST__', {
    value: api,
    configurable: false,
    enumerable: false,
    writable: false,
  });
})(typeof globalThis !== 'undefined' ? globalThis : self);
