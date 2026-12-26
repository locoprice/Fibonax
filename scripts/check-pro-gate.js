// Pro lock gate (docs/pro-features/README.md).
//
// Six features call the AI service and cost real money per use: Ask
// Fibonax, Draft with AI, Translate from EN, Suggest labels, Improve with AI
// and Read a picture. Each runs only for a Pro account; anyone else sees it locked
// ("Available to Pro users soon") and cannot start a request. Add a picture (storage) is locked
// the same way; Use an email layout costs nothing to run and is on for
// everyone. Their switches live in app/src/lib/proFeatures.ts; the phone
// carries its own copy of the label and of the Ask and Picture switches. This
// pins what must agree:
//
//   1. One label, on the dashboard and on the phone.
//   2. The phone's Ask and Picture switches follow the dashboard's.
//   3. Every entry point reads its switch, and shows the lock.
//   4. A request can leave only from the one place that sits behind a switch:
//      a new caller of an AI function fails this gate until it is gated. The
//      phone may call one server function that is not AI, read-link (Fill
//      from link): it fetches a public web page and calls no AI service, so
//      it is free and has no switch. It is named, not matched by a pattern,
//      so every other new call still fails here.
//   5. The manual follows the switches: a feature's page is published while it
//      is on and kept unpublished while it is off ("document only what works").
//
// It does not forbid switching a feature on: that is a deliberate step, and
// the checks above say what has to move with it.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(ROOT, rel));

let failed = 0;
function check(name, ok, detail) {
  if (!ok) {
    console.error('X ' + name + (detail ? '\n    ' + detail : ''));
    failed++;
    return;
  }
  console.log('  ok  ' + name);
}

const LIB = read('app/src/lib/proFeatures.ts');
const MOBILE = read('app/public/mobile/index.html');
const DOCS_JSON = read('user-docs/docs.json');

// ── The switches ───────────────────────────────────────────────────────────
const FEATURES = ['ask', 'draft', 'translate', 'labels', 'review', 'picture', 'snippetPictures', 'emailLayout'];
const on = {};
for (const m of LIB.matchAll(/^\s*(ask|draft|translate|labels|review|picture|snippetPictures|emailLayout):\s*(true|false),/gm)) on[m[1]] = m[2] === 'true';
check('proFeatures.ts declares a switch for each of the eight features', FEATURES.every((f) => f in on), JSON.stringify(on));

// ── 1. One label ───────────────────────────────────────────────────────────
const label = (LIB.match(/export const PRO_SOON_LABEL = '([^']+)'/) || [])[1];
check('the dashboard label is "Available to Pro users soon"', label === 'Available to Pro users soon', String(label));
check('the phone shows the same words', MOBILE.includes("var PRO_SOON_LABEL='" + label + "';"));

// ── 1a. One switch for "Upgrade to Pro" ─────────────────────────────────────
// While payments are closed every lock says "Available to Pro users soon". When
// BILLING_OPEN (app/src/lib/billing.ts) is turned on, every lock says where to
// upgrade instead, on the dashboard and on the phone together.
const BILLING = read('app/src/lib/billing.ts');
const billingOpen = (BILLING.match(/export const BILLING_OPEN: boolean = (true|false);/) || [])[1];
check('the dashboard declares BILLING_OPEN', billingOpen !== undefined);
check('the phone\'s BILLING_OPEN is the dashboard\'s', MOBILE.includes('var BILLING_OPEN=' + billingOpen + ';'));
check('the phone points a locked feature at My Account once billing is open',
  MOBILE.includes("var PRO_UPGRADE_LABEL='Upgrade to Pro in My Account';") &&
  MOBILE.includes('function proLockLabel(){return BILLING_OPEN?PRO_UPGRADE_LABEL:PRO_SOON_LABEL;}'));
check('the dashboard points a locked feature at Settings once billing is open',
  BILLING.includes("export const PRO_UPGRADE_LABEL = 'Upgrade to Pro in Settings';") &&
  BILLING.includes('return BILLING_OPEN ? PRO_UPGRADE_LABEL : PRO_SOON_LABEL;'));
check('every locked control on the dashboard draws the lock through proLockLabel',
  read('app/src/components/shared/ProSoon.tsx').includes('{proLockLabel()}') &&
  read('app/src/components/shared/ProSoon.tsx').includes('label={proLockLabel()}'));

// ── 1b. One answer to a free account ────────────────────────────────────────
// The AI edge functions refuse an account that is not Pro (is_pro,
// 20261028150000_pro_plan.sql). The dashboard and the phone say why in the
// same words.
const EDGE_ERRORS = read('app/src/lib/api/edgeFunctionError.ts');
const proText = (EDGE_ERRORS.match(/export const AI_PRO_MESSAGE = '([^']+)'/) || [])[1];
const proCheckText = (EDGE_ERRORS.match(/export const AI_PRO_CHECK_MESSAGE = '([^']+)'/) || [])[1];
check('the phone says the same words as the dashboard to a free account',
  Boolean(proText) && MOBILE.includes("var AI_PRO_TEXT='" + proText + "';")
  && Boolean(proCheckText) && MOBILE.includes("var AI_PRO_CHECK_TEXT='" + proCheckText + "';"));
check('the phone answers pro_required in Ask and in Read a picture', (MOBILE.match(/ {2}pro_required:AI_PRO_TEXT,/g) || []).length === 2);
for (const fn of ['ask-sprintbrain', 'draft-with-ai', 'translate-body', 'suggest-labels', 'review-snippet', 'read-picture']) {
  const source = read('services/supabase/functions/' + fn + '/index.ts');
  const proAt = source.indexOf("userClient.rpc('is_pro')");
  const limitAt = source.indexOf("userClient.rpc('ai_call_allow'");
  check(fn + ' refuses a free account before it counts or calls the AI service',
    proAt !== -1 && limitAt !== -1 && proAt < limitAt && source.includes("json({ error: 'pro_required' }, 403)"));
}

// ── 2. The phone's switch ──────────────────────────────────────────────────
const phone = MOBILE.match(/var ASK_AVAILABLE=(true|false);/);
check('the phone has an Ask switch', phone !== null);
check('the phone Ask switch matches the dashboard\'s', phone !== null && (phone[1] === 'true') === on.ask,
  'phone ' + (phone && phone[1]) + ' vs dashboard ' + on.ask);
const phonePicture = MOBILE.match(/var PICTURE_AVAILABLE=(true|false);/);
check('the phone has a Picture switch', phonePicture !== null);
check('the phone Picture switch matches the dashboard\'s', phonePicture !== null && (phonePicture[1] === 'true') === on.picture,
  'phone ' + (phonePicture && phonePicture[1]) + ' vs dashboard ' + on.picture);

// ── 2b. Only a Pro account gets past a switch ─────────────────────────────
// A switch says a feature is built and deployed; the account's plan decides
// who may use it. Same rule as is_pro() on the server, on both surfaces.
check('the dashboard opens an AI feature only to a Pro account',
  /if \(FREE_FOR_ALL\.has\(feature\)\) return true;\s*return isProPlan\(/.test(LIB)
  && /const FREE_FOR_ALL: ReadonlySet<ProFeature> = new Set<ProFeature>\(\['emailLayout'\]\);/.test(LIB));
check('the phone opens Ask and Read a picture only to a Pro account',
  MOBILE.includes('function askOn(){return ASK_AVAILABLE&&isProAccount();}')
  && MOBILE.includes('function pictureOn(){return PICTURE_AVAILABLE&&isProAccount();}')
  && /function isProAccount\(\)\{[^}]*m\.plan!=='pro'[^}]*pro_until/.test(MOBILE));
check('the phone reads its switches only through the plan check',
  (MOBILE.match(/\bASK_AVAILABLE\b/g) || []).length === 2 && (MOBILE.match(/\bPICTURE_AVAILABLE\b/g) || []).length === 2);

// ── 3. Every entry point reads its switch and shows the lock ───────────────
const ENTRY_POINTS = [
  ['draft', 'app/src/components/shared/DraftWithAi.tsx'],
  ['translate', 'app/src/features/snippets/NewSnippetDialog.tsx'],
  ['labels', 'app/src/features/labels/LabelSuggestions.tsx'],
  ['review', 'app/src/features/snippets/SnippetQualityButton.tsx'],
  ['snippetPictures', 'app/src/features/snippets/NewSnippetDialog.tsx'],
  ['emailLayout', 'app/src/features/snippets/FormattedBodyBox.tsx'],
];
for (const [feature, file] of ENTRY_POINTS) {
  const source = read(file);
  check(file.split('/').pop() + ' reads the ' + feature + ' switch', source.includes("isProFeatureAvailable('" + feature + "')"));
  check(file.split('/').pop() + ' shows the lock and its tooltip', source.includes('<ProSoonLock') && source.includes('<ProSoon'));
}
// FiboChat's entry point is the search window every surface shares
// (extension/shared/command-palette.js). The window draws the lock itself, so
// each surface hands it the label, and the window refuses to ask while it has one.
const PALETTE = read('extension/shared/command-palette.js');
const PALETTE_HOST = read('app/src/features/search/CommandPalette.tsx');
check('CommandPalette.tsx reads the ask switch and hands the search window the lock',
  /get locked\(\) \{\s*return isProFeatureAvailable\('ask'\) \? '' : proLockLabel\(\);\s*\}/.test(PALETTE_HOST));
check('the phone hands the search window the same lock', MOBILE.includes("get locked(){return askOn()?'':proLockLabel();}"));
check('the search window shows the lock in plain sight', PALETTE.includes("'<p class=\"sbcp-ask-lock\">' + esc(locked) + '</p>'"));
check('the search window asks nothing while the lock is on', PALETTE.includes('if (!cfg.ask || cfg.ask.locked || text.length < askMin()) return;'));
check('the phone guards the question before any request', /function openAsk\(question\)\{\s*if\(!askOn\(\)\)return;/.test(MOBILE));
check('the phone says the label in plain sight, since a phone has no hover', MOBILE.includes(':proLockLabel();') || MOBILE.includes('?proLockLabel()'));
check('the phone reads no picture while its switch is off', /function readPicture\(file\)\{\s*if\(!pictureOn\(\)\|\|/.test(MOBILE));
check('a tap on the locked Read a picture row says the label', MOBILE.includes("if(!pictureOn()){showToast(proLockLabel());return;}"));
check('the locked Read a picture row shows the lock and the label in plain sight',
  MOBILE.includes('class="cap-pic-lock"') && MOBILE.includes("textContent=!pictureOn()?proLockLabel()"));
check('while locked, Save to Brain says how to copy a picture\'s text without it', MOBILE.includes("textContent=pictureOn()?'':PICTURE_TIP;"));

// ── 4. A request leaves from one place only ────────────────────────────────
function walk(dir, out = []) {
  for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir + '/' + entry.name;
    if (entry.isDirectory()) {
      if (entry.name === '__tests__' || entry.name === 'node_modules') continue;
      walk(rel, out);
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      out.push(rel);
    }
  }
  return out;
}
const SOURCES = walk('app/src');
const CALLERS = [
  ['draftApi.draft(', ['app/src/components/shared/DraftWithAi.tsx']],
  ['askApi.ask(', ['app/src/features/search/AskAnswer.tsx']],
  ['translateApi.translateBody(', ['app/src/features/snippets/NewSnippetDialog.tsx']],
  ['labelSuggestApi.suggestForSnippet(', ['app/src/features/labels/LabelSuggestions.tsx']],
  ['snippetReviewApi.review(', ['app/src/features/snippets/SnippetQualityButton.tsx']],
];
for (const [call, allowed] of CALLERS) {
  const found = SOURCES.filter((file) => read(file).includes(call)).sort();
  check(call + ' is called only from ' + allowed.join(', '), JSON.stringify(found) === JSON.stringify(allowed.slice().sort()), found.join(', '));
}
check('the phone sends Ask from one place, runAsk', (MOBILE.match(/\/functions\/v1\/ask-sprintbrain/g) || []).length === 1);
// A function's own text: from its declaration to the first line holding only
// its closing brace. A lazy match straight to the call would run on past the
// end of the function and pass with the call moved anywhere further down.
const fnBody = (head) => {
  const at = MOBILE.indexOf(head);
  if (at === -1) return '';
  const end = MOBILE.indexOf('\n}', at);
  return end === -1 ? '' : MOBILE.slice(at, end + 2);
};
check('the phone sends Read a picture from one place, readPicture', (MOBILE.match(/\/functions\/v1\/read-picture/g) || []).length === 1
  && fnBody('function readPicture(file){').includes('/functions/v1/read-picture'));
// Free server functions the phone may call without a switch. Not AI: adding a
// name here is a statement that the function never calls the AI service.
const PHONE_FREE_FUNCTIONS = ['read-link', 'start-payment', 'billing-portal'];
check('the phone opens a pack or Pro payment from one place, buyPack', (MOBILE.match(/\/functions\/v1\/start-payment/g) || []).length === 1
  && fnBody('function buyPack(plan,btn){').includes('/functions/v1/start-payment'));
check('the phone opens the billing portal from one place, openBillingPortal', (MOBILE.match(/\/functions\/v1\/billing-portal/g) || []).length === 1
  && fnBody('function openBillingPortal(btn){').includes('/functions/v1/billing-portal'));
const PHONE_AI_FUNCTIONS = ['ask-sprintbrain', 'read-picture'];
const phoneCalls = (MOBILE.match(/\/functions\/v1\/[a-z-]+/g) || []).map((u) => u.slice('/functions/v1/'.length));
check('the phone sends Fill from link from one place, fillFromLink', (MOBILE.match(/\/functions\/v1\/read-link/g) || []).length === 1
  && fnBody('function fillFromLink(){').includes('/functions/v1/read-link'));
check('the phone calls no other AI function', phoneCalls.every((fn) => PHONE_AI_FUNCTIONS.includes(fn) || PHONE_FREE_FUNCTIONS.includes(fn)),
  phoneCalls.join(', '));
check('Translate does nothing while locked', read('app/src/features/snippets/NewSnippetDialog.tsx').includes('if (!translateAvailable) return;'));
// Add a picture uploads to storage: the window that uploads is mounted only
// while its switch is on, and the upload has one caller.
check('the picture window exists only while Add a picture is on',
  /\{picturesAvailable && \(\s*<FormPictureDialog/.test(read('app/src/features/snippets/NewSnippetDialog.tsx')));
{
  const found = SOURCES.filter((file) => read(file).includes('snippetPicturesApi.upload(')).sort();
  check('snippetPicturesApi.upload( is called only from FormPictureDialog.tsx',
    JSON.stringify(found) === JSON.stringify(['app/src/features/snippets/FormPictureDialog.tsx']), found.join(', '));
}

// ── 5. The manual follows the switches ─────────────────────────────────────
const PAGES = [
  ['ask', 'ask', 'ask-sprintbrain.mdx'],
  ['draft', 'draft', 'draft-with-ai.mdx'],
];
for (const [feature, folder, kept] of PAGES) {
  const published = exists('user-docs/' + folder + '/overview.mdx') && DOCS_JSON.includes('"' + folder + '/overview"');
  const keptHere = exists('docs/pro-features/' + kept);
  if (on[feature]) {
    check(feature + ' is on, so its manual page is published', published && !keptHere);
  } else {
    check(feature + ' is locked, so its manual page stays out of the published manual', !published && keptHere,
      'published=' + published + ', kept in docs/pro-features=' + keptHere);
  }
}

// Read a picture lives on the phone, so its manual is a section of the phone's
// page rather than a page of its own: kept in docs/pro-features while locked.
const MOBILE_PAGE = read('user-docs/apps/mobile.mdx');
const pictureDocumented = MOBILE_PAGE.includes('**Read a picture**');
if (on.picture) {
  check('picture is on, so the phone page documents Read a picture', pictureDocumented);
} else {
  check('picture is locked, so the phone page leaves Read a picture out', !pictureDocumented);
  check('picture is locked, so its manual section is kept in docs/pro-features', exists('docs/pro-features/read-picture.mdx'));
}

// Improve with AI is a section of the snippet quality page once on, kept in
// docs/pro-features while locked.
{
  const QUALITY_PAGE = read('user-docs/text-snippets/quality.mdx');
  const reviewDocumented = QUALITY_PAGE.includes('## Improve with AI');
  if (on.review) {
    check('review is on, so the quality page documents Improve with AI', reviewDocumented);
  } else {
    check('review is locked, so the quality page leaves Improve with AI out', !reviewDocumented);
    check('review is locked, so its manual section is kept in docs/pro-features', exists('docs/pro-features/improve-with-ai.mdx'));
  }
}

// Pictures in snippets are a section of the dynamic-fields page once on, kept
// in docs/pro-features while locked.
const FIELDS_PAGE = read('user-docs/text-snippets/dynamic-fields.mdx');
const picturesDocumented = FIELDS_PAGE.includes('## Pictures');
if (on.snippetPictures) {
  check('snippetPictures is on, so the dynamic fields page documents pictures', picturesDocumented);
} else {
  check('snippetPictures is locked, so the dynamic fields page leaves pictures out', !picturesDocumented);
  check('snippetPictures is locked, so its manual section is kept in docs/pro-features', exists('docs/pro-features/snippet-pictures.mdx'));
}

// Use an email layout has a page of its own in the snippets section once on,
// kept in docs/pro-features while locked.
{
  const published = exists('user-docs/text-snippets/email-layouts.mdx') && DOCS_JSON.includes('"text-snippets/email-layouts"');
  const keptHere = exists('docs/pro-features/email-layouts.mdx');
  if (on.emailLayout) {
    check('emailLayout is on, so its manual page is published', published && !keptHere);
  } else {
    check('emailLayout is locked, so its manual page is kept in docs/pro-features', !published && keptHere);
  }
}

if (failed > 0) {
  console.error('\n' + failed + ' Pro lock check(s) failed.');
  process.exit(1);
}
console.log('\nPro lock checks passed.');
