# Fibonax on Safari

The extension in `extension/` is one source for Chrome and Safari. Safari loads it inside a small Mac app that Xcode builds. Nothing is copied: the Xcode project points at `extension/`.

## How it stays compatible

- **The `chrome.*` calls stay as they are.** Safari answers both `chrome.*` and `browser.*`, with callbacks or promises, so no polyfill and no rewrite to `browser.*`.
- **Manifest V3, service worker background.** Safari 15.4 and later run it. The CSP (`script-src 'self'`) needs no change.
- **Chrome-only APIs sit behind a check.** Today that is the offscreen page for the Pomodoro chime. On Safari the background asks the tab in front to play it (`shared/focus-timer.js`, played by `content/focus-break.js`).
- **`node scripts/check-safari.js`** runs in CI and fails when the extension calls an API Safari lacks, or a Chrome-only API outside its check. When it fails on a new API: guard it with a Safari path, or add the namespace to its list only after confirming Safari has it.

- **Idle detection is Chrome-only too.** On Safari the background refresh runs on every tick, and the Pomodoro timer does not start by itself.

## Build and run (a Mac with Xcode 15 or later)

1. Generate the Xcode project:
   ```bash
   node scripts/build-safari.js
   ```
   It runs the Safari checks, then Apple's `safari-web-extension-converter`, and writes `safari/Fibonax/Fibonax.xcodeproj`. The bundle ID defaults to `com.fibonax.Fibonax`; pass `--bundle-id <id>` to change it. Pick it once: it becomes part of the extension's Safari ID.
2. Open the project in Xcode. For both targets (the app and the extension), under **Signing & Capabilities**, pick your team.
3. Pick the **Fibonax (macOS)** scheme, then **Product > Run**. The Fibonax app opens; it only points to Safari's settings.
4. In Safari: **Settings > Advanced > Show features for web developers**. Then **Settings > Developer > Allow unsigned extensions** (only needed for a build without a team).
5. **Safari > Settings > Extensions**: turn on Fibonax, then set **Always Allow on Every Website**, so triggers expand on every page.

After an edit in `extension/`, build again in Xcode (Product > Run). Run `build-safari.js` again only when the manifest's files or permissions change. The converter's warning about the `offscreen` permission is expected: Safari ignores it.

## Known differences on Safari

- **Sign in with the email code in the popup.** The popup's dashboard sign-in opens `app.fibonax.com/extension-link`, which today says "Open this in Chrome". Making it work needs the Safari extension ID (bundle ID plus Apple team ID, like `com.fibonax.Fibonax.Extension (ABCDE12345)`) added to `app/src/lib/extensionId.ts`, and the page sending through `browser.runtime.sendMessage`, which is what Safari gives web pages.
- **The Pomodoro chime plays in the tab in front.** Safari may hold sound back on a tab the person has not clicked in yet, and Safari's own pages (the start page, settings) get no chime.
- **macOS only.** The project is built with `--macos-only`. An iPhone and iPad build would lose the keyboard shortcut and the right-click menu, and needs its own review.

## Shipping to the Mac App Store

Needs an Apple Developer Program account (99 USD a year). In Xcode: **Product > Archive**, then **Distribute App > App Store Connect**. The listing, screenshots and review happen in App Store Connect. The version shown there comes from `extension/manifest.json`.
