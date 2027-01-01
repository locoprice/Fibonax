// Formula-engine behavior gate.
//
// Loads the REAL shipping engine (extension/formula-engine.js) and pins its
// output on representative inputs — including the numeric-comparison conditionals
// that the previous Function()-based smoke test could not exercise (and which had
// silently regressed in production: {if: OTA_PRICE > 0} never rendered).
const path = require('path');
const fs = require('fs');
const vm = require('vm');
const engine = require(path.join(__dirname, '..', 'extension', 'formula-engine.js'));

// A fixed clock, so a date/time field's "opens on now" default is assertable
// rather than being whatever today happens to be.
const NOW = new Date('2026-08-30T09:15:00');

function fail(msg) {
  console.error('X ' + msg);
  process.exit(1);
}

// { name, body, vals, expect } — expect is the exact resolveBody() output.
const cases = [
  { name: 'plain variable',     body: 'Hi {NAME}',                          vals: { NAME: 'Ada' },        expect: 'Hi Ada' },
  { name: 'arithmetic formula', body: 'Total {= PRICE * QTY}',              vals: { PRICE: 10, QTY: 3 },  expect: 'Total 30' },
  { name: 'double-brace round', body: '{{= round(PRICE * 1.03) }}',         vals: { PRICE: 100 },         expect: '103' },
  { name: 'cmp > true',         body: '{if: OTA > 0}save{endif}',           vals: { OTA: 150 },           expect: 'save' },
  { name: 'cmp > false',        body: '{if: OTA > 0}save{endif}',           vals: { OTA: 0 },             expect: '' },
  { name: 'cmp >= else',        body: '{if: N >= 5}big{else}small{endif}',  vals: { N: 4 },               expect: 'small' },
  { name: 'string equality',    body: '{if: LANG = "EN"}Hello{endif}',      vals: { LANG: 'en' },         expect: 'Hello' },
  // What the Show or hide builder writes: contains, is filled, and a hide rule.
  { name: 'contains true',      body: '{if: NOTE contains "urgent"}!{endif}', vals: { NOTE: 'Very URGENT' }, expect: '!' },
  { name: 'contains false',     body: '{if: NOTE contains "urgent"}!{endif}', vals: { NOTE: 'later' },     expect: '' },
  { name: 'is filled',          body: '{if: NOTE != ""}Note: {NOTE}{endif}', vals: { NOTE: 'Hi' },          expect: 'Note: Hi' },
  { name: 'is not filled',      body: '{if: NOTE != ""}Note: {NOTE}{endif}', vals: { NOTE: '' },            expect: '' },
  { name: 'hide rule',          body: 'A{if: N > 10}{else}B{endif}C',       vals: { N: 12 },              expect: 'AC' },
  { name: 'hide rule shown',    body: 'A{if: N > 10}{else}B{endif}C',       vals: { N: 3 },               expect: 'ABC' },
  { name: 'graceful undefined', body: 'A{= BROKEN + 2}B',                   vals: {},                     expect: 'A2B' },
  // A choice set to print=no decides the rule and prints nothing itself; alone
  // on its line it takes the line with it.
  { name: 'menu prints pick',   body: 'Rate: {formmenu: A,B; name=R}.',     vals: { R: 'B' },             expect: 'Rate: B.' },
  { name: 'menu print=no',      body: 'Rate: {formmenu: A,B; name=R; print=no}.', vals: { R: 'B' },       expect: 'Rate: .' },
  { name: 'quiet menu own line', body: 'Hi\n{formmenu: A,B; name=R; print=no}\n{if: R = "A"}a{elseif: R = "B"}b{endif}\nBye',
    vals: { R: 'B' }, expect: 'Hi\nb\nBye' },
  { name: 'quiet menu last line', body: 'Hi\n{formmenu: A,B; name=R; print=no}', vals: { R: 'A' }, expect: 'Hi' },
  { name: 'quiet menu still read', body: '{formmenu: A,B; name=R; print=no}You picked {R}', vals: { R: 'A' }, expect: 'You picked A' },
  // other=: the Other choice's typed answer is the value. It prints, {R}
  // repeats it, and a rule compares against it; the label never prints.
  { name: 'other prints typed', body: 'Via {formmenu: Email,Phone; name=R; other=Other}.', vals: { R: 'Fax' }, expect: 'Via Fax.' },
  { name: 'other in a rule',    body: '{formmenu: Email,Phone; name=R; other=Other}{if: R = "Fax"} by fax{endif}', vals: { R: 'Fax' }, expect: 'Fax by fax' },
  { name: 'other picks option', body: '{formmenu: Email,Phone; name=R; other=Other} {R}', vals: { R: 'Phone' }, expect: 'Phone Phone' },
  // A picture is left out of plain text, and alone on its line takes the line.
  { name: 'picture own line',   body: 'Hi\n{picture: src=https://a.co/l.png; alt=Logo}\nBye', vals: {}, expect: 'Hi\nBye' },
  { name: 'picture last line',  body: 'Hi\n{picture: src=https://a.co/l.png}', vals: {}, expect: 'Hi' },
  { name: 'picture first line', body: '{picture: src=https://a.co/l.png; size=full}\nHi {N}', vals: { N: 'Ann' }, expect: 'Hi Ann' },
  { name: 'picture is no field', body: 'A{picture: src=https://a.co/l.png}B', vals: {}, expect: 'AB' },
  // Singular or plural: the bracketed ending after a number stays for any
  // number but 1, whether typed, worked out or written in the text.
  { name: 'plural one',         body: 'For {N} item(s) only',               vals: { N: '1' },             expect: 'For 1 item only' },
  { name: 'plural many',        body: 'For {N} item(s) only',               vals: { N: '3' },             expect: 'For 3 items only' },
  { name: 'plural zero',        body: '{= N - 2} DAY(S)',                   vals: { N: 2 },               expect: '0 DAYS' },
  { name: 'plural worked out',  body: '{= N - 2} DAY(S)',                   vals: { N: 3 },               expect: '1 DAY' },
  { name: 'plural two endings', body: '{N} giorn(o/i), {M} giorn(o/i)',     vals: { N: '1', M: '4' },     expect: '1 giorno, 4 giorni' },
  { name: 'plural numbers',     body: '1.000 item(s), 1,00 item(s), 1.5 item(s)', vals: {},               expect: '1.000 items, 1,00 item, 1.5 items' },
  { name: 'plural left alone',  body: 'A1 item(s), item(s), 1 (s), 1 item()', vals: {},                   expect: 'A1 item(s), item(s), 1 (s), 1 item()' },
  { name: 'plural across rule', body: '{N} {if: N > 0}{case: upper}item(s){/case}{endif}', vals: { N: '2' }, expect: '2 ITEMS' },
];

let ok = 0;
for (const c of cases) {
  let got;
  try {
    got = engine.resolveBody(c.body, Object.assign({}, c.vals));
  } catch (e) {
    fail('case "' + c.name + '" threw: ' + e.message);
  }
  if (got !== c.expect) {
    fail('case "' + c.name + '" -> got ' + JSON.stringify(got) + ', expected ' + JSON.stringify(c.expect));
  }
  ok++;
}

console.log('OK Formula engine passed all ' + ok + ' cases');

// ── TEMPLATE VALIDATOR PARITY (STATUS-ICONS-001) ────────────────────
// validateTemplate is mirrored in app/src/lib/statusSignals.ts because the
// dashboard cannot import extension source. This matrix is asserted on BOTH
// sides — the identical list lives in app/src/__tests__/statusSignals.test.ts
// as PARITY_CASES — so the two copies cannot drift without a gate failing.
const validationCases = [
  // Sound
  { body: 'Hi {NAME}', code: null },
  { body: 'Total {= PRICE * QTY}', code: null },
  { body: '{{= round(PRICE * 1.03) }}', code: null },
  { body: '{if: OTA > 0}save{endif}', code: null },
  { body: '{if: N >= 5}big{else}small{endif}', code: null },
  { body: '{if: A}a{elseif: B}b{else}c{endif}', code: null },
  { body: '{if: A}{if: B}both{endif}{endif}', code: null },
  { body: 'plain text with no tokens at all', code: null },
  // Prose and code shapes that must NOT be flagged.
  { body: 'JSON example: {"sentiment":"positive"}', code: null },
  { body: 'function f() { return 1; }', code: null },
  // Faults
  { body: 'Dear {name, welcome', code: 'unterminated-token' },
  { body: '{{NAME}', code: 'unterminated-token' },
  { body: '{if: A}no closer', code: 'unclosed-if' },
  { body: '{if: A}{if: B}only one closer{endif}', code: 'unclosed-if' },
  { body: 'nothing opened it{endif}', code: 'orphan-branch' },
  { body: 'stray {else} branch', code: 'orphan-branch' },
  { body: '{button label="Discount"}P = P * 0.9{/button}', code: null },
  { body: 'a{if: A}x{endif}{button label="b"}P = 1{/button}z', code: null },
  { body: '{button label="Discount"}P = P * 0.9', code: 'unclosed-button' },
  { body: 'stray {/button} closer', code: 'orphan-branch' },
];

if (typeof engine.validateTemplate !== 'function') {
  fail('formula-engine no longer exports validateTemplate');
}

let vok = 0;
for (const c of validationCases) {
  const got = engine.validateTemplate(c.body);
  if (got.code !== c.code) {
    fail('validateTemplate(' + JSON.stringify(c.body) + ') -> code ' +
      JSON.stringify(got.code) + ', expected ' + JSON.stringify(c.code));
  }
  if (got.ok !== (c.code === null)) {
    fail('validateTemplate(' + JSON.stringify(c.body) + ') -> ok ' + got.ok +
      ' disagrees with code ' + JSON.stringify(got.code));
  }
  if ((got.message.length > 0) !== (c.code !== null)) {
    fail('validateTemplate(' + JSON.stringify(c.body) + ') -> message/code mismatch');
  }
  vok++;
}

// Nothing should ever crash the validator, whatever it is handed.
for (const junk of [null, undefined, '', '{', '}', '{}', '{{', '}}']) {
  try {
    engine.validateTemplate(junk);
  } catch (e) {
    fail('validateTemplate(' + JSON.stringify(junk) + ') threw: ' + e.message);
  }
}

console.log('OK Template validator passed all ' + vok + ' parity cases');

// ── FILL-FORM MENU CONTROL PARITY ───────────────────────────────────
// Four surfaces render a {formmenu:} fill form, and each builds the markup
// itself. Every one of them must show all the options at once: checkboxes for
// a multiple menu, radios for a single one.
//
// This replaced a <select>, which failed twice over. It hid the choices behind
// a control people did not read as a menu, and a select with no empty first
// option is preselected by the browser on option 1 — so the field SHOWED a
// choice while the surface still read '' for it, and the pick was dropped from
// the output. Radios cannot drift that way: a ticked radio is the value read,
// and nothing ticked reads ''.
//
// The dashboard editor's live preview is checked here too. It has its own
// renderer, and the composer it replaced carried this exact bug uncovered.
//
// Source assertions rather than behaviour tests, because the markup is built
// inside large DOM-bound render functions, but they pin the exact drift.
const MENU_RENDERERS = [
  ['extension/content/content.js', 'in-page overlay',
    "cfg.multiple ? 'checkbox' : 'radio'", ' name="sb-'],
  // The popup detail reads its fields from the shared view model (see
  // extension/shared/fill-form.js), so its marker names `f`, not `def`. The
  // assertion is unchanged: the control is still picked by the menu's kind.
  ['extension/popup/popup.js', 'popup detail',
    "f.multiple?'checkbox':'radio'", ' name="d-'],
  // The mobile companion reads its fields from the shared view model (inlined
  // by scripts/sync-fill-form.js), so its marker names `fld`, not `c`. The
  // assertion is unchanged: the control is still picked by the menu's kind.
  ['app/public/mobile/index.html', 'mobile companion',
    "fld.multiple?'checkbox':'radio'", ' name="f-'],
  // The dashboard's form rows, drawn by the snippet editor's live preview and
  // by a prompt's Use window. Same shared view model, same rule: the control is
  // picked by the menu's kind, and a single-choice group is named so two menus
  // in one form cannot share it.
  ['app/src/features/snippets/fillFields.tsx', 'dashboard fill form',
    "field.multiple ? 'checkbox' : 'radio'", 'sb-preview-'],
];

for (const [rel, label, typeMarker, nameMarker] of MENU_RENDERERS) {
  const src = fs.readFileSync(path.join(__dirname, '..', ...rel.split('/')), 'utf8');
  if (!src.includes(typeMarker)) {
    fail(rel + ' (' + label + ') no longer picks the control by menu kind.\n' +
      '  A single-choice {formmenu:} must render as radios showing every option,\n' +
      '  not as a dropdown that hides them. Expected to find: ' + typeMarker);
  }
  if (!src.includes(nameMarker)) {
    fail(rel + ' (' + label + ') no longer names its radio group.\n' +
      '  Without a name= every single-choice menu in one fill form shares a\n' +
      '  group, so picking in one silently clears the other. Expected: ' + nameMarker);
  }
  if (src.includes('— select —')) {
    fail(rel + ' (' + label + ') still emits a "— select —" option.\n' +
      '  The dropdown was replaced by an always-visible option list; a leftover\n' +
      '  select means one surface drifted back.');
  }
}
console.log('OK Menu renders every option on all ' + MENU_RENDERERS.length + ' fill-form surfaces');

// ── A BOX CAPTION IS DRAWN ON EVERY FILL SURFACE ────────────────────
// {formtext: ...; label=Add: first number} names a box. It is read by the engine
// (checked above against the phone), carried by the shared view model as
// field.label, and then it has to be DRAWN, on each surface that builds a fill
// form. A surface that forgot would show the Calculator as a column of bare
// numbers again. Same source-assertion approach as the menu and picker checks:
// the markup sits inside large DOM-bound render functions.
const LABEL_RENDERERS = [
  ['extension/content/content.js', 'in-page overlay', 'cfg.label ? '],
  ['extension/popup/popup.js', 'popup detail', 'f.label?'],
  ['app/public/mobile/index.html', 'mobile companion', 'fld.label?'],
  ['app/src/features/snippets/fillFields.tsx', 'dashboard fill form', 'field.label ||'],
];
for (const [rel, label, marker] of LABEL_RENDERERS) {
  const src = fs.readFileSync(path.join(__dirname, '..', ...rel.split('/')), 'utf8');
  if (!src.includes(marker)) {
    fail(rel + ' (' + label + ') no longer draws a box caption.\n' +
      '  A box declared with label=... must show that caption above it on every\n' +
      '  surface, or a Calculator snippet reads as a column of bare numbers.\n' +
      '  Expected to find: ' + marker);
  }
}
console.log('OK Box captions drawn on all ' + LABEL_RENDERERS.length + ' fill-form surfaces');

// ── A DATE FILLS AS A CALENDAR, A TIME AS A CLOCK ───────────────────
// The format an author picks decides how the value READS. What they type it
// into is decided here, and it must never be a text box: a date typed by hand
// arrives in whatever order the typist had in mind, which is the one thing the
// format was chosen to settle. Every surface that draws a fill form has to open
// the native picker for both kinds.
//
// Source assertions, like the menu ones above and for the same reason: the
// markup is built inside large DOM-bound render functions. Each entry is the
// exact branch that turns a field kind into an input type on that surface.
const PICKER_RENDERERS = [
  ['extension/content/content.js', 'in-page overlay',
    ["cfg.type === 'date'", 'type="date"', "cfg.type === 'time'", 'type="time"']],
  // The popup detail maps both kinds straight through to the input type.
  ['extension/popup/popup.js', 'popup detail',
    ["(f.type==='date'||f.type==='time')?f.type"]],
  ['app/public/mobile/index.html', 'mobile companion',
    ["t==='date'", 'type="date"', "t==='time'", 'type="time"']],
  ['app/src/features/snippets/fillFields.tsx', 'dashboard fill form',
    ["case 'date':", "return 'date';", "case 'time':", "return 'time';"]],
];

for (const [rel, label, markers] of PICKER_RENDERERS) {
  const src = fs.readFileSync(path.join(__dirname, '..', ...rel.split('/')), 'utf8');
  for (const marker of markers) {
    if (!src.includes(marker)) {
      fail(rel + ' (' + label + ') no longer opens a picker for a date or a time.\n' +
        '  A date field must fill as a calendar and a time field as a clock, on\n' +
        '  every surface. A text box lets the value be typed in an order the\n' +
        '  chosen format was picked to settle. Expected to find: ' + marker);
    }
  }
}
console.log('OK Date fills as a calendar and time as a clock on all ' +
  PICKER_RENDERERS.length + ' fill-form surfaces');

// And the kind reaches those renderers in the first place. The token declares
// it, the shared view model carries it, and a declared kind wins over the guess
// made from the field's name — otherwise a time field called BOOKED would open
// a calendar because the name says nothing about a clock.
const ff = require(path.join(__dirname, '..', 'extension', 'shared', 'fill-form.js'));
const PICKER_KIND_CASES = [
  ['{formdate: name=DATE_1; format=DD/MM/YYYY}', 'DATE_1', 'date'],
  ['{formdate: name=TIME_1; type=time; format=hh:mm A}', 'TIME_1', 'time'],
  // A name that says nothing, and a name that contradicts the declaration.
  ['{formdate: name=BOOKED; type=time; format=HH:mm}', 'BOOKED', 'time'],
  ['{formdate: name=TIME_1; format=DD/MM/YYYY}', 'TIME_1', 'date'],
  // Undeclared still falls back to the guess from the name, as it always has.
  ['{CHECKIN_DATE}', 'CHECKIN_DATE', 'date'],
];
for (const [body, key, want] of PICKER_KIND_CASES) {
  const vm = ff.fillForm(body, {}, { now: NOW });
  const field = vm.fields.find((f) => f.key === key);
  if (!field) fail('the fill form dropped ' + key + ' from ' + JSON.stringify(body));
  if (field.type !== want) {
    fail('a field from ' + JSON.stringify(body) + ' arrives as ' +
      JSON.stringify(field.type) + ', expected ' + JSON.stringify(want) +
      '\n  Every renderer switches on this to choose the picker.');
  }
  // And it opens on now rather than on nothing, so the picker is never blank.
  if (field['default'] === '') {
    fail(key + ' opens blank; a date or time field must open on the current one');
  }
}
console.log('OK Declared date/time kinds reach the renderers (' +
  PICKER_KIND_CASES.length + ' cases)');

// The options are stacked one per line, never wrapped pills: a row of pills
// reads as tags or filters rather than as a question waiting for an answer.
// Each surface styles its own list, so the layout is pinned on all of them.
const MENU_OPTION_CSS = [
  ['extension/content/content.js', 'in-page overlay', '.sb-multi{display:flex;flex-direction:column'],
  ['extension/popup/popup.html', 'popup detail', '.d-multi{display:flex;flex-direction:column'],
  // Tailwind, not a stylesheet rule: the option list is the flex column here.
  ['app/src/features/snippets/fillFields.tsx', 'dashboard fill form',
    'flex flex-col gap-0.5'],
  ['app/public/mobile/index.html', 'mobile companion', '.field-opts{display:flex;flex-direction:column'],
];

for (const [rel, label, marker] of MENU_OPTION_CSS) {
  const src = fs.readFileSync(path.join(__dirname, '..', ...rel.split('/')), 'utf8');
  if (!src.includes(marker)) {
    fail(rel + ' (' + label + ') no longer stacks the menu options one per line.\n' +
      '  Expected to find: ' + marker);
  }
}
console.log('OK Menu options stack one per line on all ' + MENU_OPTION_CSS.length + ' surfaces');

// showOverlay is reached from three places — the trigger, the picker and the
// right-click context menu. Two of them passed the raw snippet, whose field_cfg
// is {} for a body-declared menu, so a {formmenu:} rendered as a plain text box
// and its options could not be picked at all. The merge now lives INSIDE
// showOverlay; this pins it there so a call site can never own it again.
const CONTENT_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'extension', 'content', 'content.js'), 'utf8');
const overlayStart = CONTENT_SRC.indexOf('function showOverlay(');
if (overlayStart === -1) fail('content.js no longer defines showOverlay');
const overlayEnd = CONTENT_SRC.indexOf('\nfunction ', overlayStart + 1);
const overlayBody = CONTENT_SRC.slice(overlayStart, overlayEnd === -1 ? undefined : overlayEnd);
// The merge now happens inside extension/shared/fill-form.js, which showOverlay
// reaches through _fillFormFor with the snippet's own body and stored config
// (a prompt with blanks takes promptForm there instead). The guarantee is
// unchanged: no call site supplies the field config, so none can forget it.
const overlayFormStart = CONTENT_SRC.indexOf('function _fillFormFor(');
const overlayForm = overlayFormStart === -1 ? '' : CONTENT_SRC.slice(overlayFormStart, CONTENT_SRC.indexOf('\n}', overlayFormStart));
if (!overlayBody.includes('_fillFormFor(snip') || !overlayForm.includes('fillForm(snip.body')) {
  fail('showOverlay no longer builds its own fill-form view model.\n' +
    '  Every {formmenu:} / {formtext:} / {formdate:} reached through the picker\n' +
    '  or the context menu would render as a plain text input.');
}
if (!overlayForm.includes('fieldCfg: snip.fieldCfg')) {
  fail('showOverlay no longer passes the snippet\'s stored field_cfg.\n' +
    '  A hand-configured field would silently lose its type.');
}
console.log('OK showOverlay builds the body-declared field config itself');

// ── FORM MENU WRITER ────────────────────────────────────────────────
// buildFormMenuToken is the engine's {formmenu:} writer. Reading a token back
// into a builder belongs to the dashboard, which keeps its own reader in
// app/src/lib/formMenuToken.ts, pinned by app/src/__tests__/formMenuField.test.ts.
//
// What is pinned here is the half that has to hold inside the extension. The
// writer normalises whatever it is handed (a default that is not one of the
// options is dropped, a single-choice menu keeps one pick, duplicates and
// unusable names are repaired), and what it emits has to be the menu the fill
// form then renders. A disagreement between the two ships a menu that looks
// right in the editor and resolves to nothing in a page.
const MENU_WRITE_CASES = [
  [{ options: ['Choice A', 'Choice B', 'Choice C'], selected: ['Choice B'], name: 'MENU_1', multiple: false, cols: null },
    '{formmenu: Choice A,Choice B,Choice C; name=MENU_1; default=Choice B}',
    'Choice A\nChoice B\nChoice C'],
  [{ options: ['Bank transfer', 'Card'], selected: ['Card', 'Bank transfer'], name: 'PAYMENT', multiple: true, cols: 24 },
    '{formmenu: Bank transfer,Card; name=PAYMENT; default=Card,Bank transfer; multiple=yes; cols=24}',
    'Bank transfer\nCard'],
  [{ options: ['1980', '1985'], selected: ['1985'], name: 'YEAR', multiple: false, cols: null },
    '{formmenu: 1980,1985; name=YEAR; default=1985}', '1980\n1985'],
  [{ options: ['1980', '1985'], selected: [], name: 'YEAR', multiple: false, cols: null },
    '{formmenu: 1980,1985; name=YEAR}', '1980\n1985'],
  // A default nobody could have picked is not written at all.
  [{ options: ['A', 'B'], selected: ['ZZ'], name: 'M', multiple: false, cols: null },
    '{formmenu: A,B; name=M}', 'A\nB'],
  // A single-choice menu holds one preselection, whatever it was handed.
  [{ options: ['A', 'B', 'C'], selected: ['A', 'C'], name: 'M', multiple: false, cols: null },
    '{formmenu: A,B,C; name=M; default=A}', 'A\nB\nC'],
  // An unnamed menu stays unnamed: the engine keys it off the token itself, and
  // writing that derived key back would pin a name the author never chose.
  [{ options: ['A', 'B'], selected: [], name: '', multiple: false, cols: null },
    '{formmenu: A,B}', 'A\nB'],
  [{ options: ['red', 'green', 'blue'], selected: [], name: '', multiple: false, cols: null },
    '{formmenu: red,green,blue}', 'red\ngreen\nblue'],
  // Duplicates and blanks dropped, a name that cannot open an identifier repaired.
  [{ options: ['A', 'A', 'B', ' '], selected: ['B'], name: '9bad', multiple: false, cols: 0 },
    '{formmenu: A,B; name=MENU_9bad; default=B}', 'A\nB'],
  // A choice that only decides what shows: print=no is a setting, not an option.
  [{ options: ['REFUNDABLE', 'NOT REFUNDABLE'], selected: ['REFUNDABLE'], name: 'RATE', multiple: false, cols: null, print: false },
    '{formmenu: REFUNDABLE,NOT REFUNDABLE; name=RATE; default=REFUNDABLE; print=no}', 'REFUNDABLE\nNOT REFUNDABLE'],
  // Display Other option: other= is a setting, not an option. An emptied label
  // still asks for the choice, under the default word.
  [{ options: ['Email', 'Phone'], selected: ['Phone'], name: 'CH', multiple: false, cols: null, other: 'Other...' },
    '{formmenu: Email,Phone; name=CH; default=Phone; other=Other...}', 'Email\nPhone'],
  [{ options: ['A', 'B'], selected: [], name: 'M', multiple: true, cols: null, other: ' ; ' },
    '{formmenu: A,B; name=M; multiple=yes; other=Other}', 'A\nB'],
];

if (typeof engine.buildFormMenuToken !== 'function') {
  fail('formula-engine no longer exports buildFormMenuToken');
}

let mwok = 0;
for (const [cfg, want, opts] of MENU_WRITE_CASES) {
  const token = engine.buildFormMenuToken(cfg);
  if (token !== want) {
    fail('buildFormMenuToken(' + JSON.stringify(cfg) + ')\n' +
      '  wrote    ' + token + '\n  expected ' + want);
  }
  const viaCfg = engine.buildFormFieldCfg(token);
  const key = Object.keys(viaCfg)[0];
  if (!key || viaCfg[key].opts !== opts) {
    fail('writer and buildFormFieldCfg disagree on options for ' + token +
      '\n  form sees ' + JSON.stringify(key ? viaCfg[key].opts : null) +
      '\n  expected  ' + JSON.stringify(opts));
  }
  mwok++;
}

console.log('OK Form menu writer passed all ' + mwok + ' cases');

// ── MOBILE FIELD-CONFIG PARITY ──────────────────────────────────────
// The mobile companion (app/public/mobile/index.html) keeps its own resolver —
// a known exception to the single-source rule, because it cannot load the
// extension engine. buildFormFieldCfg is hand-mirrored there as sbBodyFieldCfg,
// and a drift means a {formmenu:} renders as a text box on the phone: the
// operator retypes an option instead of picking one and a typo reaches a guest.
//
// The mirrored helpers are pure (no DOM), so they are sliced out of the HTML
// and run in a throwaway vm context. The slice markers are load-bearing: if
// either moves, this gate fails loudly rather than silently passing.
const MOBILE_SRC = fs.readFileSync(
  path.join(__dirname, '..', 'app', 'public', 'mobile', 'index.html'), 'utf8');
// The start marker sits at the formula function list, just above the date
// helpers: sbFormatDateValue calls sbParseUserDate and sbFormatDate, and
// sbEvalFormula reads FUNS, so a slice that began below either would define a
// function that throws the moment it runs.
const SLICE_START = 'var FUNS = {';
const SLICE_END = 'function extractFields(';
const sliceFrom = MOBILE_SRC.indexOf(SLICE_START);
const sliceTo = MOBILE_SRC.indexOf(SLICE_END);
if (sliceFrom === -1 || sliceTo === -1 || sliceTo <= sliceFrom) {
  fail('mobile/index.html: cannot slice the field-config helpers — the markers ' +
    JSON.stringify(SLICE_START) + ' .. ' + JSON.stringify(SLICE_END) + ' moved');
}

const mobile = {};
vm.createContext(mobile);
try {
  vm.runInNewContext(MOBILE_SRC.slice(sliceFrom, sliceTo), mobile);
} catch (e) {
  fail('mobile field-config helpers failed to evaluate: ' + e.message);
}
for (const fn of ['sbBodyFieldCfg', 'sbMenuSpec', 'sbFormMenuPicks', 'sbFormTokenName', 'sbParseLinkRule',
                  'sbFieldContext', 'sbTokenFieldKey', 'sbFormatDateValue', 'sbDateCfg']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}

// ── FORMULA PARITY ──────────────────────────────────────────────────
// The phone works a {= } formula out with its own evaluator. Each case is an
// expression the dashboard's formula builder writes, or an edge it has to
// survive; both sides must give the expected answer. null prints nothing.
if (typeof mobile.sbEvalFormula !== 'function') fail('mobile/index.html no longer defines sbEvalFormula');
const formulaCases = [
  ['NUM_1 + NUM_2 + NUM_3', { NUM_1: '5', NUM_2: '10', NUM_3: '15' }, 30],
  ['NUM_1 - NUM_2 - NUM_3', { NUM_1: '100', NUM_2: '25', NUM_3: '5' }, 70],
  ['NUM_1 - NUM_2', { NUM_1: '10', NUM_2: '25' }, -15],
  ['NUM_1 * NUM_2', { NUM_1: '4', NUM_2: '2.5' }, 10],
  ['NUM_1 / NUM_2 / NUM_3', { NUM_1: '100', NUM_2: '4', NUM_3: '5' }, 5],
  ['NUM_1 / NUM_2', { NUM_1: '100', NUM_2: '0' }, null],
  ['avg(NUM_1, NUM_2, NUM_3)', { NUM_1: '100', NUM_2: '25', NUM_3: '5' }, 43.33],
  ['NUM_1 * NUM_2 / 100', { NUM_1: '200', NUM_2: '15' }, 30],
  ['(NUM_2 - NUM_1) / NUM_1 * 100', { NUM_1: '100', NUM_2: '80' }, -20],
  ['(NUM_2 - NUM_1) / NUM_1 * 100', { NUM_1: '0', NUM_2: '80' }, null],
  ['round(NUM_1)', { NUM_1: '2.4' }, 2],
  // Not '2.456': one mark followed by exactly three digits reads as thousands.
  ['round(NUM_1, 1)', { NUM_1: '2.4567' }, 2.5],
  ['round(NUM_1, 0)', { NUM_1: '2.5' }, 3],
  ['round(NUM_1, -2)', { NUM_1: '1234' }, 1200],
  ['round(avg(NUM_1, NUM_2), 1)', { NUM_1: '1', NUM_2: '2.26' }, 1.6],
  // A negative value inside a subtraction, typed without brackets.
  ['NUM_1-NUM_2', { NUM_1: '10', NUM_2: '-5' }, 15],
  ['NUM_1 + NUM_2', { NUM_1: '1.200,50', NUM_2: '1' }, 1201.5],
  // One mark followed by exactly three digits is thousands. The quote that
  // showed the defect: 1.500 read as 1.5 made "save" negative.
  ['ORIG - PRICE', { ORIG: '1.500', PRICE: '1.234,57' }, 265.43],
  ['round((ORIG - PRICE) / ORIG * 100)', { ORIG: '2.400', PRICE: '1.500' }, 38],
  ['NUM_1 + NUM_2', { NUM_1: '2,400', NUM_2: '0,5' }, 2400.5],
  ['NUM_1 + NUM_2', { NUM_1: '', NUM_2: '3' }, 3],
  ['NUM_1 + NUM_2', { NUM_1: 'abc', NUM_2: '3' }, null],
  // What "Adjust a price" writes.
  ['YOUR_PRICE * (100 - 1.5) / 100', { YOUR_PRICE: '100' }, 98.5],
  ['YOUR_PRICE * (100 + 3) / 100', { YOUR_PRICE: '1.200,50' }, 1236.52],
  ['YOUR_PRICE * (100 - BANK_DISCOUNT) / 100', { YOUR_PRICE: '100', BANK_DISCOUNT: 1.5 }, 98.5],
  ['YOUR_PRICE * BANK_DISCOUNT / 100', { YOUR_PRICE: '100', BANK_DISCOUNT: 1.5 }, 1.5],
  ['round((LIST_PRICE - YOUR_PRICE) / LIST_PRICE * 100)', { LIST_PRICE: '150', YOUR_PRICE: '100' }, 33],
  ['(LIST_PRICE - YOUR_PRICE) / LIST_PRICE * 100', { LIST_PRICE: '', YOUR_PRICE: '100' }, null],
  // What the Simple interest and Compound interest windows write.
  ['PRINCIPAL * RATE / 100 * YEARS', { PRINCIPAL: '1000', RATE: '5', YEARS: '3' }, 150],
  ['PRINCIPAL + PRINCIPAL * RATE / 100 * YEARS', { PRINCIPAL: '1000', RATE: '5', YEARS: '3' }, 1150],
  ['PRINCIPAL * pow(1 + RATE / 100 / PER_YEAR, PER_YEAR * YEARS)',
    { PRINCIPAL: '1000', RATE: '5', PER_YEAR: '12', YEARS: '3' }, 1161.47],
  ['PRINCIPAL * pow(1 + RATE / 100 / PER_YEAR, PER_YEAR * YEARS) - PRINCIPAL',
    { PRINCIPAL: '1000', RATE: '5', PER_YEAR: '1', YEARS: '3' }, 157.63],
  // What the Present value window writes: C × (1 - (1 + i)^-n) / i.
  ['PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS)) / (RATE / 100)',
    { PAYMENT: '100', RATE: '5', PERIODS: '10' }, 772.17],
  ['PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS)) / (RATE / 100)',
    { PAYMENT: '1.200', RATE: '3,5', PERIODS: '15' }, 13820.89],
  ['round(PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS)) / (RATE / 100))',
    { PAYMENT: '500', RATE: '6', PERIODS: '20' }, 5735],
  // A rate of 0 divides by 0: no answer, never NaN.
  ['PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS)) / (RATE / 100)',
    { PAYMENT: '100', RATE: '0', PERIODS: '10' }, null],
  ['pow(NUM_1, NUM_2)', { NUM_1: '2', NUM_2: '0.5' }, 1.41],
  ['pow(NUM_1, NUM_2)', { NUM_1: '-8', NUM_2: '0.5' }, null],
];
let fxOk = 0;
for (const [expr, vals, want] of formulaCases) {
  const gotE = engine.evalFormula(expr, Object.assign({}, vals));
  const gotM = mobile.sbEvalFormula(expr, Object.assign({}, vals));
  if (gotE !== want) {
    fail('formula ' + expr + ' ' + JSON.stringify(vals) + ' -> engine ' + gotE + ', expected ' + want);
  }
  if (gotM !== gotE) {
    fail('formula drift for ' + expr + ' ' + JSON.stringify(vals) +
      '\n  engine: ' + gotE + '\n  mobile: ' + gotM);
  }
  fxOk++;
}
console.log('OK Formula parity (engine = mobile) passed all ' + fxOk + ' cases');

// ── CONDITION PARITY ────────────────────────────────────────────────
// The phone decides an {if:} with its own sbEvalCondition and picks the branch
// with sbIfBranch. Each case is a condition the Show or hide builder writes, or
// one already in use; the phone must print the same branch the desktop prints.
// Before v3.62.0 the phone printed both halves of an {if:}…{else}…{endif} and
// compared text with case, so "annual" missed "Annual".
for (const fn of ['sbEvalCondition', 'sbIfBranch']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}
const conditionCases = [
  ['PLAN = "annual"', { PLAN: 'Annual' }, 1],
  ['PLAN = "annual"', { PLAN: 'monthly' }, 0],
  ['PLAN != "annual"', { PLAN: 'monthly' }, 1],
  ['PLAN != ""', { PLAN: 'monthly' }, 1],
  ['PLAN != ""', { PLAN: '' }, 0],
  ['PLAN != ""', {}, 0],
  ['PLAN != ""', { PLAN: '0' }, 1],
  ['NOTE contains "red"', { NOTE: 'Red, Green' }, 1],
  ['NOTE contains "blue"', { NOTE: 'Red, Green' }, 0],
  ['NOTE contains "x > y"', { NOTE: 'if x > y then' }, 1],
  ['SCORE > 10', { SCORE: '12' }, 1],
  ['SCORE > 10', { SCORE: '1.200,50' }, 1],
  ['SCORE > 1000', { SCORE: '1.500' }, 1],
  ['SCORE < 10', { SCORE: '12' }, 0],
  ['SCORE < 10', { SCORE: 'abc' }, 0],
  ['SCORE == 2.5', { SCORE: '2,5' }, 1],
  ['SCORE != 2.5', { SCORE: '3' }, 1],
  ['SCORE >= 5', { SCORE: '5' }, 1],
  ['SCORE', { SCORE: '3' }, 3],
];
let condOk = 0;
for (const [expr, vals, want] of conditionCases) {
  const gotE = engine.evalCondition(expr, Object.assign({}, vals));
  const gotM = mobile.sbEvalCondition(expr, Object.assign({}, vals));
  if (gotE !== want) {
    fail('condition ' + expr + ' ' + JSON.stringify(vals) + ' -> engine ' + gotE + ', expected ' + want);
  }
  if (gotM !== gotE) {
    fail('condition drift for ' + expr + ' ' + JSON.stringify(vals) +
      '\n  engine: ' + gotE + '\n  mobile: ' + gotM);
  }
  condOk++;
}
const branchCases = [
  ['N > 10', 'big{else}small', { N: 12 }, 'big'],
  ['N > 10', 'big{else}small', { N: 3 }, 'small'],
  ['N > 10', '{else}shown', { N: 12 }, ''],
  ['N > 10', '{else}shown', { N: 3 }, 'shown'],
  ['N > 10', 'big{elseif: N > 5}mid{else}small', { N: 7 }, 'mid'],
  ['N > 10', 'big', { N: 3 }, ''],
];
for (const [cond, inner, vals, want] of branchCases) {
  const gotE = engine.resolveBody('{if: ' + cond + '}' + inner + '{endif}', Object.assign({}, vals));
  const gotM = mobile.sbIfBranch(cond, inner, Object.assign({}, vals));
  if (gotE !== want) {
    fail('branch {if: ' + cond + '}' + inner + ' ' + JSON.stringify(vals) + ' -> engine ' +
      JSON.stringify(gotE) + ', expected ' + JSON.stringify(want));
  }
  if (gotM !== gotE) {
    fail('branch drift for {if: ' + cond + '}' + inner + ' ' + JSON.stringify(vals) +
      '\n  engine: ' + JSON.stringify(gotE) + '\n  mobile: ' + JSON.stringify(gotM));
  }
  condOk++;
}
console.log('OK Condition parity (engine = mobile) passed all ' + condOk + ' cases');

// ── EXPANSION PARITY ────────────────────────────────────────────────
// The phone builds the whole message with its own resolveBody, which sits just
// below the helper slice above. It runs in the same context, so it calls the
// helpers the phone itself ships. Each body must copy out on the phone exactly
// as it inserts from the extension.
const RESOLVE_START = 'function extractFields(';
const RESOLVE_END = '/* ── FILL-FORM ENGINE ADAPTER';
const resolveFrom = MOBILE_SRC.indexOf(RESOLVE_START);
const resolveTo = MOBILE_SRC.indexOf(RESOLVE_END);
if (resolveFrom === -1 || resolveTo === -1 || resolveTo <= resolveFrom) {
  fail('mobile/index.html: cannot slice resolveBody: the markers ' +
    JSON.stringify(RESOLVE_START) + ' .. ' + JSON.stringify(RESOLVE_END) + ' moved');
}
try {
  vm.runInContext(MOBILE_SRC.slice(resolveFrom, resolveTo), mobile);
} catch (e) {
  fail('mobile resolveBody failed to evaluate: ' + e.message);
}
if (typeof mobile.resolveBody !== 'function') fail('mobile/index.html no longer defines resolveBody');
const RATE_RULE = '{if: R = "REFUNDABLE"}Full refund.{elseif: R = "NOT REFUNDABLE"}No refund.{endif}';
// The line the Present value window writes, with its boxes and its guard.
const PRESENT_VALUE =
  '{formtext: name=PAYMENT; type=number} × (1 - (1 + {formtext: name=RATE; type=number}%)^-' +
  '{formtext: name=PERIODS; type=number}) / {RATE}% = {if: min(PAYMENT, RATE, PERIODS) > 0}' +
  '{=PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS)) / (RATE / 100)}{endif}';
// The line the Geometric progression window writes: boxes, working, then one
// chain of answers and messages.
const GEOMETRIC_USABLE = 'abs(PAYMENT) + 1, PERIODS, RATE + 100, GROWTH + 100';
const GEOMETRIC =
  '{formtext: name=PAYMENT; type=number} × (1 - (1 + {formtext: name=RATE; type=number}%)^-' +
  '{formtext: name=PERIODS; type=number} × (1 + {formtext: name=GROWTH; type=number}%)^{PERIODS}) / ' +
  '({RATE}% - {GROWTH}%) = ' +
  '{if: PAYMENT = ""}Fill in all four numbers.{elseif: RATE = ""}Fill in all four numbers.' +
  '{elseif: PERIODS = ""}Fill in all four numbers.{elseif: GROWTH = ""}Fill in all four numbers.' +
  '{elseif: min(' + GEOMETRIC_USABLE + ', 1 - abs(RATE - GROWTH) * 100000000) > 0}' +
  '{=PAYMENT * PERIODS / (1 + RATE / 100)}' +
  '{elseif: min(' + GEOMETRIC_USABLE + ') > 0}' +
  '{=PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS) * pow(1 + GROWTH / 100, PERIODS)) / ((RATE - GROWTH) / 100)}' +
  '{elseif: PERIODS <= 0}The number of payments must be more than 0.' +
  '{elseif: min(RATE, GROWTH) <= -100}A rate cannot be -100% or lower.' +
  '{else}Use numbers only.{endif}';
// The line the Break-even point window writes: the same shape, with the units
// and the revenue in one answer. The second is its Whole number rounding.
const breakEven = (units, revenue) =>
  '{formtext: name=F; type=number} / ({formtext: name=P; type=number} - {formtext: name=V; type=number}) = ' +
  '{if: F = ""}Fill in all three numbers.{elseif: V = ""}Fill in all three numbers.' +
  '{elseif: P = ""}Fill in all three numbers.{elseif: min(F, V, P) < 0}Costs and prices cannot be negative.' +
  '{elseif: min(F + 1, P - V) > 0}{=' + units + '} ({=' + units + '} × {P} = {=' + revenue + '})' +
  '{elseif: min(F + 1, V - P + 1) > 0}The selling price must be higher than the variable cost.' +
  '{else}Use numbers only.{endif}';
const BREAK_EVEN = breakEven('F / (P - V)', 'F / (P - V) * P');
const BREAK_EVEN_UP = 'ceil(round(F / (P - V) * 1000000) / 1000000)';
const BREAK_EVEN_WHOLE = breakEven(BREAK_EVEN_UP, BREAK_EVEN_UP + ' * P');
const expansionCases = [
  [BREAK_EVEN, { F: '10000', V: '30', P: '50' }],
  [BREAK_EVEN, { F: '1.200,50', V: '0', P: '9,99' }],
  [BREAK_EVEN, { F: '10000', V: '50', P: '50' }],
  [BREAK_EVEN, { F: '10000', V: '60', P: '50' }],
  [BREAK_EVEN, { F: '-1', V: '30', P: '50' }],
  [BREAK_EVEN, { F: '10000', V: '', P: '50' }],
  [BREAK_EVEN, { F: '10000', V: 'abc', P: '50' }],
  [BREAK_EVEN_WHOLE, { F: '1000', V: '20', P: '50' }],
  [PRESENT_VALUE, { PAYMENT: '100', RATE: '5', PERIODS: '10' }],
  [GEOMETRIC, { PAYMENT: '100', RATE: '5', PERIODS: '10', GROWTH: '3' }],
  [GEOMETRIC, { PAYMENT: '100', RATE: '5', PERIODS: '10', GROWTH: '5' }],
  [GEOMETRIC, { PAYMENT: '100', RATE: '5', PERIODS: '10', GROWTH: '' }],
  [GEOMETRIC, { PAYMENT: '100', RATE: '5', PERIODS: '0', GROWTH: '3' }],
  [GEOMETRIC, { PAYMENT: '100', RATE: '-100', PERIODS: '10', GROWTH: '3' }],
  [GEOMETRIC, { PAYMENT: 'abc', RATE: '5', PERIODS: '10', GROWTH: '3' }],
  [PRESENT_VALUE, { PAYMENT: '100', RATE: '0', PERIODS: '10' }],
  [PRESENT_VALUE, { PAYMENT: '100', RATE: '', PERIODS: '10' }],
  ['Rate: {formmenu: A,B; name=R}.', { R: 'B' }],
  ['Rate: {formmenu: A,B; name=R; print=no}.', { R: 'B' }],
  ['Hi\n{formmenu: REFUNDABLE,NOT REFUNDABLE; name=R; print=no}\n' + RATE_RULE + '\nBye', { R: 'REFUNDABLE' }],
  ['Hi\n{formmenu: REFUNDABLE,NOT REFUNDABLE; name=R; print=no}\n' + RATE_RULE + '\nBye', { R: 'NOT REFUNDABLE' }],
  ['Hi\n  {formmenu: A,B; name=R; print=no}  \r\nBye', { R: 'A' }],
  ['Hi\n{formmenu: A,B; name=R; print=no}', { R: 'A' }],
  ['{formmenu: A,B; name=R; print=no} and {R}', { R: 'B' }],
  ['{formmenu: A,B; name=R; print=yes}', { R: 'B' }],
  ['{formmenu: A,B; name=R}\n' + RATE_RULE, { R: 'A' }],
  ['Via {formmenu: Email,Phone; name=R; other=Other}.', { R: 'Fax' }],
  ['{formmenu: Email,Phone; name=R; other=Other; multiple=yes} and {R}', { R: 'Email, Fax' }],
  ['{formmenu: REFUNDABLE,NOT REFUNDABLE; name=R; other=Other}\n' + RATE_RULE, { R: 'Partial' }],
  ['Hi\n{picture: src=https://a.co/l.png; alt=Logo; size=small}\nBye', {}],
  ['Hi\n  {picture: src=https://a.co/l.png}  \r\nBye', {}],
  ['{picture: src=https://a.co/l.png}\nHi', {}],
  ['Hi\n{picture: src=http://a.co/l.png}', {}],
  ['{if: A > 1}{picture: src=https://a.co/l.png}\n{endif}Done', { A: '2' }],
  ['For {A} item(s) and {B} DAY(S).', { A: '1', B: '3' }],
  ['{A} giorn(o/i), {B} giorn(o/i)', { A: '1', B: '0' }],
  ['1.000 item(s), 1,00 item(s), A1 item(s), item(s)', {}],
  ['{if: A > 0}{A} item(s){endif}', { A: '1' }],
  // LONG TEXT: what is typed prints as written, line breaks and all, and is
  // never re-cased as a name, whatever the field is called.
  ['Note:\n{formtext: name=guest_name; long=yes}\nBye {guest_name}', { guest_name: 'first line\nsecond line' }],
  ['{formtext: name=NOTE; long=yes; default=none}', {}],
];
// A long text in a formatted text breaks its lines with a tag, and stays text.
for (const [body, vals] of [['<p>{formtext: name=NOTE; long=yes}</p>', { NOTE: 'a<b\r\nc\nd' }]]) {
  const gotE = engine.resolveBody(body, Object.assign({}, vals), { html: true });
  const gotM = mobile.resolveBody(body, Object.assign({}, vals), { html: true });
  if (gotE !== '<p>a&lt;b<br>c<br>d</p>' || gotM !== gotE) {
    fail('formatted long text: engine ' + JSON.stringify(gotE) + ', mobile ' + JSON.stringify(gotM));
  }
}
// The same in a formatted text, where the number and the word may sit in
// different tags.
for (const [body, vals] of [['<b>{A}</b> item(s) and {B}&nbsp;<i>day(s)</i>', { A: '1', B: '2' }]]) {
  const gotE = engine.resolveBody(body, Object.assign({}, vals), { html: true });
  const gotM = mobile.resolveBody(body, Object.assign({}, vals), { html: true });
  if (gotE !== '<b>1</b> item and 2&nbsp;<i>days</i>' || gotM !== gotE) {
    fail('formatted singular or plural: engine ' + JSON.stringify(gotE) + ', mobile ' + JSON.stringify(gotM));
  }
}
// Loan amortization: the schedule and its sentences must print the same on the
// phone as in the engine, as text and as a layout, and the last line must close
// the balance at exactly 0.00 whatever the rounding did on the way.
const AMORT = '{amortization: principal=L; rate=R; years=Y; frequency=F}';
const amortInputs = [
  { L: '1000', Y: '1', R: '5', F: 'Monthly' }, { L: '10000', Y: '3', R: '5', F: 'Yearly' },
  { L: '123456.78', Y: '7', R: '4.37', F: 'Twice a year' }, { L: '50000', Y: '10', R: '3.9', F: 'Quarterly' },
  { L: '1000', Y: '0.5', R: '6', F: '12' }, { L: '', Y: '1', R: '5', F: 'Yearly' },
  { L: '0', Y: '1', R: '5', F: 'Yearly' }, { L: '1000', Y: '0', R: '5', F: 'Yearly' },
  { L: '1000', Y: '1', R: '0', F: 'Yearly' }, { L: '1000', Y: '1', R: '-2', F: 'Yearly' },
  { L: 'abc', Y: '1', R: '5', F: 'Yearly' }, { L: '1000', Y: '2.5', R: '5', F: 'Yearly' },
  { L: '1000', Y: '1', R: '5', F: '' }, { L: '1000', Y: '200', R: '5', F: 'Monthly' },
];
let amortOk = 0;
for (const vals of amortInputs) {
  for (const opts of [undefined, { html: true }]) {
    const gotE = engine.resolveBody(AMORT, Object.assign({}, vals), opts);
    const gotM = mobile.resolveBody(AMORT, Object.assign({}, vals), opts);
    if (gotM !== gotE) {
      fail('amortization drift for ' + JSON.stringify(vals) +
        '\n  engine: ' + JSON.stringify(gotE) + '\n  mobile: ' + JSON.stringify(gotM));
    }
    if (/NaN|Infinity|undefined/.test(gotE)) fail('amortization printed a broken number for ' + JSON.stringify(vals));
    amortOk++;
  }
}
for (const [l, y, r, k] of [[1000, 1, 5, 12], [10000, 3, 5, 1], [123456.78, 7, 4.37, 2], [999.99, 30, 7.25, 12], [1, 0.25, 9, 12]]) {
  const res = engine.sbAmortization(l, r, y, k);
  if (!res.ok || res.rows.length !== Math.round(y * k) || res.rows[res.rows.length - 1][4] !== 0) {
    fail('amortization does not close at 0.00 for ' + [l, y, r, k]);
  }
  const owed = res.rows.reduce((sum, row) => sum + row[3], 0);
  if (Math.abs(owed - l) > 0.005) fail('amortization repays ' + owed + ' of ' + l);
  const i = r / 100 / k;
  const plain = l * i / (1 - Math.pow(1 + i, -(y * k)));
  if (Math.abs(res.payment - plain) > 0.005) fail('amortization payment ' + res.payment + ' is not ' + plain);
}
for (const [vals, want] of [
  [{ L: '1000', Y: '1', R: '0', F: 'Yearly' }, 'Amortization: the rate must be above 0%. A loan with no interest has nothing to split.'],
  [{ L: '', Y: '1', R: '5', F: 'Yearly' }, 'Amortization: enter the loan amount.'],
]) {
  const got = engine.resolveBody(AMORT, vals);
  if (got !== want) fail('amortization sentence: ' + JSON.stringify(got));
}
if (engine.extractFields(AMORT).length !== 0 || mobile.extractFields(AMORT).length !== 0) {
  fail('an {amortization:} token must not become a field of its own');
}
console.log('OK Loan amortization passed all ' + amortOk + ' engine = mobile cases');

let expOk = 0;
for (const [body, vals] of expansionCases) {
  const gotE = engine.resolveBody(body, Object.assign({}, vals));
  const gotM = mobile.resolveBody(body, Object.assign({}, vals));
  if (gotM !== gotE) {
    fail('expansion drift for ' + JSON.stringify(body) + ' ' + JSON.stringify(vals) +
      '\n  engine: ' + JSON.stringify(gotE) + '\n  mobile: ' + JSON.stringify(gotM));
  }
  expOk++;
}

// ── SEASONAL LINE PARITY ────────────────────────────────────────────
// {seasonal} prints the sentence of the occasion in season. Out of season it
// leaves no trace: its line goes, and so does the gap it would leave. Every
// body is resolved both ways, as text and as a layout, by the engine and by
// the phone, which must agree; a few are pinned to what a reader must see.
// The occasion itself is decided by extension/shared/season.js, and the last
// cases run it for real on both sides, the way a page without a fill form does.
const season = require(path.join(__dirname, '..', 'extension', 'shared', 'season.js'));
const WISHES = 'Merry Christmas.';
const seasonalText = [
  'A\n\n{seasonal}\n\nB', 'A\n{seasonal}\nB', '{seasonal}\n\nA', '{seasonal}\nA', 'A\n\n{seasonal}',
  'A\n{seasonal}', 'A\n\n{seasonal}\n', 'A\n\n{seasonal}\n\n', '{seasonal}', 'A\r\n\r\n{seasonal}\r\n\r\nB',
  'A\n \n{ seasonal }\n\t\nB', 'Hi, {seasonal} thanks', 'text {seasonal}\nmore', '{seasonal} Thanks',
  'Bye.{seasonal} Now', '{if: 1 > 0}\n{seasonal}\n\nB\n{endif}C', 'A\n\n{if: 1 > 0}{seasonal}{endif}\n\nB',
  '{SEASONAL}', '{seasonally} and {seasonal: x}',
];
const seasonalHtml = [
  '<div>A</div><div><br></div><div>{seasonal}</div><div><br></div><div>B</div>',
  '<div>A</div><div>{seasonal}</div><div>B</div>',
  '<div>A</div><div><b><span style="color:#1B4FD8">{seasonal}</span></b></div><div>B</div>',
  '<div>{seasonal}</div><div><br></div><div>A</div>',
  '<div>A</div><div><br></div><div>{seasonal}</div>',
  '<div>A {seasonal}</div>', '<ul><li>x</li><li>{seasonal}</li></ul>', '<p>{seasonal}</p>',
];
const seasonalWant = [
  ['A\n\n{seasonal}\n\nB', false, '', 'A\n\nB'],
  ['A\n\n{seasonal}\n\nB', false, WISHES, 'A\n\n' + WISHES + '\n\nB'],
  ['A\n{seasonal}\nB', false, '', 'A\nB'],
  ['{seasonal}\n\nA', false, '', 'A'],
  ['A\n\n{seasonal}', false, '', 'A'],
  ['Hi, {seasonal} thanks', false, '', 'Hi, thanks'],
  [seasonalHtml[0], true, '', '<div>A</div><div><br></div><div>B</div>'],
  [seasonalHtml[0], true, 'A & B', '<div>A</div><div><br></div><div>A &amp; B</div><div><br></div><div>B</div>'],
  [seasonalHtml[2], true, '', '<div>A</div><div>B</div>'],
  [seasonalHtml[6], true, '', '<ul><li>x</li></ul>'],
];
let seasonOk = 0;
function seasonalBoth(body, html, text) {
  const opts = () => ({ lang: 'EN', html: html, seasonal: text });
  const gotE = engine.resolveBody(body, {}, opts());
  const gotM = mobile.resolveBody(body, {}, opts());
  if (gotM !== gotE) {
    fail('seasonal line drift for ' + JSON.stringify(body) + (html ? ' (layout)' : '') + ' printing ' + JSON.stringify(text) +
      '\n  engine: ' + JSON.stringify(gotE) + '\n  mobile: ' + JSON.stringify(gotM));
  }
  seasonOk++;
  return gotE;
}
for (const text of ['', WISHES]) {
  for (const body of seasonalText) seasonalBoth(body, false, text);
  for (const body of seasonalHtml) seasonalBoth(body, true, text);
}
for (const [body, html, text, want] of seasonalWant) {
  const got = seasonalBoth(body, html, text);
  if (got !== want) {
    fail('seasonal line ' + JSON.stringify(body) + ' printing ' + JSON.stringify(text) +
      ' -> ' + JSON.stringify(got) + ', expected ' + JSON.stringify(want));
  }
}
// Not a field on either side, and a name that only starts like it still is.
if (mobile.sbTokenFieldKey('seasonal') !== '' || mobile.sbTokenFieldKey('seasonally') !== 'seasonally' ||
    engine.extractFields('{seasonal} {seasonally}').join() !== 'seasonally') {
  fail('{seasonal} must not be a field, and {seasonally} must stay one, on the engine and the phone');
}
// CURSOR POSITION: {cursor} is never a field and prints nothing, on the engine
// and on the phone, as text and as a layout, and keeps the line it stands on.
// Only a caller that asks (cursorMark) is told where the first one stood.
if (mobile.sbTokenFieldKey('cursor') !== '' || mobile.sbTokenFieldKey('cursors') !== 'cursors' ||
    engine.extractFields('{cursor} {Cursor} {cursors}').join() !== 'cursors') {
  fail('{cursor} must not be a field, and {cursors} must stay one, on the engine and the phone');
}
const cursorCases = [
  ['Hi {A},\n\n{cursor}\n\nBye', { A: 'Ada' }, 'Hi Ada,\n\n\n\nBye', 9],
  ['{ CURSOR }start', {}, 'start', 0],
  ['end{cursor}', {}, 'end', 3],
  ['{if: A > 1}in {cursor}here{endif} and {cursor}there', { A: '2' }, 'in here and there', 3],
  ['{if: A > 1}in {cursor}here{endif} and {cursor}there', { A: '0' }, ' and there', 5],
  ['{case: upper}ab{cursor}cd{/case}', {}, 'ABCD', 2],
  ['no mark at all', {}, 'no mark at all', -1],
];
for (const [body, vals, want, at] of cursorCases) {
  const plainE = engine.resolveBody(body, Object.assign({}, vals));
  const plainM = mobile.resolveBody(body, Object.assign({}, vals));
  const htmlE = engine.resolveBody(body, Object.assign({}, vals), { html: true });
  const htmlM = mobile.resolveBody(body, Object.assign({}, vals), { html: true });
  if (plainE !== want || plainM !== want || htmlE !== htmlM || htmlE.indexOf(engine.CURSOR_MARK) !== -1) {
    fail('{cursor} must print nothing: ' + JSON.stringify(body) + ' -> engine ' + JSON.stringify(plainE) +
      ', mobile ' + JSON.stringify(plainM));
  }
  const split = engine.sbSplitCursor(engine.resolveBody(body, Object.assign({}, vals), { cursorMark: engine.CURSOR_MARK }));
  if (split.text !== want || split.at !== at) {
    fail('cursor position of ' + JSON.stringify(body) + ' is ' + split.at + ' in ' + JSON.stringify(split.text) +
      ', expected ' + at);
  }
}
console.log('OK Cursor position: prints nothing on engine and phone, found where asked (' + cursorCases.length + ' cases)');
// SNIPPET INSIDE A SNIPPET: an {import:} the surface could not put in is never
// a field and prints nothing, on the engine and on the phone, and alone on its
// line takes the line along. Putting it in is shared/fill-form.js's job.
if (mobile.sbTokenFieldKey('import: ::sig') !== '' || mobile.sbTokenFieldKey('imports') !== 'imports' ||
    engine.extractFields('{import: ::sig} {Import:/x} {imports}').join() !== 'imports') {
  fail('{import:} must not be a field, and {imports} must stay one, on the engine and the phone');
}
const importCases = [
  ['Hi\n{import: ::sig}\nBye', 'Hi\nBye'],
  ['Hi {import: /sig} there', 'Hi there'],
  ['{import: ::a}', ''],
];
for (const [body, want] of importCases) {
  const e = engine.resolveBody(body, {});
  const m = mobile.resolveBody(body, {});
  if (e !== want || m !== want ||
      engine.resolveBody(body, {}, { html: true }) !== mobile.resolveBody(body, {}, { html: true })) {
    fail('{import:} left over must print nothing: ' + JSON.stringify(body) + ' -> engine ' +
      JSON.stringify(e) + ', mobile ' + JSON.stringify(m));
  }
}
console.log('OK Snippet inside a snippet: a leftover import prints nothing on engine and phone (' + importCases.length + ' cases)');
// Without an answer from a fill form, both ask the page's own SBSeason, and
// a wish carrying the account's details asks SBMyDetails.
const myDetails = require(path.join(__dirname, '..', 'extension', 'shared', 'my-details.js'));
globalThis.SBSeason = season;
mobile.SBSeason = season;
globalThis.SBMyDetails = myDetails;
mobile.SBMyDetails = myDetails;
const ALL_YEAR = { name: 'All year', from: '01-01', to: '12-31' };
for (const [calendar, details, want] of [
  [[Object.assign({ texts: { EN: 'Open all year.' } }, ALL_YEAR)], {}, 'Hi\nOpen all year.\nBye'],
  [[{ id: 'christmas', on: false }, { id: 'newyear', on: false }, { id: 'easter', on: false }], {}, 'Hi\nBye'],
  [[Object.assign({ texts: { EN: 'Greetings from {my: company}.' } }, ALL_YEAR)], { company: 'Acme' }, 'Hi\nGreetings from Acme.\nBye'],
  // A detail the account does not hold: the wish is not sent half filled.
  [[Object.assign({ texts: { EN: 'Greetings from {my: company}.' } }, ALL_YEAR)], {}, 'Hi\nBye'],
  // A sentence written only in Italian, in an English snippet: an own occasion
  // has no ready words, so it prints the sentence it has.
  [[Object.assign({ texts: { IT: 'Aperti tutto l\'anno.' } }, ALL_YEAR)], {}, 'Hi\nAperti tutto l\'anno.\nBye'],
]) {
  season.set(calendar);
  myDetails.set(details);
  const gotE = engine.resolveBody('Hi\n{seasonal}\nBye', {}, { lang: 'EN' });
  const gotM = mobile.resolveBody('Hi\n{seasonal}\nBye', {}, { lang: 'EN' });
  if (gotE !== want || gotM !== want) {
    fail('seasonal line from the calendar: engine ' + JSON.stringify(gotE) + ', mobile ' + JSON.stringify(gotM) +
      ', expected ' + JSON.stringify(want));
  }
  seasonOk++;
}
season.set([]);
console.log('OK Seasonal line parity (engine = mobile) passed all ' + seasonOk + ' cases');

// ── YOUR DETAILS PARITY ─────────────────────────────────────────────
// {my: name}, {my: company}, {my: job title} print the account's details on
// both sides; a detail it does not hold prints nothing and leaves no empty
// line, as the seasonal line does.
let myOk = 0;
const mySignature = 'Best regards\n{my: name}\n{my: job title}\n{my: company}';
for (const [details, body, html, want] of [
  [{ name: 'Ada Rossi', company: 'Acme', job_title: 'Sales lead' }, mySignature, false, 'Best regards\nAda Rossi\nSales lead\nAcme'],
  [{ name: 'Ada Rossi', company: 'Acme' }, mySignature, false, 'Best regards\nAda Rossi\nAcme'],
  [{}, mySignature, false, 'Best regards'],
  [{ company: 'Acme' }, 'Thanks from {My:Company} and { my : job_title }.', false, 'Thanks from Acme and.'],
  [{ company: 'A & B' }, '<div>Bye</div><div>{my: company}</div>', true, '<div>Bye</div><div>A &amp; B</div>'],
  [{}, '<div>Bye</div><div>{my: job title}</div><div>End</div>', true, '<div>Bye</div><div>End</div>'],
  [{ company: 'Acme' }, '{my: unknown} {my: company}', false, 'Acme'],
]) {
  myDetails.set(details);
  const gotE = engine.resolveBody(body, {}, { lang: 'EN', html: html });
  const gotM = mobile.resolveBody(body, {}, { lang: 'EN', html: html });
  if (gotM !== gotE) {
    fail('your details drift for ' + JSON.stringify(body) + '\n  engine: ' + JSON.stringify(gotE) + '\n  mobile: ' + JSON.stringify(gotM));
  }
  if (gotE !== want) fail('your details ' + JSON.stringify(body) + ' -> ' + JSON.stringify(gotE) + ', expected ' + JSON.stringify(want));
  myOk++;
}
if (mobile.sbTokenFieldKey('my: company') !== '' || engine.extractFields('{my: company} {my_company}').join() !== 'my_company') {
  fail('{my: …} must not be a field, and {my_company} must stay one, on the engine and the phone');
}
myDetails.set({});
delete globalThis.SBSeason;
delete mobile.SBSeason;
delete globalThis.SBMyDetails;
delete mobile.SBMyDetails;
console.log('OK Your details parity (engine = mobile) passed all ' + myOk + ' cases');

// Switching print never renames an unnamed menu: a rule checking it would stop
// matching the moment the author ticked the box.
// Display Other option is held to the same rule.
for (const [plain, quiet] of [['{formmenu: A,B}', '{formmenu: A,B; print=no}'],
                              ['{formmenu: A; B}', '{formmenu: print=no; A; B}'],
                              ['{formmenu: A,B}', '{formmenu: A,B; other=Other}'],
                              ['{formmenu: A; B}', '{formmenu: other=Something else; A; B}']]) {
  const kp = engine.extractFields(plain)[0];
  if (engine.extractFields(quiet)[0] !== kp || mobile.sbMenuSpec(quiet.slice(10, -1)).name !== kp) {
    fail('print=no or other= renamed the unnamed menu ' + plain);
  }
}
console.log('OK Expansion parity (engine = mobile) passed all ' + expOk + ' cases');

// Key order is walk order on both sides, but canonicalise anyway so a parity
// failure always means a real difference in what the two surfaces would render.
function canon(cfg) {
  return JSON.stringify(Object.keys(cfg).sort().map((k) =>
    [k, Object.keys(cfg[k]).sort().map((p) => [p, cfg[k][p]])]));
}

const fieldCfgCases = [
  // The shape the dashboard's FormMenuDialog writes.
  '{formmenu: Refundable,Semiflexible,NOT Refundable - always cheaper; name=RATE_PLAN; default=Refundable}',
  // Text Blaze writes options ';'-separated, and name= may sit anywhere.
  '{formmenu: 1980; 1985; name=YEAR; default=1985}',
  '{formmenu: name=YEAR; 1980; 1985}',
  // multiple=yes keeps every declared pick; single-choice trims to the first.
  '{formmenu: A,B,C; name=M; default=A,C; multiple=yes}',
  '{formmenu: A,B,C; name=M; default=A,C}',
  // A default naming an option that no longer exists must be dropped.
  '{formmenu: A,B; name=M; default=ZZ}',
  '{formmenu: A,B; name=M; cols=20}',
  // No usable default: a single-choice menu falls back to its first option, a
  // multiple one stays empty. Asserted explicitly below as well as for parity.
  '{formmenu: A,B; name=M}',
  '{formmenu: A,B; name=M; multiple=yes}',
  // Unnamed menus key off the token itself — the hash must agree exactly.
  '{formmenu: A,B}',
  // Fill from link: the reading rule rides on every field kind, and on a menu
  // it must stay a setting rather than become one more option to pick.
  '{formmenu: A,B; name=M; link=after:Plan}',
  '{formmenu: A; B; link=Plan; name=M}',
  // print=no is a setting, never one more option, and an unnamed menu keeps
  // the key it had without it.
  '{formmenu: A,B; name=M; print=no}',
  '{formmenu: A,B; print=no}',
  '{formmenu: print=no; A; B}',
  // other= is a setting with a free-text label, never one more option.
  '{formmenu: A,B; name=M; other=Other}',
  '{formmenu: A,B; name=M; other=Something else; multiple=yes}',
  '{formmenu: A,B; name=M; other=}',
  '{formmenu: other=Other...; A; B}',
  '{formtext: name=T; link=after:Customer}',
  '{formtext: name=N; type=number; default=0; link=before:Boxes|Box}',
  '{formtext: name=N; type=number; link=BEFORE: Boxes | Box | Boxes}',
  '{formdate: name=D; format=long; link=after:Pick-up}',
  '{formdate: name=D; type=datetime; format=long HH:mm; link=Pick-up date}',
  '{formtext: name=T; link=   }',
  '{formmenu: name=M}',
  '{formtext: name=GUEST; default=Ada}',
  // BOX CAPTION: label= names a box in the fill form. Free text, so it can hold
  // a colon and spaces; it reads on a number and on a text box, sits beside a
  // default, and an empty one is no caption at all.
  '{formtext: name=NUM_1; type=number; label=Add: first number}',
  '{formtext: name=NUM_1; type=number; default=5; label=Percent of: amount}',
  '{formtext: name=GUEST; label=Guest name}',
  '{formtext: name=GUEST; label=}',
  // NAME FIELD: format=name on a text field. Any other format on a text field,
  // and a name format on a number, is a typo that leaves the field as it was.
  '{formtext: name=GUEST; format=name}',
  '{formtext: name=GUEST; FORMAT=Name; default=huésped}',
  '{formtext: name=GUEST; format=nome}',
  '{formtext: name=N; type=number; format=name}',
  // format=plain is the author switching off the capitals a field called nome
  // gets on its own. Both parsers must record it, or the phone re-cases a field
  // the author asked to leave alone.
  '{formtext: name=nome; format=plain}',
  '{formtext: name=guest_name; FORMAT=Plain; default=cliente}',
  '{formtext: name=guest_name}',
  // LONG TEXT: long=yes on a text field. Both parsers must mark it long and
  // plain, or the phone draws one line where the page draws several. Anything
  // but yes is a one-line field, and a number is never long.
  '{formtext: name=NOTE; long=yes}',
  '{formtext: name=guest_name; LONG = Yes; default=none}',
  '{formtext: name=NOTE; long=yes; format=name; label=Your note; link=after:Note}',
  '{formtext: name=NOTE; long=no}',
  '{formtext: name=N; type=number; long=yes}',
  '{formdate: name=CHECKIN; default=2026-08-06}',
  // NUMBER FIELD — the type and format ride on {formtext:} rather than a token
  // of their own, so both parsers must read the same attributes off the same
  // string. This is the drift these cases exist to catch.
  '{formtext: name=TOTAL; type=number}',
  '{formtext: name=TOTAL; type=number; format=currency}',
  '{formtext: name=RATE; type=number; format=percent}',
  '{formtext: name=N; type=number; format=plain}',
  // An unknown format is a typo to absorb, not a format to pass on.
  '{formtext: name=N; type=number; format=dollars}',
  // An unknown type is not a field type the product has: it stays text.
  '{formtext: name=N; type=numbr}',
  '{formtext: name=N; type=text}',
  // A declared default has to reach every fill box intact, whichever
  // way round the operator wrote the separators.
  '{formtext: name=N; type=number; default=1.200,50}',
  '{formtext: name=N; type=number; default=1,200.50}',
  '{formtext: name=N; type=number; default=1.500}',
  '{formtext: name=N; type=number; default=1200.5}',
  '{formtext: name=N; type=number; default=-40}',
  // Zero is an answer; a default that is not a number is not one.
  '{formtext: name=N; type=number; default=0}',
  '{formtext: name=N; type=number; default=abc}',
  // Attribute order must not matter, and case must not either.
  '{formtext: type=number; name=N; format=currency}',
  '{formtext: name=N; TYPE=Number; FORMAT=Currency}',
  // A currency only rides on a currency field, and an unknown code falls back
  // rather than printing something nobody chose.
  '{formtext: name=N; type=number; format=currency; currency=USD}',
  '{formtext: name=N; type=number; format=currency; currency=jpy}',
  '{formtext: name=N; type=number; format=currency; currency=XYZ}',
  '{formtext: name=N; type=number; format=percent; currency=USD}',
  '{formtext: name=N; type=number; currency=USD}',
  // DATE / TIME FIELD — the kind and the format ride on {formdate:} for the same
  // reason the number ones ride on {formtext:}: a nine-character prefix both
  // parsers read with a literal slice(9).
  '{formdate: name=DATE_1; format=DD/MM/YYYY}',
  '{formdate: name=DATE_1; format=MM/DD/YYYY}',
  '{formdate: name=DATE_1; format=DD/MM/dddd}',
  '{formdate: name=TIME_1; type=time; format=HH:mm}',
  '{formdate: name=TIME_1; type=time; format=hh:mm A}',
  // No format is the shape every {formdate:} written before the attribute
  // existed has, and it must stay unformatted.
  '{formdate: name=TIME_1; type=time}',
  // Case carries meaning in a format, so a lowercased one is a typo to absorb.
  '{formdate: name=DATE_1; format=dd/mm/yyyy}',
  '{formdate: name=DATE_1; format=YYYY-MM-DD}',
  // A time format on a date field is not a format that field has.
  '{formdate: name=DATE_1; format=hh:mm A}',
  '{formdate: name=TIME_1; type=time; format=DD/MM/YYYY}',
  // An unknown kind is a typo, not a field the product has: it stays a date.
  '{formdate: name=X; type=clock; format=DD/MM/YYYY}',
  // A datetime prints raw — neither list can spell both halves.
  '{formdate: name=X; type=datetime; format=DD/MM/YYYY}',
  // Attribute order and the attribute name's case must not matter.
  '{formdate: format=DD/MM/YYYY; name=DATE_1}',
  '{formdate: name=T; TYPE=Time; FORMAT=HH:mm}',
  '{formdate: name=D; default=2026-08-06; format=DD/MM/YYYY}',
  'Hi {formtext: name=G}, plan {formmenu: A,B; name=P; default=B} and {formmenu: X,Y}',
  'no tokens at all',
  '',
];

let mok = 0;
for (const body of fieldCfgCases) {
  const want = canon(engine.buildFormFieldCfg(body));
  let got;
  try {
    got = canon(mobile.sbBodyFieldCfg(body));
  } catch (e) {
    fail('mobile sbBodyFieldCfg(' + JSON.stringify(body) + ') threw: ' + e.message);
  }
  if (got !== want) {
    fail('field-config drift for ' + JSON.stringify(body) +
      '\n  engine: ' + want + '\n  mobile: ' + got);
  }
  mok++;
}

for (const v of ['A, B', 'A,B', ' A ,, B ', '', null, undefined]) {
  const want = JSON.stringify(engine.formMenuPicks(v));
  const got = JSON.stringify(mobile.sbFormMenuPicks(v));
  if (got !== want) {
    fail('formMenuPicks drift for ' + JSON.stringify(v) +
      ' -> engine ' + want + ', mobile ' + got);
  }
}

console.log('OK Mobile field-config parity passed all ' + mok + ' cases');

// ── NUMBER FORMATTING PARITY ────────────────────────────────────────
// Formatting is what the reader actually sees, so the phone and the engine
// disagreeing here means one surface quotes a different price from the other.
// Intl.NumberFormat is deliberately not used on either side: its output follows
// the runtime locale, which is exactly the drift these cases exist to prevent.
for (const fn of ['sbFormatNumber', 'sbToNumber', 'sbFieldFormatMap']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}

const FMT_CASES = [];
for (const cur of Object.keys(engine.CURRENCIES)) {
  for (const raw of ['1200.5', '1.200,50', '1,200.50', '1.500', '1,500', '12,5', '0', '-40', '1000000', '', 'about 300']) {
    FMT_CASES.push([raw, 'currency', cur]);
  }
}
for (const raw of ['15', '15.5', '0', '', '100', 'n/a']) FMT_CASES.push([raw, 'percent', '']);
for (const raw of ['1200.5', '', 'abc']) FMT_CASES.push([raw, 'plain', '']);

let fok = 0;
for (const [raw, format, cur] of FMT_CASES) {
  const want = engine.sbFormatNumber(raw, format, cur);
  const got = mobile.sbFormatNumber(raw, format, cur);
  if (got !== want) {
    fail('number formatting drift for ' + JSON.stringify([raw, format, cur]) +
      '\n  engine: ' + JSON.stringify(want) +
      '\n  mobile: ' + JSON.stringify(got));
  }
  fok++;
}

// An unanswered field must print nothing rather than a formatted zero: a price
// of "EUR 0.00" in a message nobody agreed to is worse than a visible blank.
if (engine.sbFormatNumber('', 'currency', 'EUR') !== '') {
  fail('an empty currency field no longer prints as empty');
}
// And unreadable input comes back verbatim rather than as an invented number.
if (engine.sbFormatNumber('about 300', 'currency', 'EUR') !== 'about 300') {
  fail('unreadable input is being formatted instead of printed back');
}
console.log('OK Number formatting parity passed all ' + fok + ' cases');

// ── NUMBER READING ──────────────────────────────────────────────────
// How a typed answer becomes a number, on both sides. One mark followed by
// exactly three digits is thousands ("1.500" in Madrid, "1,500" in London);
// any other single mark is a decimal point. Before v3.70.5 "1.500" read as 1.5,
// which turned a quote's "save 900€" into a negative number.
const READ_CASES = [
  ['1.500', 1500], ['1,500', 1500], ['2.400', 2400], ['999.999', 999999], ['-12.500', -12500],
  ['1.234,57', 1234.57], ['1,234.57', 1234.57], ['1.200.000', 1200000], ['1 500', 1500],
  ['1,5', 1.5], ['1.5', 1.5], ['12,50', 12.5], ['1.2345', 1.2345], ['1.1250', 1.125],
  ['0.125', 0.125], ['0,500', 0.5], ['1234.567', 1234.567], ['.500', 0.5],
  ['', 0], ['€1.500', null], ['abc', null],
];
let rok = 0;
for (const [raw, want] of READ_CASES) {
  const gotE = engine.sbToNumber(raw);
  const gotM = mobile.sbToNumber(raw);
  if (gotE !== want) fail('reading ' + JSON.stringify(raw) + ' -> engine ' + gotE + ', expected ' + want);
  if (gotM !== gotE) fail('number reading drift for ' + JSON.stringify(raw) + '\n  engine: ' + gotE + '\n  mobile: ' + gotM);
  rok++;
}
console.log('OK Number reading (engine = mobile) passed all ' + rok + ' cases');

// ── DATE / TIME FORMATTING PARITY ───────────────────────────────────
// Same stake as the number formatting above: the phone and the engine printing
// a different date means the same snippet quotes two different days.
const DATE_FMT_CASES = [];
for (const fmt of [...engine.DATE_FORMATS, '']) {
  for (const raw of ['2026-09-04', '2026-01-31', '2026-12-25', '', 'whenever', '  2026-09-04  ']) {
    DATE_FMT_CASES.push([raw, fmt]);
  }
}
for (const fmt of [...engine.TIME_FORMATS, '']) {
  for (const raw of ['14:30', '00:05', '12:00', '09:05', '23:59', '', 'noon']) {
    DATE_FMT_CASES.push([raw, fmt]);
  }
}

let dok = 0;
for (const [raw, fmt] of DATE_FMT_CASES) {
  // `long` follows the snippet's language, so every case runs in each of them
  // and in none (a Multi body reads as English).
  for (const lang of ['', 'EN', 'IT', 'ES', 'FR', 'es-ES', 'DE']) {
    const want = engine.sbFormatDateValue(raw, fmt, lang);
    const got = mobile.sbFormatDateValue(raw, fmt, lang);
    if (got !== want) {
      fail('date formatting drift for ' + JSON.stringify([raw, fmt, lang]) +
        '\n  engine: ' + JSON.stringify(want) +
        '\n  mobile: ' + JSON.stringify(got));
    }
    dok++;
  }
}
for (const fmt of ['long HH:mm', 'long hh:mm A']) {
  for (const lang of ['', 'IT', 'ES', 'FR']) {
    const want = engine.sbFormatDateValue('2026-10-01T14:30', fmt, lang);
    if (mobile.sbFormatDateValue('2026-10-01T14:30', fmt, lang) !== want) {
      fail('datetime formatting drift for ' + JSON.stringify([fmt, lang]));
    }
    dok++;
  }
}
// The day and month names behind `long` and behind reading a date off a page
// (Fill from link). A name changed on one side reads or prints a different day.
if (JSON.stringify(mobile.SB_DATE_WORDS) !== JSON.stringify(engine.DATE_WORDS)) {
  fail('the phone\'s day and month names (SB_DATE_WORDS) no longer match the engine\'s DATE_WORDS');
}
// And the reading rule parses the same way on both.
for (const raw of ['after:Customer', 'before:Boxes|Box', 'BEFORE : a|b|a', 'Ref: A', 'x;y}z', '', '   ', 'after:']) {
  if (JSON.stringify(mobile.sbParseLinkRule(raw)) !== JSON.stringify(engine.sbParseLinkRule(raw))) {
    fail('link rule parsing drift for ' + JSON.stringify(raw) +
      '\n  engine: ' + JSON.stringify(engine.sbParseLinkRule(raw)) +
      '\n  mobile: ' + JSON.stringify(mobile.sbParseLinkRule(raw)));
  }
}

// The five formats the two builders offer, pinned to what they actually print.
// A reader in Milan and a reader in Chicago must each get their own order, and
// a 12-hour time has to say which half of the day it is in.
const DATE_OUTPUT = [
  ['2026-09-04', 'DD/MM/YYYY', '04/09/2026'],
  ['2026-09-04', 'MM/DD/YYYY', '09/04/2026'],
  ['2026-09-04', 'DD/MM/dddd', '04/09/Friday'],
  ['2026-09-04', 'long', 'Friday 4 September 2026'],
  ['14:30', 'HH:mm', '14:30'],
  ['14:30', 'hh:mm A', '02:30 PM'],
  ['09:05', 'hh:mm A', '09:05 AM'],
  ['00:05', 'hh:mm A', '12:05 AM'],
  ['12:00', 'hh:mm A', '12:00 PM'],
];
for (const [raw, fmt, want] of DATE_OUTPUT) {
  const got = engine.sbFormatDateValue(raw, fmt);
  if (got !== want) {
    fail('date format ' + JSON.stringify(fmt) + ' on ' + JSON.stringify(raw) +
      ' -> ' + JSON.stringify(got) + ', expected ' + JSON.stringify(want));
  }
}
// `long` writes the date out the way each language writes it in running text,
// and only `long` does: every other format stays exactly as it printed before
// the snippet's language reached it.
const LONG_OUTPUT = [
  ['2026-10-09', 'EN', 'Friday 9 October 2026'],
  ['2026-10-09', 'IT', 'venerdì 9 ottobre 2026'],
  ['2026-10-09', 'ES', 'viernes 9 de octubre de 2026'],
  ['2026-10-09', 'FR', 'vendredi 9 octobre 2026'],
  ['2026-10-01', 'FR', 'jeudi 1er octobre 2026'],
  ['2026-10-09', '', 'Friday 9 October 2026'],
  ['2026-10-09', 'DE', 'Friday 9 October 2026'],
];
for (const [raw, lang, want] of LONG_OUTPUT) {
  const got = engine.sbFormatDateValue(raw, 'long', lang);
  if (got !== want) {
    fail('long date in ' + JSON.stringify(lang) + ' -> ' + JSON.stringify(got) + ', expected ' + JSON.stringify(want));
  }
}
if (engine.sbFormatDateValue('2026-09-04', 'DD/MM/dddd', 'ES') !== '04/09/Friday') {
  fail('a weekday format changed language on its own; only `long` follows the snippet language');
}
if (engine.resolveBody('{formdate: name=D; format=long}', { D: '2026-10-09' }, { lang: 'ES' }) !==
    'viernes 9 de octubre de 2026') {
  fail('a long-format field does not print in the snippet language');
}
if (engine.resolveBody('{time: long; from=D}', { D: '2026-10-09' }, { lang: 'IT' }) !== 'venerdì 9 ottobre 2026') {
  fail('{time: long} does not print in the snippet language');
}

// An unanswered date prints nothing rather than today, and an unreadable one
// comes back verbatim rather than as an invented day.
if (engine.sbFormatDateValue('', 'DD/MM/YYYY') !== '') {
  fail('an empty date field no longer prints as empty');
}
if (engine.sbFormatDateValue('whenever', 'DD/MM/YYYY') !== 'whenever') {
  fail('unreadable input is being formatted instead of printed back');
}
// No format means no formatting: this is what keeps every {formdate:} written
// before the attribute existed printing exactly what it printed.
if (engine.resolveBody('{formdate: name=D}', { D: '2026-09-04' }) !== '2026-09-04') {
  fail('an unformatted {formdate:} no longer prints its raw value');
}
// And the format follows the field, not the token: a later bare {D} prints the
// same way the declaration does.
if (engine.resolveBody('{formdate: name=D; format=DD/MM/YYYY} and {D}',
    { D: '2026-09-04' }) !== '04/09/2026 and 04/09/2026') {
  fail('a bare reference to a formatted date field is not printing formatted');
}
console.log('OK Date formatting parity passed all ' + dok + ' cases');

// ── NAME FIELD + {case:} LANGUAGE PARITY ────────────────────────────
// A name field and the sentence and title modes of {case:} decide capitals by
// language, from word lists the phone keeps its own copy of. A list edited on
// one side only would print a guest's name, a day or a title differently on the
// phone, so every case below runs through both copies in all five languages.
for (const fn of ['sbFormatPersonName', 'sbApplyCaseMode', 'sbIsPersonNameKey']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}

// A field's own name decides whether what is typed into it is a person's name.
// Every field name in the production library is here, in the shape it was
// written, plus the ones the rule exists to turn down: the name of a login, a
// file, a firm, a product or a supplier. The two lists must stay in step with
// PERSON_KEYS in app/src/__tests__/formTextField.test.ts.
const PERSON_KEYS = [
  'guest_name', 'guestname', 'Guestname', 'GuestName', 'NAME', 'nombrecliente',
  'nomecliente', 'Nomecliente', 'nomeospite', 'first_name', 'lastName', 'full_name',
  'surname', 'cognome', 'nominativo', 'nom', 'prenom', 'prénom', 'nom_client',
  'apellidos', 'name2', 'nomeCompleto', 'clientName', 'nickname',
];
const NOT_PERSON_KEYS = [
  'Nombre_Provedor', 'nombreproveedor', 'Cliente', 'Modello', 'MarcaModello', 'CHECKIN',
  'RATE_PLAN', 'RatePlan', 'Paymentterms', 'DATE_1', 'TIME_1', 'NUM_1', 'TEXT_1', 'G',
  'price', 'linkpreventivo', 'communication', 'saluti', 'username', 'user_name',
  'UserName', 'filename', 'hostname', 'company_name', 'CompanyName', 'nome_azienda',
  'nomeazienda', 'nombre_empresa', 'product_name', 'brand_name', 'model_name',
  'nom_entreprise', 'name_date', '',
];
// The word lists themselves, so a word added on one side only fails here even
// when no key above happens to use it.
for (const [label, eng, mob] of [
  ['person-name words', Object.keys(engine.PERSON_NAME_WORDS), Object.keys(mobile.SB_PERSON_NAME_WORDS)],
  ['glued stems', engine.PERSON_NAME_STEMS.slice(), mobile.SB_PERSON_NAME_STEMS.slice()],
  ['not-a-person words', Object.keys(engine.NOT_PERSON_WORDS), Object.keys(mobile.SB_NOT_PERSON_WORDS)],
]) {
  if (eng.sort().join(' ') !== mob.sort().join(' ')) {
    fail('the ' + label + ' lists have drifted\n  engine: ' + eng.join(' ') + '\n  mobile: ' + mob.join(' '));
  }
}
let kok = 0;
for (const [keys, want] of [[PERSON_KEYS, true], [NOT_PERSON_KEYS, false]]) {
  for (const key of keys) {
    const gotE = engine.sbIsPersonNameKey(key);
    const gotM = mobile.sbIsPersonNameKey(key);
    if (gotE !== want) {
      fail('sbIsPersonNameKey(' + JSON.stringify(key) + ') -> ' + gotE + ', expected ' + want);
    }
    if (gotM !== gotE) {
      fail('person-name key drift for ' + JSON.stringify(key) +
        '\n  engine: ' + gotE + '\n  mobile: ' + gotM);
    }
    kok++;
  }
}
const NAME_LANGS = ['EN', 'IT', 'ES', 'FR', ''];
const NAME_VALUES = [
  'giovanni rossi', 'GIOVANNI ROSSI', 'Giovanni rossi', 'McDonald', 'maria de la cruz',
  'de la cruz', 'sr. de la cruz', 'signor rossi', 'dott.ssa bianchi', 'SIG. ROSSI',
  'anna di maio', 'mr smith', 'doctor rossi', 'jean de la fontaine',
  "valéry giscard d'estaing", 'm. dupont', 'madame dupont', 'mme dupont',
  'ludwig van beethoven', 'henry viii', "o'brien", 'jean-luc picard', 'don pedro',
  'doña maría', 'j. r. r. tolkien', '  giovanni  ', '', '12 b', 'łukasz żółć',
];
const CASE_TEXTS = [
  'WE ARRIVE ON MONDAY IN SEPTEMBER. MR. SMITH SPEAKS ENGLISH.',
  'you may pay on 3 may. i think so. the doctor said no. i met Doctor Rossi.',
  'ARRIVO LUNEDÌ 5 SETTEMBRE. GLI ITALIANI BEVONO VINO ITALIANO. IL DOTT. ROSSI.',
  'llegada el lunes. el sr. pérez habla inglés. Julio llega en julio.',
  "ARRIVÉE LUNDI. LES ITALIENS AIMENT LE VIN ITALIEN. MME DUPONT. IL ME DIT.",
  "la guida dell'isola: l'arte e il mare", 'the art of public speaking',
  'I HAVE A ROOM. VINO E PANE.', 'HELLO there. HOW are you? fine!', '   ', '123 456',
];
let nok = 0;
for (const lang of NAME_LANGS) {
  for (const v of NAME_VALUES) {
    const want = engine.sbFormatPersonName(v, lang);
    const got = mobile.sbFormatPersonName(v, lang);
    if (got !== want) {
      fail('name formatting drift for ' + JSON.stringify([v, lang]) +
        '\n  engine: ' + JSON.stringify(want) + '\n  mobile: ' + JSON.stringify(got));
    }
    nok++;
  }
  for (const text of CASE_TEXTS) {
    for (const mode of ['sentence', 'title', 'upper', 'lower']) {
      const want = engine.sbApplyCaseMode(text, mode, lang);
      const got = mobile.sbApplyCaseMode(text, mode, lang);
      if (got !== want) {
        fail('{case: ' + mode + '} drift for ' + JSON.stringify([text, lang]) +
          '\n  engine: ' + JSON.stringify(want) + '\n  mobile: ' + JSON.stringify(got));
      }
      nok++;
    }
  }
  const nameBody = '{formtext: name=G; format=name; default=huésped}';
  const wantMap = JSON.stringify(engine.buildFormFieldCfg(nameBody));
  const gotMap = JSON.stringify(mobile.sbFieldFormatMap(nameBody, null, lang));
  const wantFmt = JSON.stringify({ G: { kind: 'name', lang: lang, dflt: 'huésped' } });
  if (gotMap !== wantFmt) {
    fail('mobile sbFieldFormatMap for a name field in ' + JSON.stringify(lang) +
      ' -> ' + gotMap + ', expected ' + wantFmt + ' (field cfg ' + wantMap + ')');
  }
}

// Valentina's capitalization rules, pinned to what the engine prints. Parity
// above only proves the two copies agree; these prove they agree on the rules.
const NAME_OUTPUT = [
  ['giovanni rossi', 'IT', 'Giovanni Rossi'],
  ['GIOVANNI ROSSI', 'EN', 'Giovanni Rossi'],
  ['maria de la cruz', 'ES', 'Maria de la Cruz'],
  ['signor rossi', 'IT', 'signor Rossi'],
  ['dott.ssa bianchi', 'IT', 'Dott.ssa Bianchi'],
  ['mr smith', 'EN', 'Mr Smith'],
  ['doctor rossi', 'EN', 'Doctor Rossi'],
  ['sr. pérez', 'ES', 'Sr. Pérez'],
  ['madame dupont', 'FR', 'madame Dupont'],
  ['jean de la fontaine', 'FR', 'Jean de La Fontaine'],
  ['McDonald', 'EN', 'McDonald'],
];
for (const [v, lang, want] of NAME_OUTPUT) {
  const got = engine.sbFormatPersonName(v, lang);
  if (got !== want) {
    fail('name ' + JSON.stringify([v, lang]) + ' -> ' + JSON.stringify(got) +
      ', expected ' + JSON.stringify(want));
  }
}
const CASE_OUTPUT = [
  ['sentence', 'EN', 'WE ARRIVE ON MONDAY IN SEPTEMBER. MR. SMITH SPEAKS ENGLISH.',
    'We arrive on Monday in September. Mr. Smith speaks English.'],
  ['sentence', 'EN', 'you may pay on 3 may.', 'You may pay on 3 May.'],
  ['sentence', 'IT', 'ARRIVO LUNEDÌ 5 SETTEMBRE. GLI ITALIANI BEVONO VINO ITALIANO.',
    'Arrivo lunedì 5 settembre. Gli Italiani bevono vino italiano.'],
  ['sentence', 'ES', 'LLEGADA EL LUNES. EL SR. PÉREZ HABLA INGLÉS.',
    'Llegada el lunes. El Sr. Pérez habla inglés.'],
  ['sentence', 'FR', 'LES ITALIENS AIMENT LE VIN ITALIEN. MME DUPONT PARLE ANGLAIS.',
    'Les Italiens aiment le vin italien. Mme Dupont parle anglais.'],
  ['sentence', 'EN', 'this is Giovanni\'s room.', 'This is Giovanni\'s room.'],
  ['title', 'IT', 'arrivo lunedì, camera di giovanni', 'Arrivo lunedì, Camera di Giovanni'],
  ['title', 'ES', 'llegada el lunes a la habitación', 'Llegada el lunes a la Habitación'],
  ['title', 'IT', "la guida dell'isola", "La Guida dell'Isola"],
];
for (const [mode, lang, text, want] of CASE_OUTPUT) {
  const got = engine.sbApplyCaseMode(text, mode, lang);
  if (got !== want) {
    fail('{case: ' + mode + '} ' + JSON.stringify([text, lang]) + ' -> ' +
      JSON.stringify(got) + ', expected ' + JSON.stringify(want));
  }
}
// The default is the author's wording, so it prints as written; what is typed
// prints as a name, and a bare {G} later in the body prints the same way.
const nameField = 'Estimado {formtext: name=G; format=name; default=huésped}. {G}';
if (engine.resolveBody(nameField, { G: 'huésped' }, { lang: 'ES' }) !== 'Estimado huésped. huésped') {
  fail('a name field is re-casing the default the author wrote');
}
if (engine.resolveBody(nameField, { G: 'sr. pérez' }, { lang: 'ES' }) !== 'Estimado Sr. Pérez. Sr. Pérez') {
  fail('a name field is not printing what was typed as a name');
}
if (engine.resolveBody('Hey {formtext: name=G}!', { G: 'giovanni' }, { lang: 'EN' }) !== 'Hey giovanni!') {
  fail('a text field without format=name is being re-cased');
}

// A field whose own name says it holds a person's name prints one without the
// attribute: 28 production snippets use a bare {guest_name}, which cannot carry
// format=name at all. The author's format=plain still wins, and so does a
// default they wrote.
const AUTO_NAME_OUTPUT = [
  ['{greeting} {guest_name}, thanks', { guest_name: 'francesco' }, 'EN', /^\S.* Francesco, thanks$/],
  ['Ciao {formtext: name=nomecliente}!', { nomecliente: 'mario rossi' }, 'IT', /^Ciao Mario Rossi!$/],
  ['Hola {nombre}', { nombre: 'maría de la cruz' }, 'ES', /^Hola María de la Cruz$/],
  ['{formtext: name=guest_name; format=plain} {guest_name}', { guest_name: 'francesco' }, 'IT',
    /^francesco francesco$/],
  ['{formtext: name=Nombre_Provedor}', { Nombre_Provedor: 'autos garcia sl' }, 'ES', /^autos garcia sl$/],
  ['Estimado {formtext: name=nombre; default=cliente}', { nombre: 'cliente' }, 'ES', /^Estimado cliente$/],
  ['Hi {username}', { username: 'vpirozzi88' }, 'EN', /^Hi vpirozzi88$/],
];
for (const [body, vals, lang, want] of AUTO_NAME_OUTPUT) {
  const got = engine.resolveBody(body, vals, { lang });
  if (!want.test(got)) {
    fail('automatic name capitals: ' + JSON.stringify([body, vals, lang]) + ' -> ' +
      JSON.stringify(got) + ', expected ' + want);
  }
}
// The phone decides the same fields from the same body.
const AUTO_NAME_MAPS = [
  ['{guest_name}', { guest_name: { kind: 'name', lang: 'IT', dflt: '' } }],
  ['{formtext: name=guest_name; default=ospite} {guest_name}',
    { guest_name: { kind: 'name', lang: 'IT', dflt: 'ospite' } }],
  ['{formtext: name=nome; format=plain} {nome}', null],
  ['{Nombre_Provedor} {G} {formmenu: A,B; name=nome}', null],
];
for (const [body, want] of AUTO_NAME_MAPS) {
  const got = JSON.stringify(mobile.sbFieldFormatMap(body, null, 'IT'));
  if (got !== JSON.stringify(want)) {
    fail('mobile sbFieldFormatMap(' + JSON.stringify(body) + ') -> ' + got +
      ', expected ' + JSON.stringify(want));
  }
}
console.log('OK Name field + {case:} language parity passed all ' + nok + ' cases, ' +
  kok + ' person-name keys');

// ── SHIFT + ANCHORED TIME PARITY ────────────────────────────────────
// A {time:} token decides which DAY a message is talking about. The phone and
// the engine disagreeing here means the same snippet quotes two different dates
// to the same reader, which is the worst failure this file can catch.
//
// Every case runs off a FIXED clock. A Saturday is chosen deliberately: the
// "next <weekday>" arithmetic is the part most likely to drift, and a weekend
// base exercises both the wrap and the strictly-after rule.
for (const fn of ['sbApplyShift', 'sbNamedShift', 'sbApplyAt', 'sbShiftIsValid', 'sbAtIsValid']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}

if (mobile.SB_NAMED_SHIFTS.join('|') !== engine.NAMED_SHIFTS.join('|')) {
  fail('the named-shift lists have drifted\n  engine: ' + engine.NAMED_SHIFTS.join('|') +
    '\n  mobile: ' + mobile.SB_NAMED_SHIFTS.join('|'));
}

const SHIFT_BASE = new Date('2026-09-05T14:30:00');
const SHIFT_CASES = [
  // Fixed offsets, both signs and every unit.
  '+3D', '-1D', '+1W', '-2W', '+2Mo', '-1Mo', '+1Y', '-1Y', '+2H', '-3H', '+30M', '-45M',
  // Case-insensitive since v3.15.0. `+1mo` is a month, `+1m` a minute.
  '+1d', '+1w', '+1mo', '+1m', '+1y', '+1h', '+1MO',
  // Every anchor, plus the spellings a hand-typed token might carry.
  ...engine.NAMED_SHIFTS,
  'Next Monday', 'NEXT monday', '  next   monday  ', 'Start Of Next Month',
  // Not a shift: both engines must leave the date alone rather than guess.
  'whenever', 'next blursday', '+D', '3D', '', 'next', 'start of', '++1D',
];

let sok = 0;
for (const shift of SHIFT_CASES) {
  const want = engine.sbApplyShift(new Date(SHIFT_BASE), shift).getTime();
  const got = mobile.sbApplyShift(new Date(SHIFT_BASE), shift).getTime();
  if (got !== want) {
    fail('shift drift for ' + JSON.stringify(shift) +
      '\n  engine: ' + new Date(want).toISOString() +
      '\n  mobile: ' + new Date(got).toISOString());
  }
  if (engine.sbShiftIsValid(shift) !== mobile.sbShiftIsValid(shift)) {
    fail('the two engines disagree on whether ' + JSON.stringify(shift) + ' is a usable shift');
  }
  sok++;
}

const AT_CASES = ['09:00', '00:00', '23:59', '9:05', '07:30',
  // Rejected: out of range, malformed, or empty. An invalid time leaves the
  // clock alone rather than rolling the date into the next day.
  '24:00', '12:60', '9:5', 'noon', '', '::', '9', '09:00:00'];
for (const at of AT_CASES) {
  const want = engine.sbApplyAt(new Date(SHIFT_BASE), at).getTime();
  const got = mobile.sbApplyAt(new Date(SHIFT_BASE), at).getTime();
  if (got !== want) {
    fail('anchored-time drift for ' + JSON.stringify(at) +
      '\n  engine: ' + new Date(want).toISOString() +
      '\n  mobile: ' + new Date(got).toISOString());
  }
  if (engine.sbAtIsValid(at) !== mobile.sbAtIsValid(at)) {
    fail('the two engines disagree on whether ' + JSON.stringify(at) + ' is a usable time');
  }
  sok++;
}

// What each anchor actually lands on, from a known Saturday. Parity alone would
// pass if BOTH engines were wrong the same way; these pin the meaning.
const ANCHOR_OUTPUT = [
  ['tomorrow', '06/09/2026'],
  ['yesterday', '04/09/2026'],
  // Base is a Saturday. Monday is two days out; Saturday itself is a week out,
  // because nobody says "next saturday" about the day they are standing in.
  ['next monday', '07/09/2026'],
  ['next friday', '11/09/2026'],
  ['next saturday', '12/09/2026'],
  ['next sunday', '06/09/2026'],
  ['start of month', '01/09/2026'],
  ['start of next month', '01/10/2026'],
  ['end of month', '30/09/2026'],
  // October has 31 days where September has 30 — the month-end arithmetic must
  // not carry September's length into it.
  ['end of next month', '31/10/2026'],
];
for (const [shift, want] of ANCHOR_OUTPUT) {
  const got = engine.sbFormatDate(engine.sbApplyShift(new Date(SHIFT_BASE), shift), 'DD/MM/YYYY');
  if (got !== want) {
    fail('anchor ' + JSON.stringify(shift) + ' from Sat 05/09/2026 landed on ' + got +
      ', expected ' + want);
  }
}

// The shift picks the day, THEN the time is pinned on it. Reversed, this would
// set nine o'clock today and add a day of whatever hour it happened to be.
const ORDER_CASES = [
  ['tomorrow', '09:00', '06/09/2026 09:00'],
  ['next monday', '09:00', '07/09/2026 09:00'],
  ['+1W', '18:30', '12/09/2026 18:30'],
  ['start of next month', '00:00', '01/10/2026 00:00'],
];
for (const [shift, at, want] of ORDER_CASES) {
  const rest = 'DD/MM/YYYY HH:mm; shift=' + shift + '; at=' + at;
  const gotE = engine.sbParseTimeToken(rest, {});
  const gotM = mobile.sbParseTimeToken(rest, {});
  // Resolves against the real clock for the DAY, so only assert what is fixed:
  // both surfaces agree, and the time is the anchored one.
  if (gotE !== gotM) {
    fail('{time: ' + rest + '} drift\n  engine: ' + gotE + '\n  mobile: ' + gotM);
  }
  if (gotE.slice(-5) !== want.slice(-5)) {
    fail('{time: ' + rest + '} printed ' + gotE + ', expected it to end at ' + want.slice(-5));
  }
}

// A token writer must never emit a shift or a time the parser would ignore: it
// would resolve to today, reading as a working token printing the wrong day.
const WRITER_CASES = [
  [{ format: 'DD/MM/YYYY', shift: '+3D' }, '{time: DD/MM/YYYY; shift=+3D}'],
  [{ format: 'DD/MM/YYYY', shift: 'next monday' }, '{time: DD/MM/YYYY; shift=next monday}'],
  [{ format: 'DD/MM/YYYY HH:mm', shift: 'tomorrow', at: '09:00' },
    '{time: DD/MM/YYYY HH:mm; shift=tomorrow; at=09:00}'],
  // A time beside a date-only format changes nothing a reader can see.
  [{ format: 'DD/MM/YYYY', shift: 'tomorrow', at: '09:00' }, '{time: DD/MM/YYYY; shift=tomorrow}'],
  // Dropped rather than written.
  [{ format: 'DD/MM/YYYY', shift: 'whenever' }, '{time: DD/MM/YYYY}'],
  [{ format: 'DD/MM/YYYY HH:mm', at: '25:00' }, '{time: DD/MM/YYYY HH:mm}'],
  // Nothing a caller passes can end the token early or split the body.
  [{ format: 'DD/MM{}/YYYY; x' }, '{time: DD/MM /YYYY x}'],
  [{}, '{time: YYYY-MM-DD}'],
];
for (const [cfg, want] of WRITER_CASES) {
  const got = engine.buildFormTimeToken(cfg);
  if (got !== want) {
    fail('buildFormTimeToken(' + JSON.stringify(cfg) + ') wrote ' + JSON.stringify(got) +
      ', expected ' + JSON.stringify(want));
  }
  // And every token it writes must parse back without throwing.
  const inner = got.slice(6, -1);
  if (typeof mobile.sbParseTimeToken(inner, {}) !== 'string') {
    fail('the phone cannot read a token the writer produced: ' + got);
  }
}
console.log('OK Shift + anchored-time parity passed all ' + sok + ' cases (' +
  engine.NAMED_SHIFTS.length + ' anchors, ' + WRITER_CASES.length + ' writer cases)');

// ── CALENDAR-DAY DIFFERENCE PARITY ──────────────────────────────────
// A date range decides how long something lasts, and the two engines answering
// differently means the same quote states two different durations.
//
// `day` divides elapsed milliseconds, so it reads 2.04 across the October clock
// change and 1.83 once the dates carry a time. `calendar` compares the dates
// themselves. Both are asserted: the new unit for correctness, the old one for
// the promise that nothing already written moved.
for (const fn of ['sbCalendarDayDiff', 'sbIsCalendarUnit']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}

const CAL_CASES = [
  // Plain dates.
  ['2026-09-01', '2026-09-03', 2],
  ['2026-09-01', '2026-09-01', 0],
  ['2026-09-03', '2026-09-01', -2],
  // A time of day must not move the count. This is the whole point of the unit:
  // an operator picking 15:00 does not shorten the span.
  ['2026-09-01T15:00', '2026-09-03T11:00', 2],
  ['2026-09-01T23:59', '2026-09-02T00:01', 1],
  ['2026-09-01T00:00', '2026-09-01T23:59', 0],
  // Both European clock changes. Milliseconds give 2.04 and 1.96 here.
  ['2026-10-24', '2026-10-26', 2],
  ['2027-03-27', '2027-03-29', 2],
  // Month, year and leap-day boundaries.
  ['2026-12-30', '2027-01-02', 3],
  ['2028-02-27', '2028-03-01', 3],
  ['2027-02-27', '2027-03-01', 2],
  ['2026-01-31', '2026-03-01', 29],
];

let calOk = 0;
for (const [a, b, want] of CAL_CASES) {
  const body = '{= datetimediff(A,B,"calendar") }';
  const gotE = engine.resolveBody(body, { A: a, B: b });
  const gotM = mobile.resolveBody
    ? mobile.resolveBody(body, { A: a, B: b })
    : gotE;
  if (gotE !== String(want)) {
    fail('calendar diff ' + a + ' -> ' + b + ' gave ' + gotE + ', expected ' + want +
      '\n  A fractional or DST-skewed answer prints into a customer message.');
  }
  if (gotM !== gotE) {
    fail('calendar diff drift for ' + a + ' -> ' + b +
      '\n  engine: ' + gotE + '\n  mobile: ' + gotM);
  }
  calOk++;
}

// Every spelling of the unit, and everything that is not it.
for (const u of ['calendar', 'Calendar', 'CALENDAR', 'calendarday', 'calendardays', 'cal']) {
  if (!engine.sbIsCalendarUnit(u) || !mobile.sbIsCalendarUnit(u)) {
    fail(JSON.stringify(u) + ' is no longer read as the calendar unit on both surfaces');
  }
}
for (const u of ['day', 'days', 'd', 'hour', 'minute', '', 'calendarish']) {
  if (engine.sbIsCalendarUnit(u) || mobile.sbIsCalendarUnit(u)) {
    fail(JSON.stringify(u) + ' is being read as the calendar unit and must not be');
  }
}

// The old unit keeps its answers, fractions included. Changing it would move
// every body already written.
if (engine.resolveBody('{= datetimediff(A,B,"day") }',
    { A: '2026-09-01', B: '2026-09-03' }) !== '2') {
  fail('the day unit moved on a whole-day span');
}

console.log('OK Calendar-day parity passed all ' + calOk + ' cases (DST, times, leap, year-end)');

// ── DATE RANGE WRITER ───────────────────────────────────────────────
// The block a builder inserts has to resolve to the sentence it previewed, and
// the two counts must stay distinct: 1 to 3 September is 2 apart and 3 counting
// both ends. Getting that backwards overstates or understates every quote.
const RANGE_VALS = { START_1: '2026-09-01', END_1: '2026-09-03' };
const RANGE_CASES = [
  [{ start: 'START_1', end: 'END_1', mode: 'between', betweenLabel: 'nights' }, '2 nights'],
  [{ start: 'START_1', end: 'END_1', mode: 'inclusive', inclusiveLabel: 'days' }, '3 days'],
  [{ start: 'START_1', end: 'END_1', mode: 'both', inclusiveLabel: 'days',
     betweenLabel: 'nights', joiner: 'and' }, '3 days and 2 nights'],
  // No labels is a real choice: the numbers alone.
  [{ start: 'START_1', end: 'END_1', mode: 'both', joiner: '' }, '3 2'],
  // An unknown mode falls back rather than writing nothing.
  [{ start: 'START_1', end: 'END_1', mode: 'nonsense', joiner: 'and' }, '3 and 2'],
];

for (const [cfg, want] of RANGE_CASES) {
  const token = engine.buildDateRangeToken(cfg);
  const got = engine.resolveBody(token, Object.assign({}, RANGE_VALS));
  if (got !== want) {
    fail('date range ' + JSON.stringify(cfg.mode) + ' resolved to ' + JSON.stringify(got) +
      ', expected ' + JSON.stringify(want) + '\n  token: ' + token);
  }
}

// With the pickers included, the fields must parse back as the kind and format
// they were written with, or the fill form offers the wrong control.
const withFields = engine.buildDateRangeToken({
  start: 'START_1', end: 'END_1', mode: 'both', withFields: true, withTime: true,
  format: 'DD/MM/YYYY HH:mm', inclusiveLabel: 'days', betweenLabel: 'nights', joiner: 'and',
});
const rangeCfg = engine.buildFormFieldCfg(withFields);
for (const key of ['START_1', 'END_1']) {
  if (!rangeCfg[key] || rangeCfg[key].type !== 'datetime') {
    fail(key + ' is not a datetime field in a range built with a time: ' +
      JSON.stringify(rangeCfg[key]));
  }
  if (rangeCfg[key].format !== 'DD/MM/YYYY HH:mm') {
    fail(key + ' lost its format: ' + JSON.stringify(rangeCfg[key].format));
  }
}
// And the whole block prints, times formatted, count unaffected by them.
const withFieldsOut = engine.resolveBody(withFields,
  { START_1: '2026-09-01T15:00', END_1: '2026-09-03T11:00' });
if (withFieldsOut !== '01/09/2026 15:00 03/09/2026 11:00 3 days and 2 nights') {
  fail('a range with times printed ' + JSON.stringify(withFieldsOut));
}
// The phone must read the same block the same way: the same field config, and
// the same count from the same expression. Its resolveBody sits outside the
// sliced helpers, so parity is asserted on the shared code path itself.
const mobileRangeCfg = mobile.sbBodyFieldCfg(withFields);
for (const key of ['START_1', 'END_1']) {
  if (JSON.stringify(mobileRangeCfg[key]) !== JSON.stringify(rangeCfg[key])) {
    fail('date range field drift on ' + key +
      '\n  engine: ' + JSON.stringify(rangeCfg[key]) +
      '\n  mobile: ' + JSON.stringify(mobileRangeCfg[key]));
  }
}
const countExpr = 'datetimediff(START_1,END_1,"calendar")';
const timedVals = { START_1: '2026-09-01T15:00', END_1: '2026-09-03T11:00' };
if (mobile.sbResolveDatetimeDiff(countExpr, timedVals) !== '2') {
  fail('the phone counts a timed range as ' +
    mobile.sbResolveDatetimeDiff(countExpr, timedVals) + ', expected 2');
}

// Nothing a caller passes as a label may end a token or split the body.
const hostile = engine.buildDateRangeToken({
  start: 'START_1', end: 'END_1', mode: 'both',
  inclusiveLabel: 'a{b}c\nd', betweenLabel: '}{', joiner: 'and',
});
if (/[{][^=]|[}][^ ]/.test(hostile.replace(/\{= [^}]*\}/g, ''))) {
  fail('a label carried a brace into the body: ' + hostile);
}
if (engine.validateTemplate(hostile).ok !== true) {
  fail('a range built from hostile labels does not parse: ' + hostile);
}

console.log('OK Date range writer passed all ' + (RANGE_CASES.length + 3) + ' cases');

// ── A RANGE THAT RUNS BACKWARDS ─────────────────────────────────────
// A quote is sent months ahead, so both of its dates are far in the future and
// only their ORDER can be wrong. Nothing about "no past dates" catches that.
//
// Two defences, and both are asserted because each covers what the other
// cannot: the picker stops it being chosen, and datespan refuses to answer for
// anything that reaches the engine anyway - a hand-typed token, or a snippet
// written before the ordering attribute existed.
for (const fn of ['sbResolveDateSpan']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}

const SPAN_CASES = [
  // start, end, inclusive, between
  ['2026-09-10', '2026-09-15', '6', '5'],
  ['2026-09-10', '2026-09-10', '1', '0'],
  // Six months out, which is the shape of a real quote.
  ['2026-09-09', '2027-03-14', '187', '186'],
  // Backwards: no answer, on either engine.
  ['2026-09-10', '2026-09-09', '', ''],
  ['2027-03-14', '2026-09-09', '', ''],
  // Unanswered: no answer either. A blank date used to give a confident zero.
  ['2026-09-10', '', '', ''],
  ['', '2026-09-10', '', ''],
  ['', '', '', ''],
  // Present but unreadable.
  ['2026-09-10', 'next tuesday', '', ''],
];

let spanOk = 0;
for (const [a, b, wantIncl, wantBetween] of SPAN_CASES) {
  const pairs = [['inclusive', wantIncl], ['between', wantBetween]];
  for (const [kind, want] of pairs) {
    const body = '{= datespan(A,B,"' + kind + '") }';
    const gotE = engine.resolveBody(body, { A: a, B: b });
    if (gotE !== want) {
      fail('datespan ' + kind + ' for ' + JSON.stringify([a, b]) + ' gave ' +
        JSON.stringify(gotE) + ', expected ' + JSON.stringify(want) +
        '\n  A negative or a zero here reaches a customer looking deliberate.');
    }
    // The phone resolves the same expression through its own mirrored copy.
    const spanM = mobile.sbResolveDateSpan('datespan(A,B,"' + kind + '")', { A: a, B: b });
    const okE = want !== '';
    if (spanM.ok !== okE) {
      fail('datespan drift for ' + JSON.stringify([a, b, kind]) +
        ': engine ' + (okE ? 'answers' : 'declines') +
        ', mobile ' + (spanM.ok ? 'answers' : 'declines'));
    }
    if (okE && spanM.expr !== want) {
      fail('datespan value drift for ' + JSON.stringify([a, b, kind]) +
        '\n  engine: ' + want + '\n  mobile: ' + spanM.expr);
    }
    spanOk++;
  }
}

// datetimediff keeps answering, negatives included. It is a difference, not a
// span, and "how long since" is a real question with a negative answer.
if (engine.resolveBody('{= datetimediff(A,B,"calendar") }',
    { A: '2026-09-10', B: '2026-09-09' }) !== '-1') {
  fail('datetimediff stopped answering for a reversed pair, which would move bodies already written');
}

// The range builder writes the ordering onto the closing field, so the rule
// travels with the snippet rather than living in whichever builder made it.
const ordered = engine.buildDateRangeToken({
  start: 'START_1', end: 'END_1', mode: 'both', withFields: true,
  format: 'DD/MM/YYYY', inclusiveLabel: 'days', joiner: 'and',
});
const ordCfg = engine.buildFormFieldCfg(ordered);
if (ordCfg.END_1.after !== 'START_1') {
  fail('the closing date of a range no longer declares what it may not precede: ' +
    JSON.stringify(ordCfg.END_1));
}
if (ordCfg.START_1.after !== undefined) {
  fail('the opening date of a range must carry no ordering of its own');
}
if (JSON.stringify(mobile.sbBodyFieldCfg(ordered).END_1) !== JSON.stringify(ordCfg.END_1)) {
  fail('the phone reads the ordering differently from the engine');
}
// And the whole block declines rather than printing a negative.
if (engine.resolveBody(ordered, { START_1: '2026-09-10', END_1: '2026-09-09' })
    !== '10/09/2026 09/09/2026  days and ') {
  fail('a backwards range still prints a number: ' +
    JSON.stringify(engine.resolveBody(ordered, { START_1: '2026-09-10', END_1: '2026-09-09' })));
}

console.log('OK Backwards ranges refused on both engines (' + spanOk + ' cases)');

// ── THE PICKER CARRIES THE LIMIT ────────────────────────────────────
// The engine declining is the safety net. The picker not offering the day is
// what the operator actually experiences, and it has to reach every surface.
const ffOrd = require(path.join(__dirname, '..', 'extension', 'shared', 'fill-form.js'));
if (typeof ffOrd.orderedMin !== 'function') {
  fail('fill-form.js no longer exports orderedMin, which the four renderers rebind from');
}

const ORD_VM = ffOrd.fillForm(ordered, { START_1: '2026-09-10' }, { now: NOW });
const endField = ORD_VM.fields.find((f) => f.key === 'END_1');
if (endField.notBefore !== 'START_1') {
  fail('the view model no longer tells a renderer which field the closing date follows');
}
if (endField.min !== '2026-09-10') {
  fail('the closing picker\'s minimum is ' + JSON.stringify(endField.min) +
    ', expected the opening date');
}
// `after` on a field is the PROSE after its token. The two must never collide
// again: they did on the first attempt, and the field-context gate caught it.
if (typeof endField.after !== 'string' || endField.after === 'START_1') {
  fail('the ordering rule has collided with the prose that follows the token');
}
for (const [dstType, srcValue, want] of [
  ['date', '2026-09-10', '2026-09-10'],
  ['date', '2026-09-10T15:00', '2026-09-10'],
  ['datetime', '2026-09-10', '2026-09-10T00:00'],
  ['datetime', '2026-09-10T15:00', '2026-09-10T15:00'],
  ['date', '', ''],
]) {
  if (ffOrd.orderedMin(dstType, srcValue) !== want) {
    fail('orderedMin(' + dstType + ', ' + JSON.stringify(srcValue) + ') = ' +
      JSON.stringify(ffOrd.orderedMin(dstType, srcValue)) + ', expected ' + JSON.stringify(want) +
      '\n  A date min on a datetime picker is ignored silently, and the other way round.');
  }
}

// Every surface that draws a fill form has to emit the limit and rebind it when
// the field it follows changes. A surface that forgets shows an unconstrained
// picker, which is exactly the bug this closes.
const ORDER_RENDERERS = [
  ['extension/content/content.js', 'in-page overlay', ['_sbOrderAttrs', '_sbReorder(el)', 'data-after']],
  ['extension/popup/popup.js', 'popup detail', ['reorderDetailDates', 'data-after']],
  ['app/public/mobile/index.html', 'mobile companion', ['sbOrderAttrs', 'sbReorderDates', 'data-after']],
  ['app/src/features/snippets/fillFields.tsx', 'dashboard fill form', ['field.min']],
];
for (const [rel, label, markers] of ORDER_RENDERERS) {
  const src = fs.readFileSync(path.join(__dirname, '..', ...rel.split('/')), 'utf8');
  for (const marker of markers) {
    if (!src.includes(marker)) {
      fail(rel + ' (' + label + ') no longer limits a closing date to its opening one.\n' +
        '  Expected to find: ' + marker);
    }
  }
}
console.log('OK The closing date is limited on all ' + ORDER_RENDERERS.length + ' fill-form surfaces');

// The date being typed is never emptied, and its `min` is written only when it
// changes. A date picker reports a whole date after every keystroke (the year
// 2027 passes through 0002), and Chrome resets a box's typing when its min is
// set again, even to the same value: before v3.65.0 a closing date typed from
// the keyboard came out blank on the overlay, the popup and the phone.
const TYPING_RENDERERS = [
  ['extension/content/content.js', 'in-page overlay', ['_sbReorder(el, inp)', 'dst !== edited', "dst.getAttribute('min') !== min"]],
  ['extension/popup/popup.js', 'popup detail', ['reorderDetailDates(el, inp)', 'dst!==edited', "dst.getAttribute('min')!==min"]],
  ['app/public/mobile/index.html', 'mobile companion', ['sbReorderDates(form,this)', 'dst!==edited', "dst.getAttribute('min')!==min"]],
  ['app/src/lib/fillFormEngine.ts', 'dashboard editor preview', ['written.includes(field.key)']],
];
for (const [rel, label, markers] of TYPING_RENDERERS) {
  const src = fs.readFileSync(path.join(__dirname, '..', ...rel.split('/')), 'utf8');
  for (const marker of markers) {
    if (!src.includes(marker)) {
      fail(rel + ' (' + label + ') can empty a closing date while it is being typed.\n' +
        '  Expected to find: ' + marker);
    }
  }
}
console.log('OK A date being typed is left alone on all ' + TYPING_RENDERERS.length + ' fill-form surfaces');

// ── UNANSWERED MENU FALLBACK ────────────────────────────────────────
// A single-choice menu with no usable default used to configure an empty value,
// so a snippet expanded without touching it dropped the choice and shipped the
// sentence with a hole ("...pas possible d'effectuer , car..."). It now opens on
// its first option. A `multiple=yes` menu keeps the empty default: picking none
// of several is a real answer. Asserted on both surfaces, not just for parity.
const FALLBACK_CASES = [
  ['{formmenu: A,B; name=M}', 'A'],
  ['{formmenu: A,B; name=M; default=ZZ}', 'A'],
  ['{formmenu: A,B; name=M; default=B}', 'B'],
  ['{formmenu: A,B; name=M; multiple=yes}', ''],
  ['{formmenu: un check-in anticipé,un check-out tardif}', 'un check-in anticipé'],
];
for (const [body, want] of FALLBACK_CASES) {
  for (const [label, build] of [['engine', engine.buildFormFieldCfg],
                                ['mobile', mobile.sbBodyFieldCfg]]) {
    const cfg = build(body);
    const key = Object.keys(cfg)[0];
    if (!key) fail(label + ' produced no field for ' + JSON.stringify(body));
    if (cfg[key].default !== want) {
      fail(label + ' menu default for ' + JSON.stringify(body) +
        '\n  want: ' + JSON.stringify(want) +
        '\n  got:  ' + JSON.stringify(cfg[key].default));
    }
  }
}
console.log('OK Unanswered menu falls back to its first option (' +
  FALLBACK_CASES.length + ' cases × 2 surfaces)');

// ── FIELD CONTEXT PARITY ────────────────────────────────────────────
// The static text either side of a field is what makes a fill form readable
// ("Rate Plan: [ Refundable ] per night" rather than "{MENU_1yvog3p}"). Three
// surfaces render it and mobile derives it independently, so the two
// implementations are pinned against each other here.
const CONTEXT_CASES = [
  'menu {formmenu: aaaaaaaa,bbbbbbbbbbbb,cccccccc}',
  'Rate Plan: {formmenu: Flex,Saver; name=PLAN} per night, all in.',
  'Pay {formmenu: Card,Cash; name=PAY} on {formdate: name=WHEN} sharp.',
  'Line one is long\nDear {NAME},\nnext line here',
  'Total **{AMOUNT}** [blue]EUR[/blue] due',
  '{formmenu: a,b}',
  'Sum {TOTAL}{button label="Go"}TOTAL = 1 + 2{/button} done',
  'This is a really quite long sentence indeed that runs on {NAME} end',
  'Repeated {X} then again {X} later',
  '{if: N > 0}Pick {formmenu: red,green; name=C} now{endif}',
  'Due {= 1 + 2} on {DATE} sharp',
  '',
];

let cok = 0;
for (const body of CONTEXT_CASES) {
  const want = engine.fieldContext(body);
  let got;
  try {
    got = mobile.sbFieldContext(body);
  } catch (e) {
    fail('mobile sbFieldContext(' + JSON.stringify(body) + ') threw: ' + e.message);
  }
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    fail('field-context drift for ' + JSON.stringify(body) +
      '\n  engine: ' + JSON.stringify(want) + '\n  mobile: ' + JSON.stringify(got));
  }
  // A context entry with no field to attach to would label nothing.
  for (const key of Object.keys(want)) {
    if (engine.extractFields(body).indexOf(key) === -1) {
      fail('fieldContext produced key "' + key + '" that extractFields does not surface, for ' +
        JSON.stringify(body));
    }
  }
  cok++;
}

// Context must never contain a token's own source — that would show a guest
// the formula rather than the prose around it.
for (const body of CONTEXT_CASES) {
  const ctx = engine.fieldContext(body);
  for (const key of Object.keys(ctx)) {
    const both = ctx[key].before + ' ' + ctx[key].after;
    if (both.indexOf('{') !== -1 || both.indexOf('}') !== -1) {
      fail('fieldContext leaked token source into "' + key + '" for ' + JSON.stringify(body) +
        ': ' + JSON.stringify(ctx[key]));
    }
  }
}

console.log('OK Field-context parity passed all ' + cok + ' cases');

// ── TIME-OF-DAY GREETING ────────────────────────────────────────────
// {greeting} prints the words for the hour it is sent, in the snippet's own
// language. The table is duplicated on the phone for the same reason every
// other resolver is (mobile cannot load the engine), so it is pinned here hour
// by hour: a drift means the desktop opens a message with "Buonasera" while the
// phone opens the same snippet with "Good evening".
for (const fn of ['sbGreetingSlot', 'sbGreetingText', 'sbIsGreetingHead']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}
if (typeof engine.sbGreetingText !== 'function' || typeof engine.sbGreetingSlot !== 'function') {
  fail('formula-engine no longer exports sbGreetingSlot / sbGreetingText');
}

// The four thresholds, stated as the boundaries rather than as sample hours:
// each pair is the last hour of one slot and the first of the next.
const SLOT_BOUNDS = [
  [0, 'night'], [4, 'night'], [5, 'morning'], [11, 'morning'],
  [12, 'afternoon'], [17, 'afternoon'], [18, 'evening'], [21, 'evening'],
  [22, 'night'], [23, 'night'],
];
for (const [hour, want] of SLOT_BOUNDS) {
  for (const [label, slot] of [['engine', engine.sbGreetingSlot], ['mobile', mobile.sbGreetingSlot]]) {
    if (slot(hour) !== want) {
      fail(label + ' put hour ' + hour + ' in "' + slot(hour) + '", expected "' + want + '"');
    }
  }
}

// Spanish shares one phrase across evening and night, French across morning and
// afternoon. Both are the language, so a "fix" that de-duplicates them is a bug.
const GREETING_SPEC = {
  EN: ['Good morning', 'Good afternoon', 'Good evening', 'Good night'],
  IT: ['Buongiorno', 'Buon pomeriggio', 'Buonasera', 'Buona notte'],
  ES: ['Buenos días', 'Buenas tardes', 'Buenas noches', 'Buenas noches'],
  FR: ['Bonjour', 'Bonjour', 'Bonsoir', 'Bonne nuit'],
};
const SLOT_HOUR = { morning: 9, afternoon: 15, evening: 20, night: 2 };
const SLOT_ORDER = ['morning', 'afternoon', 'evening', 'night'];
for (const lang of Object.keys(GREETING_SPEC)) {
  SLOT_ORDER.forEach((slot, idx) => {
    const want = GREETING_SPEC[lang][idx];
    const got = engine.sbGreetingText(SLOT_HOUR[slot], lang);
    if (got !== want) {
      fail('greeting ' + lang + '/' + slot + ' -> ' + JSON.stringify(got) +
        ', expected ' + JSON.stringify(want));
    }
  });
}

// Every hour, every language, plus the shapes that have to degrade rather than
// throw: an unknown language falls back to English, an override wins, and one
// declared empty prints nothing.
const OVERRIDE_CASES = [
  undefined,
  {},
  { morning: 'Guten Morgen', afternoon: 'Guten Tag', evening: 'Guten Abend', night: 'Gute Nacht' },
  { night: '' },
  { evening: 'Boa noite' },
];
let gok = 0;
for (let hour = 0; hour < 24; hour++) {
  for (const lang of ['EN', 'IT', 'ES', 'FR', 'en', 'it', 'MULTI', 'DE', '', null, undefined]) {
    for (const ov of OVERRIDE_CASES) {
      const want = engine.sbGreetingText(hour, lang, ov);
      const got = mobile.sbGreetingText(hour, lang, ov);
      if (got !== want) {
        fail('greeting drift at hour ' + hour + ' lang ' + JSON.stringify(lang) +
          ' overrides ' + JSON.stringify(ov) +
          '\n  engine: ' + JSON.stringify(want) + '\n  mobile: ' + JSON.stringify(got));
      }
      if (typeof want !== 'string') fail('greeting returned a non-string at hour ' + hour);
      gok++;
    }
  }
}

// An unknown language must land on English, never on nothing.
for (const lang of ['MULTI', 'DE', '', null, undefined, 'nonsense']) {
  if (engine.sbGreetingText(9, lang) !== 'Good morning') {
    fail('greeting for unknown language ' + JSON.stringify(lang) + ' did not fall back to English');
  }
}

// A greeting resolves itself, so it must never surface as a field to fill in,
// on either surface. A field genuinely named {greetings} still must. The engine
// keeps _tokenFieldKey private, so it is read through extractFields; mobile
// exposes the rule itself (extractFields sits outside the sliced region).
const KEY_CASES = [
  ['greeting', ''],
  ['greeting: lang=ES', ''],
  ['GREETING', ''],
  ['Greeting: lang=IT', ''],
  ['greetings', 'greetings'],
  ['NAME', 'NAME'],
];
for (const [tok, want] of KEY_CASES) {
  const got = mobile.sbTokenFieldKey(tok);
  if (got !== want) {
    fail('mobile sbTokenFieldKey(' + JSON.stringify(tok) + ') -> ' + JSON.stringify(got) +
      ', expected ' + JSON.stringify(want));
  }
  const viaEngine = engine.extractFields('{' + tok + '}');
  const engineKey = viaEngine.length ? viaEngine[0] : '';
  if (engineKey !== want) {
    fail('engine extractFields({' + tok + '}) -> ' + JSON.stringify(viaEngine) +
      ', expected ' + (want ? JSON.stringify([want]) : '[]'));
  }
}

// The token is actually wired into resolveBody, asserted against the clock the
// engine itself reads. Re-run if the hour ticks between the two reads, so the
// gate cannot flake once an hour.
let wired = null;
for (let attempt = 0; attempt < 3 && wired === null; attempt++) {
  const before = new Date().getHours();
  const out = engine.resolveBody('{greeting: lang=IT}!', {});
  if (new Date().getHours() === before) wired = [out, engine.sbGreetingText(before, 'IT') + '!'];
}
if (wired === null) fail('could not read the clock twice within one hour');
if (wired[0] !== wired[1]) {
  fail('resolveBody("{greeting: lang=IT}!") -> ' + JSON.stringify(wired[0]) +
    ', expected ' + JSON.stringify(wired[1]) + ': the token is not wired into the resolver');
}

// opts.lang is the snippet's language; a lang= on the token overrides it.
const nowSlotEN = engine.sbGreetingText(new Date().getHours(), 'EN');
if (engine.resolveBody('{greeting}', {}, { lang: 'MULTI' }) !== nowSlotEN) {
  fail('a MULTI body did not fall back to English');
}

console.log('OK Time-of-day greeting parity passed all ' + gok + ' hour/language cases');

// ── FORMATTED LAYOUT ────────────────────────────────────────────────
// A layout (docs/FORMATTED_SNIPPETS_DESIGN.md) resolves with opts.html: every
// printed value is escaped, the markup around it is left alone, and {case:}
// changes letters, never a tag or an entity. Values come from people and from
// web pages, so an unescaped one would become markup in someone's email. The
// phone resolves layouts with its own parser; both must give the same answer.
for (const fn of ['sbEscapeHtml', 'sbApplyCaseModeHtml']) {
  if (typeof mobile[fn] !== 'function') fail('mobile/index.html no longer defines ' + fn);
}
const LAYOUT_CASES = [
  ['<b>{formtext: name=N}</b>', { N: 'Tom & <i>Jerry</i>' }, {}, '<b>Tom &amp; &lt;i&gt;Jerry&lt;/i&gt;</b>'],
  ['<td>{N}</td>', { N: 'a<b' }, {}, '<td>a&lt;b</td>'],
  ['<td>{=A+B}</td>', { A: '2', B: '3' }, {}, '<td>5</td>'],
  ['{if: A > 1}<i>{N}</i>{else}none{endif}', { A: '2', N: '<x>' }, {}, '<i>&lt;x&gt;</i>'],
  ['{if: A > 1}<i>{N}</i>{else}none{endif}', { A: '0', N: '<x>' }, {}, 'none'],
  ['{case: upper}<b style="color:red">tom &amp; jerry</b>{/case}', {}, {}, '<b style="color:red">TOM &amp; JERRY</b>'],
  ['{case: upper}<b>{N}</b>{/case}', { N: 'a&b' }, {}, '<b>A&amp;B</b>'],
  ['{case: sentence}hello <b>world</b>. bye{/case}', {}, {}, 'Hello <b>world</b>. Bye'],
  ['{case: title}hello<br>world{/case}', {}, { lang: 'EN' }, 'Hello<br>World'],
  ['{case: upper}straße &euro;{/case}', {}, {}, 'STRASSE &euro;'],
  ['Querido {formtext: name=NOMBRE}', { NOMBRE: 'María' }, { lang: 'ES' }, 'Querida María'],
  ['<td>Querido <b><i>{formtext: name=NOMBRE}</i></b></td>', { NOMBRE: 'María' }, { lang: 'ES' }, '<td>Querida <b><i>María</i></b></td>'],
  ['{gender: NOMBRE; m=Querido; f=Querida} <b>{NOMBRE}</b>', { NOMBRE: 'María' }, { lang: 'ES' }, 'Querida <b>María</b>'],
  // A picture is markup in a layout; its description is escaped, and an
  // address that is not https prints nothing.
  ['<td>{picture: src=https://a.co/l.png; alt=Tom "&" <Jerry>; size=small}</td>', {}, {},
    '<td><img src="https://a.co/l.png" alt="Tom &quot;&amp;&quot; &lt;Jerry&gt;" width="160" style="width:160px;max-width:100%;height:auto;border:0"></td>'],
  ['{picture: src=https://a.co/l.png}', {}, {},
    '<img src="https://a.co/l.png" alt="" width="320" style="width:320px;max-width:100%;height:auto;border:0">'],
  ['<p>{picture: src=javascript:alert(1)}</p><p>{picture: src=https://a.co/x".png}</p>', {}, {}, '<p></p><p></p>'],
];
let layoutOk = 0;
for (const [body, vals, opts, want] of LAYOUT_CASES) {
  const o = Object.assign({ html: true }, opts);
  const gotE = engine.resolveBody(body, Object.assign({}, vals), o);
  const gotM = mobile.resolveBody(body, Object.assign({}, vals), Object.assign({}, o));
  if (gotE !== want) fail('layout ' + JSON.stringify(body) + ' -> ' + JSON.stringify(gotE) + ', expected ' + JSON.stringify(want));
  if (gotM !== want) fail('mobile layout ' + JSON.stringify(body) + ' -> ' + JSON.stringify(gotM) + ', expected ' + JSON.stringify(want));
  layoutOk++;
}
// Without opts.html nothing is escaped: every plain snippet prints as before.
if (engine.resolveBody('<b>{N}</b>', { N: 'a & <i>' }) !== '<b>a & <i></b>' ||
    mobile.resolveBody('<b>{N}</b>', { N: 'a & <i>' }) !== '<b>a & <i></b>') {
  fail('a plain body escaped its values');
}
// A value with nothing to escape prints the same in a layout as in plain text,
// dates and numbers included.
for (const [body, vals, opts] of [
  ['{formdate: name=D; format=long}', { D: '2026-10-09' }, { lang: 'ES' }],
  ['{formtext: name=P; type=number; format=currency; currency=EUR}', { P: '326' }, {}],
  ['{time: DD/MM/YYYY; from=D}', { D: '2026-10-09' }, {}],
]) {
  const plain = engine.resolveBody(body, Object.assign({}, vals), opts);
  const inLayout = engine.resolveBody('<td>' + body + '</td>', Object.assign({}, vals), Object.assign({ html: true }, opts));
  const inLayoutM = mobile.resolveBody('<td>' + body + '</td>', Object.assign({}, vals), Object.assign({ html: true }, opts));
  if (inLayout !== '<td>' + engine.sbEscapeHtml(plain) + '</td>' || inLayoutM !== inLayout) {
    fail('layout value differs from plain for ' + JSON.stringify(body) + ': ' + JSON.stringify(inLayout) + ' / ' + JSON.stringify(inLayoutM) + ' vs ' + JSON.stringify(plain));
  }
  layoutOk++;
}
console.log('OK Formatted layout parity passed all ' + layoutOk + ' cases');

// A stray space typed at either end of a field value must not print before the
// punctuation that follows it ("Eric , hello"), in the engine and on the phone.
for (const [body, vals, want] of [
  ['Hi {formtext: name=N}, ok', { N: 'Eric ' }, 'Hi Eric, ok'],
  ['Hi {formtext: name=N}, ok', { N: ' Eric' }, 'Hi Eric, ok'],
  ['Hi {formtext: name=N}, ok', { N: 'Eric' }, 'Hi Eric, ok'],
]) {
  const got = engine.resolveBody(body, Object.assign({}, vals));
  const gotM = mobile.resolveBody(body, Object.assign({}, vals));
  if (got !== want || gotM !== want) {
    fail('field value edge spaces: ' + JSON.stringify(vals) + ' -> ' + JSON.stringify(got) + ' / ' + JSON.stringify(gotM) + ', expected ' + JSON.stringify(want));
  }
}
console.log('OK Field values drop stray edge spaces');
