/**
 * Zero-dependency Node.js unit test suite for core extension logic.
 * Run with: node tests/unit_tests.js
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

function loadScripts(relPaths) {
  const sandbox = {};
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  for (const rel of relPaths) {
    const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    vm.runInContext(code, sandbox, { filename: rel });
  }
  return sandbox;
}

const env = loadScripts(['src/shared/constants.js', 'src/page/manifest-parser.js']);
const S = env.__PQC_SHARED__;
const M = env.__PQC_MANIFEST__;

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('   PASS: ' + name);
}

console.log('1. Testing constants.js (settings sanitization, migrations, display quality)...');

test('Default settings are valid and safe', () => {
  const s = S.sanitizeSettings({});
  assert.strictEqual(s.mode, 'cap');
  assert.strictEqual(s.preferredHeight, 480);
  assert.strictEqual(s.allowLowerQuality, true);
  assert.strictEqual(s.switchStyle, 'smooth');
  assert.strictEqual(s.enabled, true);
});

test('Legacy lock settings migrate allowLowerQuality to false', () => {
  const s = S.sanitizeSettings({ mode: 'lock', preferredHeight: 720 });
  assert.strictEqual(s.mode, 'lock');
  assert.strictEqual(s.preferredHeight, 720);
  assert.strictEqual(s.allowLowerQuality, false);
});

test('Legacy switchStyle values migrate cleanly to smooth', () => {
  assert.strictEqual(S.sanitizeSettings({ switchStyle: 'seamless' }).switchStyle, 'smooth');
  assert.strictEqual(S.sanitizeSettings({ switchStyle: 'zero-waste' }).switchStyle, 'smooth');
  assert.strictEqual(S.sanitizeSettings({ switchStyle: 'instant' }).switchStyle, 'instant');
});

test('Auto mode zeroes preferredHeight while preserving allowLowerQuality', () => {
  const s = S.sanitizeSettings({ mode: 'auto', preferredHeight: 1080, allowLowerQuality: false });
  assert.strictEqual(s.mode, 'auto');
  assert.strictEqual(s.preferredHeight, 0);
  assert.strictEqual(s.allowLowerQuality, false);
});

test('Toggling allowLowerQuality flips cap <-> lock when resolution is set', () => {
  const locked = S.sanitizeSettings({
    mode: 'cap',
    preferredHeight: 1080,
    allowLowerQuality: false,
  });
  assert.strictEqual(locked.mode, 'lock');

  const capped = S.sanitizeSettings({
    mode: 'lock',
    preferredHeight: 1080,
    allowLowerQuality: true,
  });
  assert.strictEqual(capped.mode, 'cap');
});

test('formatQualityLabel renders standard and 60fps labels cleanly', () => {
  assert.strictEqual(S.formatQualityLabel(0, 0), 'Auto');
  assert.strictEqual(S.formatQualityLabel(480, 30), '480p');
  assert.strictEqual(S.formatQualityLabel(1080, 29.97), '1080p');
  assert.strictEqual(S.formatQualityLabel(1080, 59.94), '1080p60');
  assert.strictEqual(S.formatQualityLabel(720, 60), '720p60');
});

test('resolveDisplayQuality respects playing state, 60fps, switching, and disabled fallback', () => {
  const playing60 = S.resolveDisplayQuality(
    { playingHeight: 1080, playingFrameRate: 60, isSwitching: false, pendingTargetHeight: 0 },
    S.DEFAULT_SETTINGS
  );
  assert.strictEqual(playing60.label, '1080p60');
  assert.strictEqual(playing60.isSwitching, false);

  const switching = S.resolveDisplayQuality(
    { playingHeight: 1080, playingFrameRate: 30, isSwitching: true, pendingTargetHeight: 480 },
    S.DEFAULT_SETTINGS
  );
  assert.strictEqual(switching.label, '1080p');
  assert.strictEqual(switching.isSwitching, true);
  assert.strictEqual(switching.pendingHeight, 480);

  const disabled = S.resolveDisplayQuality(null, {
    enabled: false,
    mode: 'cap',
    preferredHeight: 480,
  });
  assert.strictEqual(disabled.label, 'Auto');
});

console.log('2. Testing manifest-parser.js (landscape, portrait, 60fps, CAP/LOCK, reordering)...');

const SAMPLE_M3U8 = `#EXTM3U
#EXT-X-VERSION:4
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio-0",NAME="Default",DEFAULT=YES,URI="audio.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=400000,RESOLUTION=480x270,FRAME-RATE=30.000,AUDIO="audio-0"
270p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=854x480,FRAME-RATE=30.000,AUDIO="audio-0"
480p.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1280x720,FRAME-RATE=60.000,AUDIO="audio-0"
720p60.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6500000,RESOLUTION=1920x1080,FRAME-RATE=59.940,AUDIO="audio-0"
1080p60.m3u8`;

test('normalizeQualityHeight handles both landscape and vertical portrait videos', () => {
  assert.strictEqual(M.normalizeQualityHeight(1920, 1080), 1080);
  assert.strictEqual(M.normalizeQualityHeight(1080, 1920), 1080);
  assert.strictEqual(M.normalizeQualityHeight(480, 854), 480);
  assert.strictEqual(M.normalizeQualityHeight(0, 720), 720);
});

test('parseMasterPlaylist extracts tiers, bitrates, and frame rates sorted high to low', () => {
  const parsed = M.parseMasterPlaylist(SAMPLE_M3U8, 'https://stream.mux.com/test.m3u8');
  assert.ok(parsed);
  assert.deepStrictEqual(
    Array.from(parsed.tiers, (t) => t.height),
    [1080, 720, 480, 270]
  );
  assert.strictEqual(parsed.tiers[0].frameRate, 59.94);
  assert.strictEqual(parsed.tiers[1].frameRate, 60);
  assert.strictEqual(parsed.tiers[2].frameRate, 30);
});

test('resolveTargetHeight enforces CAP ceiling and LOCK nearest match', () => {
  const tiers = [270, 480, 720, 1080];
  assert.strictEqual(M.resolveTargetHeight(tiers, 540, 'cap'), 480);
  assert.strictEqual(M.resolveTargetHeight(tiers, 200, 'cap'), 270);
  assert.strictEqual(M.resolveTargetHeight(tiers, 600, 'lock'), 480);
  assert.strictEqual(M.resolveTargetHeight(tiers, 720, 'lock'), 720);
  assert.strictEqual(M.resolveTargetHeight(tiers, 480, 'auto'), 0);
});

test('transformMasterPlaylist reorders target rendition first while preserving all variants and audio', () => {
  const res = M.transformMasterPlaylist(
    SAMPLE_M3U8,
    { enabled: true, mode: 'cap', preferredHeight: 480 },
    'https://stream.mux.com/test.m3u8'
  );
  assert.strictEqual(res.modified, true);
  assert.strictEqual(res.action, 'reorder-start');
  assert.strictEqual(res.keptCount, 4);
  assert.ok(res.text.includes('#EXT-X-MEDIA:TYPE=AUDIO'));
  const firstStreamIdx = res.text.indexOf('#EXT-X-STREAM-INF:');
  const snippet = res.text.slice(firstStreamIdx, firstStreamIdx + 120);
  assert.ok(snippet.includes('854x480'), 'Expected 480p variant first, got: ' + snippet);
});

test('transformMasterPlaylist is a no-op when disabled or Auto', () => {
  const autoRes = M.transformMasterPlaylist(SAMPLE_M3U8, {
    enabled: true,
    mode: 'auto',
    preferredHeight: 0,
  });
  assert.strictEqual(autoRes.modified, false);

  const offRes = M.transformMasterPlaylist(SAMPLE_M3U8, {
    enabled: false,
    mode: 'cap',
    preferredHeight: 480,
  });
  assert.strictEqual(offRes.modified, false);
});

console.log('\nALL ' + passed + ' UNIT TESTS PASSED!');
