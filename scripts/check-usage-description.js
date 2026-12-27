// Usage-description gate.
//
// A snippet or a prompt can carry one short note on when to use it
// (`usage_description`). The dashboard decides the rule in
// app/src/lib/usageDescription.ts; the extension and the phone page each read
// the column on their own and cannot import that file. This pins that every
// surface still asks for the column, shows it, searches it, and holds the same
// limit, so one cannot quietly stop carrying it.
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

function fail(msg) {
  console.error('X ' + msg);
  process.exit(1);
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}
function need(rel, pattern, why) {
  const src = read(rel);
  const ok = pattern instanceof RegExp ? pattern.test(src) : src.includes(pattern);
  if (!ok) fail(rel + ': ' + why);
}

// The limit: the dashboard's constant, the database check, the phone page.
const ts = read('app/src/lib/usageDescription.ts');
const limit = /USAGE_DESCRIPTION_MAX\s*=\s*(\d+)/.exec(ts);
if (!limit) fail('app/src/lib/usageDescription.ts no longer declares USAGE_DESCRIPTION_MAX');
const max = limit[1];
need('services/supabase/migrations/20261212120000_usage_description.sql',
  new RegExp('between 1 and ' + max + '\\)'), 'the database check is not ' + max + ' characters');
need('app/public/mobile/index.html', new RegExp('USAGE_MAX\\s*=\\s*' + max + '\\b'), 'the phone page holds a different limit than ' + max);
need('app/public/mobile/index.html', new RegExp('maxlength="' + max + '"'), 'the phone note box is not capped at ' + max);

// Every surface asks for the column.
need('extension/background/background.js', /check_unfinished,usage_description/, 'the service worker no longer selects usage_description');
need('extension/background/background.js', /usage_description:\s*s\.usage_description/, 'the expansion cache no longer keeps usage_description');
need('extension/shared/prompt-cache.js', /select=id,name,content,shortcut,review_status,usage_description/, 'the prompt cache no longer selects usage_description');
need('extension/shared/prompt-cache.js', /usage_description:\s*p\.usage_description/, 'the prompt cache rows no longer carry usage_description');
need('extension/popup/popup.js', /organization_id,usage_description/, 'the popup no longer selects the prompts note');
need('extension/popup/popup.js', /usage_description:\s*s\.usage_description/, 'the popup no longer maps the snippets note');
need('app/public/mobile/index.html', /review_status,usage_description';/, 'the phone no longer selects the prompts note');

// Every surface shows it and searches it.
need('extension/popup/popup.js', /\+noteHtml\(rowNote\)/, 'the popup snippet row no longer shows the note');
need('extension/popup/popup.js', /class="d-usage"/, 'the popup snippet detail no longer shows the note');
need('extension/popup/popup.js', /noteHtml\(p\.usage_description\)/, 'the popup prompt row no longer shows the note');
need('extension/popup/popup.js', /class="r-info"[^>]*title="'\+esc\(full\)/, 'the popup rows no longer carry the whole note in the "i" tooltip');
need('extension/popup/popup.js', /text\.push\(r\.usage_description\)/, 'the popup search no longer reads the snippet note');
need('extension/popup/popup.js', /p\.usage_description \? \[p\.usage_description/, 'the popup search no longer reads the prompt note');
need('extension/content/content.js', /text\.push\(item\.usage_description\)/, 'the menu on a page no longer searches the note');
need('extension/content/content.js', /xesc\(item\.usage_description\)/, 'the menu on a page no longer shows the note');
need('app/public/mobile/index.html', /paintUsageNote\('det-usage'/, 'the phone snippet page no longer shows the note');
need('app/public/mobile/index.html', /prompt-desc/, 'the phone prompt card no longer shows the note');
need('app/public/mobile/index.html', /\['Usage description'/, 'the phone info sheet no longer lists the note');
need('app/public/mobile/index.html', /text\.push\(v\.usage_description\)/, 'the phone search no longer reads the snippet note');
need('app/public/mobile/index.html', /text:p\.usage_description\?\[p\.usage_description/, 'the phone search no longer reads the prompt note');
need('app/src/lib/commandPalette.ts', /variant\.usage_description/, 'the dashboard search no longer reads the snippet note');
need('app/src/lib/commandPalette.ts', /prompt\.usage_description/, 'the dashboard search no longer reads the prompt note');

// The phone's edit window writes it through the same saves as the dashboard.
need('app/public/mobile/index.html', /payload\.p_usage_description=/, 'the phone prompt save no longer sends the note');
need('app/public/mobile/index.html', /function editSaveNote\(/, 'the phone snippet save no longer writes the note');

console.log('OK usage description: every surface asks for it, shows it and searches it (limit ' + max + ')');
