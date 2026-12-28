#!/usr/bin/env node
// THE FIBONAX SKILL FOR CLAUDE: builds the ZIP a person adds to Claude, and
// holds its wording to the tools it describes.
//
//   services/ai-skill/fibonax/SKILL.md          the skill, written here only
//   app/public/downloads/fibonax-skill.zip      what Settings > Integrations >
//                                               AI apps and the manual hand out
//
// Run without arguments to write the ZIP, or with --check (the CI gate) to
// assert that the ZIP is current and that the skill still names the tools,
// limits and address of services/supabase/functions/mcp/server.js.
//
// The ZIP is written by hand, uncompressed and with a fixed date, so the same
// text always gives the same bytes and needs no package.

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pathToFileURL } = require('url');
const { VERTICAL } = require('./vertical-words');

const ROOT = path.join(__dirname, '..');
const NAME = 'fibonax';
const ENTRY = NAME + '/SKILL.md';
const SOURCE = path.join(ROOT, 'services', 'ai-skill', NAME, 'SKILL.md');
const PUBLIC_PATH = '/downloads/fibonax-skill.zip';
const TARGET = path.join(ROOT, 'app', 'public', ...PUBLIC_PATH.split('/').filter(Boolean));
const DOWNLOAD_URL = 'https://app.fibonax.com' + PUBLIC_PATH;

const ZIP_DATE = 0x0021; // 1 January 1980, the first day a ZIP can hold.
const ZIP_UTF8 = 0x0800; // The entry's name is UTF-8.

/** A ZIP holding one uncompressed file. */
function zipOne(name, data) {
  const nameBytes = Buffer.from(name, 'utf8');
  // The fields the local header and the central directory share.
  const shared = Buffer.alloc(26);
  shared.writeUInt16LE(20, 0); // version needed to open it
  shared.writeUInt16LE(ZIP_UTF8, 2);
  shared.writeUInt16LE(0, 4); // stored, not compressed
  shared.writeUInt16LE(0, 6); // time
  shared.writeUInt16LE(ZIP_DATE, 8);
  shared.writeUInt32LE(zlib.crc32(data), 10);
  shared.writeUInt32LE(data.length, 14);
  shared.writeUInt32LE(data.length, 18);
  shared.writeUInt16LE(nameBytes.length, 22);
  shared.writeUInt16LE(0, 24); // no extra field

  const local = Buffer.concat([Buffer.from('PK\x03\x04', 'latin1'), shared, nameBytes, data]);
  const central = Buffer.concat([
    Buffer.from('PK\x01\x02', 'latin1'),
    Buffer.from([20, 0]), // version that made it
    shared,
    Buffer.alloc(14), // no comment, first disk, no attributes, header at 0
    nameBytes,
  ]);
  const end = Buffer.alloc(22);
  end.write('PK\x05\x06', 0, 'latin1');
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(local.length, 16);
  return Buffer.concat([local, central, end]);
}

// A Windows checkout may hold CRLF; the ZIP never does.
const skill = fs.readFileSync(SOURCE, 'utf8').replace(/\r\n/g, '\n');
const zip = zipOne(ENTRY, Buffer.from(skill, 'utf8'));

async function check() {
  const problems = [];
  const need = (ok, message) => { if (!ok) problems.push(message); };

  need(fs.existsSync(TARGET) && fs.readFileSync(TARGET).equals(zip),
    'the ZIP is not the current skill: run node scripts/build-ai-skill.js');

  // Claude's own rules for the top of the file.
  const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(skill);
  need(front, 'SKILL.md must open with a name and a one-line description');
  if (front) {
    const [, name, description] = front;
    need(name === NAME && /^[a-z0-9-]{1,64}$/.test(name), 'the name must be "' + NAME + '", the same as its folder');
    need(description.length <= 1024, 'the description is ' + description.length + ' characters; Claude takes 1024');
    need(!/[<>]/.test(description), 'the description cannot hold < or >');
    need(!/: | #/.test(description), 'the description cannot hold ": " or " #": they break its one-line form');
  }

  const server = await import(pathToFileURL(path.join(ROOT, 'services', 'supabase', 'functions', 'mcp', 'server.js')).href);
  const tools = server.toolDefinitions(true).map((t) => t.name).sort();
  const named = [...new Set([...skill.matchAll(/`Fibonax:([a-z_]+)`/g)].map((m) => m[1]))].sort();
  need(JSON.stringify(named) === JSON.stringify(tools),
    'the skill names the tools ' + named.join(', ') + ' but the server offers ' + tools.join(', '));
  const { LIMITS } = server;
  for (const [what, text] of [
    ['name', '`name` up to ' + LIMITS.name + ' characters'],
    ['summary', '`summary` one line up to ' + LIMITS.summary],
    ['text', '`text` up to ' + LIMITS.text.toLocaleString('en-US')],
  ]) need(skill.includes(text), 'the limit of ' + what + ' changed on the server: the skill should say "' + text + '"');

  const manual = fs.readFileSync(path.join(ROOT, 'user-docs', 'integrations', 'ai-apps.mdx'), 'utf8');
  const address = 'https://mcp.fibonax.com/mcp';
  need(skill.includes(address) && manual.includes(address), 'the skill and the manual must give the same address, ' + address);
  need(manual.includes(DOWNLOAD_URL), 'the manual must link ' + DOWNLOAD_URL);
  const link = fs.readFileSync(path.join(ROOT, 'app', 'src', 'lib', 'aiAppLink.ts'), 'utf8');
  need(link.includes("'" + PUBLIC_PATH + "'"), 'the dashboard must link ' + PUBLIC_PATH);

  skill.split('\n').forEach((line, i) => {
    const word = line.match(VERTICAL);
    if (word) problems.push('SKILL.md:' + (i + 1) + ' says "' + word[0] + '": it must fit every industry');
    if (/[–—]/.test(line)) problems.push('SKILL.md:' + (i + 1) + ' has a long dash');
  });

  if (problems.length) {
    for (const problem of problems) console.error('X ' + problem);
    process.exit(1);
  }
  console.log('OK the Fibonax skill: ZIP current, ' + tools.length + ' tools, limits and address match the server');
}

if (process.argv.includes('--check')) {
  check().catch((error) => {
    console.error(error);
    process.exit(1);
  });
} else {
  fs.mkdirSync(path.dirname(TARGET), { recursive: true });
  fs.writeFileSync(TARGET, zip);
  console.log('Wrote ' + path.relative(ROOT, TARGET).split(path.sep).join('/') + ' (' + zip.length + ' bytes)');
}
