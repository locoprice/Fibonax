#!/usr/bin/env node
// Builds the Xcode project that wraps the extension for Safari (macOS only).
//
// Apple's safari-web-extension-converter (ships with Xcode) writes a small Mac
// app plus its Safari extension into safari/. The project points at the files
// in extension/ instead of copying them, so extension/ stays the one source:
// an edit there shows in Safari on the next Xcode build, with no rebuild of
// the project. Run it again only when the manifest's files or permissions
// change. safari/ is generated and stays out of git.
//
// Run (on a Mac with Xcode 15 or later):
//   node scripts/build-safari.js
//   node scripts/build-safari.js --bundle-id com.example.Fibonax
//
// The steps after it (signing, running, the App Store) are in docs/SAFARI.md.

const { spawnSync } = require('child_process');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXT = path.join(ROOT, 'extension');
const OUT = path.join(ROOT, 'safari');
const DEFAULT_BUNDLE_ID = 'com.fibonax.Fibonax';

function fail(msg) {
  console.error('X ' + msg);
  process.exit(1);
}

const args = process.argv.slice(2);
const idAt = args.indexOf('--bundle-id');
const bundleId = idAt === -1 ? DEFAULT_BUNDLE_ID : args[idAt + 1];
if (!bundleId || !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundleId)) {
  fail('--bundle-id needs a reverse-domain name, like com.fibonax.Fibonax');
}

if (process.platform !== 'darwin') {
  fail('The Safari project can only be built on a Mac with Xcode. See docs/SAFARI.md.');
}

const gate = spawnSync(process.execPath, [path.join(__dirname, 'check-safari.js')], { stdio: 'inherit' });
if (gate.status !== 0) fail('Fix the Safari checks above first.');

const run = spawnSync('xcrun', [
  'safari-web-extension-converter', EXT,
  '--project-location', OUT,
  '--app-name', 'Fibonax',
  '--bundle-identifier', bundleId,
  '--swift',
  '--macos-only',
  '--no-open',
  '--no-prompt',
  '--force'
], { stdio: 'inherit' });

if (run.error) fail('Could not run xcrun. Install Xcode, then run: xcode-select --install');
if (run.status !== 0) fail('The converter stopped with an error (see above).');

console.log('\nXcode project ready: ' + path.join(OUT, 'Fibonax', 'Fibonax.xcodeproj'));
console.log('Next: open it in Xcode, pick your team under Signing, then Product > Run. See docs/SAFARI.md.');
