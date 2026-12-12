#!/usr/bin/env node
// SAFARI gate.
//
// The extension in extension/ is one source for Chrome and Safari. Safari runs
// the chrome.* calls as they are (it answers both chrome.* and browser.*, with
// callbacks or promises), but it lacks a few Chrome-only APIs. This gate keeps
// a new call from quietly breaking Safari:
//
//   1. every chrome.* API the extension calls is one Safari has, or one of the
//      Chrome-only APIs below, used only behind a check that it exists
//   2. the manifest asks Safari for nothing it cannot load
//   3. the Pomodoro chime has its Safari path (no offscreen pages there)
//
// Run: node scripts/check-safari.js        (any computer)
// Build the Xcode project: node scripts/build-safari.js (a Mac). See docs/SAFARI.md.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');

let failed = 0;
function check(name, ok, detail) {
  if (!ok) { console.error('X ' + name + (detail ? '\n    ' + detail : '')); failed++; return; }
  console.log('  ok  ' + name);
}

// Windows checkouts can hold CRLF while every committed blob is LF.
function readText(abs) {
  return fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
}

function listJs(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(function(e) {
    const abs = path.join(dir, e.name);
    if (e.isDirectory()) return listJs(abs);
    return e.name.endsWith('.js') ? [abs] : [];
  });
}

// The chrome.* namespaces Safari 17+ on macOS provides.
const SAFARI_NAMESPACES = [
  'action', 'alarms', 'commands', 'contextMenus', 'cookies', 'declarativeNetRequest',
  'i18n', 'menus', 'permissions', 'runtime', 'scripting', 'storage', 'tabs',
  'webNavigation', 'windows'
];
// Chrome-only calls, allowed only where a check sends Safari another way.
const CHROME_ONLY = ['chrome.offscreen', 'chrome.runtime.getContexts'];
// Also Chrome-only, and skipped wherever Safari lacks it.
const GUARDED = ['chrome.idle'];

// 1. The APIs.
const files = listJs(EXT);
const unknown = [];
const chromeOnlyAt = [];
files.forEach(function(abs) {
  const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
  // Comments name APIs too; only code counts.
  const code = readText(abs).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');
  (code.match(/\bchrome\.[A-Za-z]+(\.[A-Za-z]+)?/g) || []).forEach(function(hit) {
    const ns = hit.split('.')[1];
    if (CHROME_ONLY.concat(GUARDED).some(function(c) { return hit.indexOf(c) === 0; })) {
      chromeOnlyAt.push(rel);
    } else if (SAFARI_NAMESPACES.indexOf(ns) === -1) {
      unknown.push(rel + ': ' + hit);
    }
  });
});
check('every chrome.* API the extension calls exists in Safari',
  unknown.length === 0, Array.from(new Set(unknown)).join('\n    '));
check('Chrome-only APIs are used in the background only',
  chromeOnlyAt.every(function(rel) { return rel === 'extension/background/background.js'; }),
  Array.from(new Set(chromeOnlyAt)).join(', '));

const BG = readText(path.join(EXT, 'background', 'background.js'));
const chimeFn = (BG.match(/function sbFocusChime\(\) \{[\s\S]*?\n\}/) || [''])[0];
check('the offscreen chime sits behind a check that Safari sends to the tab',
  /^function sbFocusChime\(\) \{\n  if \(!chrome\.offscreen\) \{\n    sbFocusChimeInTab\(\);\n    return;\n  \}/.test(chimeFn));
const outside = BG.replace(chimeFn, '');
check('no Chrome-only call sits outside that check',
  !CHROME_ONLY.some(function(c) { return outside.indexOf(c + '.') !== -1 || outside.indexOf(c + '(') !== -1; }));

check('idle detection is skipped where Safari lacks it',
  (BG.match(/if \(chrome\.idle\) \{/g) || []).length === 2 &&
  (BG.match(/!chrome\.idle\b/g) || []).length === 2);

// 2. The manifest.
const manifest = JSON.parse(readText(path.join(EXT, 'manifest.json')));
check('Manifest V3', manifest.manifest_version === 3);
check('the background is a service worker (Safari 15.4+ runs it)',
  !!(manifest.background && manifest.background.service_worker) && !manifest.background.persistent);
// offscreen and idle are Chrome-only; Safari ignores them with a warning.
const SAFARI_PERMISSIONS = ['storage', 'activeTab', 'contextMenus', 'alarms', 'scripting', 'tabs', 'cookies', 'offscreen', 'idle'];
const extra = manifest.permissions.filter(function(p) { return SAFARI_PERMISSIONS.indexOf(p) === -1; });
check('every permission is one Safari knows or ignores', extra.length === 0, extra.join(', '));
check('externally_connectable carries matches only (all Safari reads)',
  Object.keys(manifest.externally_connectable || {}).every(function(k) { return k === 'matches'; }));

// 3. The chime's Safari path.
const js = manifest.content_scripts[0].js;
check('pages load the chime before the break screen',
  js.indexOf('shared/focus-timer.js') !== -1 && js.indexOf('shared/focus-timer.js') < js.indexOf('content/focus-break.js'));
const BREAK = readText(path.join(EXT, 'content', 'focus-break.js'));
check('the break screen plays the chime when asked',
  /msg\.type !== 'sb_focus_chime'/.test(BREAK) && /F\.playChime\(ctx\)/.test(BREAK));
check('the offscreen page loads the shared chime before its script',
  /<script src="\.\.\/shared\/focus-timer\.js"><\/script>\s*<script src="chime\.js"><\/script>/.test(readText(path.join(EXT, 'offscreen', 'chime.html'))));

if (failed) {
  console.error('\n' + failed + ' Safari check(s) failed.');
  process.exit(1);
}
console.log('\nSafari checks passed.');
