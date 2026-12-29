// Fill-in form for prompts gate.
//
// A prompt can hold blanks ({formtext:}, {formmenu:}, {formdate:}, and {NAME}
// repeating one of them) and is filled in, on every surface, by the same form a
// snippet is. Two shared modules decide it:
//
//   extension/shared/fill-form.js     promptForm: the boxes, and the finished text
//   extension/shared/memory-pack.js   promptBlanks, labelPrompt, promptPieces:
//                                     the blanks by name, wherever a prompt is
//                                     shown or handed out without a form
//
// A prompt is not a snippet: its text is instructions to an AI, full of braces,
// brackets and asterisks that must reach it untouched. So this gate checks:
//   1. what the form asks for and what comes out, on the extension's engine;
//   2. the phone's own parser gives the same form and the same text;
//   3. the names shown without a form are the ones the form asks for;
//   4. a Brain goes in after the blanks, byte for byte;
//   5. every surface goes through these, and none prints the code.
//
// The dashboard's own readers are held to the module by
// app/src/__tests__/promptBlanks.test.ts, a prompt's Brain by
// scripts/check-prompt-brain.js, and the AI app link by scripts/check-mcp-link.js.
//
// Run: node scripts/check-prompt-form.js

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const ff = require(path.join(ROOT, 'extension', 'shared', 'fill-form.js'));
const pack = require(path.join(ROOT, 'extension', 'shared', 'memory-pack.js'));

let failed = 0;
function check(name, got, want) {
  if (JSON.stringify(got) === JSON.stringify(want)) { console.log('  OK  ' + name); return; }
  failed += 1;
  console.error('  X   ' + name + '\n        got  ' + JSON.stringify(got) + '\n        want ' + JSON.stringify(want));
}

const NOW = new Date(2027, 0, 5, 9, 30);
const BRAIN = pack.brainToken({ id: '11111111-2222-3333-4444-555555555555', name: 'Marketing' });
const REPLY = 'Write a reply to {formtext: name=READER} about {formtext: name=TOPIC; label=The topic}, in a ' +
  '{formmenu: friendly,formal; name=TONE} tone.\nMention {TOPIC} first.';

// ── 1. the form, on the extension's engine ────────────────────────────
const cases = [
  ['every kind of blank, and a repeat', REPLY, { READER: 'Sam', TOPIC: 'a refund', TONE: 'formal' },
    'Write a reply to Sam about a refund, in a formal tone.\nMention a refund first.'],
  ['a menu opens on its first choice', REPLY, { READER: 'Sam', TOPIC: 'rain' },
    'Write a reply to Sam about rain, in a friendly tone.\nMention rain first.'],
  ['JSON, code, placeholders and Markdown stay as written',
    '**Return** JSON {"a": {"b": 1}}, `{x}` and {{raw}} on {formtext: name=TOPIC}. [note] {OTHER} {time: DD} item(s) {=1+1}', { TOPIC: 'x' },
    '**Return** JSON {"a": {"b": 1}}, `{x}` and {{raw}} on x. [note] {OTHER} {time: DD} item(s) {=1+1}'],
  ['what is typed goes in as typed', 'About {formtext: name=TOPIC}.', { TOPIC: '{TOPIC} **b** {=2+2} [blue]c[/blue] $& $1' },
    'About {TOPIC} **b** {=2+2} [blue]c[/blue] $& $1.'],
  ['a blank called like a word of the engine', 'Say {formtext: name=GREETING} and {GREETING}.', { GREETING: 'hey' }, 'Say hey and hey.'],
  ['a repeat before the blank it repeats', 'On {TOPIC}: {formtext: name=TOPIC}.', { TOPIC: 'rain' }, 'On rain: rain.'],
  ['a labelled line left empty goes', 'Task.\nAudience: {formtext: name=WHO}\nEnd.', {}, 'Task.\nEnd.'],
  ['a date in the author\'s format', 'Due {formdate: name=DUE; format=DD/MM/YYYY}.', { DUE: '2027-03-09' }, 'Due 09/03/2027.'],
  ['a number', 'In {formtext: name=WORDS; type=number} words.', { WORDS: '150' }, 'In 150 words.'],
  ['several choices', 'Use {formmenu: tables,lists,quotes; name=PARTS; multiple=yes}.', { PARTS: 'tables, quotes' }, 'Use tables, quotes.'],
  ['a Brain stays where it stands', BRAIN + '\n\nWrite about {formtext: name=TOPIC}.', { TOPIC: 'rain' }, BRAIN + '\n\nWrite about rain.'],
];
const PLAIN = ['', 'Plain.', '{TOPIC}', '{"a": 1}', '{{TOPIC}} {if: A > 1}x{endif}', BRAIN];

console.log('The form');
for (const [name, text, values, want] of cases) {
  check(name, ff.promptForm(text, values, { now: NOW }).preview, want);
}
check('no blanks, no form', PLAIN.map((t) => [ff.promptHasBlanks(t), ff.promptForm(t, {})]), PLAIN.map(() => [false, null]));
const reply = ff.promptForm(REPLY, {}, { now: NOW });
check('each box says what it asks for, in the author\'s words', reply.fields.map((f) => [f.key, f.label, f.hint]),
  [['READER', 'Reader', 'Reader'], ['TOPIC', 'The topic', 'The topic'], ['TONE', 'Tone', 'Tone']]);
check('an empty box is named before the prompt goes out', ff.unfinished('', reply.fields).map((i) => [i.kind, i.text]),
  [['empty', 'Reader'], ['empty', 'The topic']]);
check('a prompt offers no filling from a link', [reply.linkable, reply.fields.some((f) => !!f.link)], [false, false]);

// ── 2. the phone's own parser, through its own copy of the module ─────
const MOBILE_SRC = read('app', 'public', 'mobile', 'index.html');
function between(src, from, to, what) {
  const a = src.indexOf(from);
  const b = a === -1 ? -1 : src.indexOf(to, a);
  if (a === -1 || b === -1) {
    console.error('X app/public/mobile/index.html: cannot find ' + what + ' (' + JSON.stringify(from) + ')');
    process.exit(1);
  }
  return src.slice(a, b);
}
const phone = { console };
phone.window = phone;
vm.createContext(phone);
vm.runInContext(between(MOBILE_SRC, 'var FUNS = {', 'window.SBFillFormEngine = {', 'the phone\'s parser') +
  between(MOBILE_SRC, 'window.SBFillFormEngine = {', '\n};', 'the phone\'s adapter') + '\n};', phone);
const fillBlock = between(MOBILE_SRC, '<!-- SB_FILL_FORM:BEGIN', '<!-- SB_FILL_FORM:END', 'the phone\'s copy of fill-form.js');
vm.runInContext(fillBlock.slice(fillBlock.indexOf('<script>') + '<script>'.length, fillBlock.lastIndexOf('</script>')), phone);

console.log('The phone');
const shape = (vm_) => vm_ && {
  preview: vm_.preview,
  fields: vm_.fields.map((f) => [f.key, f.type, f.label, f.value, f.options, f.picks, f.before, f.after]),
};
for (const [name, text, values] of cases) {
  check(name + ': as the extension', shape(phone.SBFillForm.promptForm(text, values, { now: NOW })), shape(ff.promptForm(text, values, { now: NOW })));
}
check('no blanks, no form', PLAIN.map((t) => phone.SBFillForm.promptHasBlanks(t)), PLAIN.map(() => false));

// ── 3. the names shown without a form ─────────────────────────────────
console.log('Without a form');
for (const [name, text] of cases) {
  const asked = ff.promptForm(text, {}, { now: NOW }).fields.map((f) => [f.key, f.label]);
  check(name + ': the same blanks by the same names', pack.promptBlanks(text).map((b) => [b.name, b.title]), asked);
  check(name + ': no code left', /\{\s*form|\{brain/i.test(pack.labelPrompt(text)), false);
  check(name + ': cut into pieces and put together again, the same text',
    pack.promptPieces(text).map((p) => p.raw || p.text).join(''), text);
}
check('a prompt without blanks reads as it is written', PLAIN.slice(0, 5).map((t) => pack.labelPrompt(t)), PLAIN.slice(0, 5));
check('an AI app is told the choices', pack.labelBlanks('In a {formmenu: friendly,formal; name=TONE} tone.', true), 'In a [Tone: friendly or formal] tone.');
check('a first line cut inside a blank', pack.labelPrompt('Write to {formtext: name=REA'), 'Write to …');
const parts = ['Write about {formtext: name=TOPIC}.', 'Mention {TOPIC}, then {TOPIC}.'];
check('a part knows the blanks of the others', pack.promptPieces(parts[1], parts.join('\n')).filter((p) => p.raw).map((p) => p.title), ['Topic', 'Topic']);
check('its settings move when the place that held them goes', pack.keepBlanks(parts, ['Write.', parts[1]]),
  ['Write.', 'Mention {formtext: name=TOPIC}, then {TOPIC}.']);
check('and nothing moves while they stand', pack.keepBlanks(parts, parts), parts);

// ── 4. the Brain goes in last ─────────────────────────────────────────
console.log('With a Brain');
const lookup = { '11111111-2222-3333-4444-555555555555': { name: 'Marketing', items: [{ name: 'Tone', body: 'Costs $1, $& and {TOPIC}.' }] } };
const byToken = {};
pack.brainTokens(BRAIN).forEach((token) => { byToken[token] = pack.resolvePromptBrains(token, lookup); });
const answered = ff.promptForm(BRAIN + '\n\nAbout {formtext: name=TOPIC}.', { TOPIC: 'rain' }).preview;
check('put into a filled-in prompt as into any other', pack.putBrains(answered, byToken), pack.resolvePromptBrains(answered, lookup));
check('and nothing in it is taken for a blank', pack.putBrains(answered, byToken).includes('Costs $1, $& and {TOPIC}.'), true);

// ── 5. every surface ──────────────────────────────────────────────────
console.log('Every surface');
const CONTENT = read('extension', 'content', 'content.js');
const PICKER = read('extension', 'content', 'memory-picker.js');
const POPUP = read('extension', 'popup', 'popup.js');
const MODAL = read('app', 'src', 'features', 'prompts', 'PromptPreviewModal.tsx');
const EDITOR = read('app', 'src', 'features', 'prompts', 'PromptBlockEditor.tsx');
const CARD = read('app', 'src', 'features', 'prompts', 'PromptCard.tsx');
const PALETTE = read('app', 'src', 'lib', 'commandPalette.ts');
const MCP = read('services', 'supabase', 'functions', 'mcp', 'server.js');
const NOTION = read('services', 'supabase', 'functions', 'notion-prompt-push', 'index.ts');
const has = (name, src, ...pieces) => check(name, pieces.filter((p) => !src.includes(p)), []);

has('the """ menu opens the form', CONTENT, 'promptForm(snip.body', 'promptHasBlanks(');
has('the menu shows a prompt by its words', CONTENT, 'labelPrompt(');
has('the Context panel fills each prompt before it inserts', PICKER, 'fillPrompts(', 'asksFor(', 'fillPrompt(');
has('the popup opens the form', POPUP, 'promptForm(p.content', 'promptHasBlanks(p.content)', 'labelPrompt(p.content)');
has('the dashboard\'s Use window opens the form', MODAL, 'PromptFillForm', 'putBrains(');
has('the dashboard\'s editor lists the blanks and keeps them', EDITOR, 'PromptBlanks', 'keepBlanks(', 'PromptBlankDialog');
has('the dashboard\'s card and search show them by name', CARD + PALETTE, 'labelPrompt(p', 'labelPrompt(');
has('the phone opens the form', MOBILE_SRC, 'if(promptAsks(p)){openPromptForm(p);return;}', 'SBFillForm.promptForm(p.content', 'SBFillForm.promptHasBlanks(');
has('the phone\'s cards, search and edit window show them by name', MOBILE_SRC,
  "SBMemoryPack.labelPrompt((p.content||'')", 'SBMemoryPack.labelPrompt(p.content)', "SBMemoryPack.labelPrompt(String(item.content||'')",
  'SBMemoryPack.promptPieces(text,editPromptWhole)', 'SBMemoryPack.keepBlanks(');
has('the AI app link names them and says to ask', MCP, 'pack.labelBlanks(prompt.text, true)', 'TEXT.blanks(', 'pack.labelPrompt(row.summary)');
check('and shows no prompt by its Brain alone', MCP.includes('labelBrainTokens('), false);
has('the Notion copy names them', NOTION, "labelPrompt(prompt.content ?? '')");

if (failed) {
  console.error('\nX Fill-in form for prompts: ' + failed + ' check(s) failed');
  process.exit(1);
}
console.log('OK Fill-in form for prompts gate');
