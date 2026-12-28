#!/usr/bin/env node
// Keeps the phone's copy of the counting rules identical to the canonical
// file. Run without arguments to write the copy, or with --check to assert it
// matches (a gate).
//
//   app/public/mobile/index.html   single-file app by design, cannot load
//                                  extension/shared/token-use.js at runtime
//
// A surface that hands text out without asking, or without counting, gives
// uses away without a word. So --check also fails when a surface stops loading
// the module or one of its ways out stops asking or counting.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SOURCE = path.join(ROOT, 'extension', 'shared', 'token-use.js');
const MOBILE = path.join(ROOT, 'app', 'public', 'mobile', 'index.html');
const BEGIN = '<!-- SB_TOKEN_USE:BEGIN (generated from extension/shared/token-use.js by scripts/sync-token-use.js, do not edit) -->';
const END = '<!-- SB_TOKEN_USE:END -->';
const ANCHOR = '<!-- SB_MEMORY_PACK:END -->';

// Windows checkouts can hold these files with CRLF while the blobs are LF.
const read = (file) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const at = (...parts) => read(path.join(ROOT, ...parts));

function withBlock(html) {
  const desired = BEGIN + '\n<script>\n' + read(SOURCE).trimEnd() + '\n</script>\n' + END;
  const start = html.indexOf(BEGIN);
  const stop = html.indexOf(END);
  if (start !== -1 && stop !== -1) return html.slice(0, start) + desired + html.slice(stop + END.length);
  const anchor = html.indexOf(ANCHOR);
  if (anchor === -1) throw new Error('mobile/index.html has no ' + ANCHOR + ' to place the block after');
  const from = anchor + ANCHOR.length;
  return html.slice(0, from) + '\n' + desired + html.slice(from);
}

// The source of `function name(`, up to the closing brace at its own indent.
function fn(source, name) {
  const start = source.indexOf('function ' + name + '(');
  if (start === -1) return '';
  const indent = /[ \t]*$/.exec(source.slice(0, start))[0];
  const stop = source.indexOf('\n' + indent + '}', start);
  return source.slice(start, stop === -1 ? undefined : stop);
}

function wiring() {
  const problems = [];
  const need = (what, ok) => { if (!ok) problems.push(what); };
  const manifest = JSON.parse(at('extension', 'manifest.json')).content_scripts[0].js;
  const content = at('extension', 'content', 'content.js');
  const picker = at('extension', 'content', 'memory-picker.js');
  const worker = at('extension', 'background', 'background.js');
  const popup = at('extension', 'popup', 'popup.js');
  const html = at('extension', 'popup', 'popup.html');
  const phone = read(MOBILE);
  const useWindow = at('app', 'src', 'features', 'prompts', 'PromptPreviewModal.tsx');

  const order = (list, first, then) => list.indexOf(first) !== -1 && list.indexOf(first) < list.indexOf(then);
  need('manifest.json loads the module ahead of content.js', order(manifest, 'shared/token-use.js', 'content/content.js'));
  need('popup.html loads the module ahead of popup.js', order(html, 'shared/token-use.js', '"popup.js"'));
  need('background.js loads the module', worker.includes("importScripts('../shared/token-use.js')"));

  ['handleMatch', 'selectTriggerItem', 'doInsert'].forEach((name) =>
    need('content.js ' + name + ' asks before it inserts', fn(content, name).includes('_ifUsesAllowed(')));
  need('content.js asks before a right-click insert', /_ifUsesAllowed\(el, \['snippet'\], function\(\) \{ _startContextInsert\(/.test(content));
  need('memory-picker.js asks before the Context insert', picker.includes('deps.ifUsesAllowed(composer, kinds'));
  need('memory-picker.js counts the Context insert', fn(picker, 'insertPack').includes('holdUses(kinds)') && picker.includes('deps.recordUses('));
  need('background.js counts snippet uses', /'log_event'[\s\S]{0,200}sbRecordUses\(\['snippet'\]\)/.test(worker));
  need('background.js counts prompt uses, with their Brain', worker.includes("sbRecordUses(msg.brain ? ['prompt', 'brain'] : ['prompt'])"));

  ['copyFilled', 'copyBody', 'copyFinishedBody', 'useFromRow', 'copyPrompt', 'copyBrainText'].forEach((name) =>
    need('popup.js ' + name + ' asks before it copies', fn(popup, name).includes('ifUsesAllowed(')));

  ['activateSnippet', 'shareSnippet', 'copyChecked', 'promptCopyText', 'promptShareText', 'copyBrain', 'shareBrain', 'copyMemItem', 'shareMemItem'].forEach((name) =>
    need('mobile/index.html ' + name + ' asks before it hands text out', fn(phone, name).includes('ifUsesAllowed(')));
  // A tap on a prompt and its filled-in form hand the text out through those two alone.
  [['promptCopy', 'promptCopyText('], ['sharePrompt', 'promptShareText('], ['promptPageOut', 'promptCopyText('], ['promptPageOut', 'promptShareText(']].forEach(([name, through]) =>
    need('mobile/index.html ' + name + ' goes through ' + through + ')', fn(phone, name).includes(through)));
  ['copy-btn', 'share-btn'].forEach((id) =>
    need('mobile/index.html #' + id + ' asks before it hands text out',
      (phone.split("getElementById('" + id + "').addEventListener")[1] || '').split('\n});')[0].includes('ifUsesAllowed(')));
  need('mobile/index.html counts snippet uses', fn(phone, 'logSnipUse').includes("recordUses(['snippet'])"));
  need('mobile/index.html counts prompt uses', fn(phone, 'promptMarkUsed').includes('recordUses('));

  need('the Use window asks before it copies', useWindow.includes('ifUsesAllowed('));
  need('the Use window counts the copy', useWindow.includes('recordUses('));
  return problems;
}

const html = read(MOBILE);
const next = withBlock(html);
if (process.argv.includes('--check')) {
  const problems = wiring();
  if (next !== html) problems.push('mobile/index.html is out of date: run node scripts/sync-token-use.js');
  if (problems.length) {
    console.error('FAIL counting uses:\n  ' + problems.join('\n  '));
    process.exit(1);
  }
  console.log('OK Every surface asks before a use and counts it');
} else {
  if (next !== html) fs.writeFileSync(MOBILE, next);
  console.log('mobile/index.html ' + (next === html ? 'already up to date' : 'updated'));
}
