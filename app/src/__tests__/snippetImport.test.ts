import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import {
  bareShortcut,
  bodyItems,
  buildImportToken,
  importShortcutOf,
  itemDetail,
  itemTitle,
} from '@/lib/bodyItems';
import { chipLabel } from '@/lib/formattedBody';
import type { SbFillFormViewModel, SbImportProblem, SbInlinedSnippet } from '@/lib/fillFormEngine';

// Snippet inside a snippet: {import: ::shortcut} stands for another snippet's
// whole text. It is put in by ONE function, inlineSnippets in
// extension/shared/fill-form.js, before the engine reads the body, so the
// fields of the snippet that comes in join the form, and a ready snippet that
// takes in one with a field becomes one to fill on every surface. These tests
// run the real shipping code: the shared module, the engine, the overlay's
// entry helper sliced out of content.js and the phone's out of its page.

type Requirer = (id: string) => unknown;
const root = resolve(process.cwd(), '..');

function loadShared<T>(path: string, req?: Requirer): T {
  const src = readFileSync(path, 'utf8');
  const mod = { exports: {} as unknown };
  const run = new Function('module', 'exports', 'require', src) as (
    m: typeof mod,
    e: unknown,
    r: Requirer,
  ) => void;
  run(mod, mod.exports, req ?? (() => ({})));
  return mod.exports as T;
}

interface Engine {
  extractFields(body: string): string[];
  resolveBody(body: string, vals: Record<string, string>, opts?: Record<string, unknown>): string;
}
type Row = Record<string, unknown>;
interface Shared {
  IMPORT_DEPTH: number;
  bareShortcut(s: string): string;
  importsIn(text: string): Array<{ start: number; end: number; raw: string; shortcut: string }>;
  importProblemText(p: SbImportProblem): string;
  inlineSnippet(body: string, html: string | null, rows: Row[], opts?: { lang?: string; self?: string[] }): SbInlinedSnippet & { fieldCfg: Record<string, unknown> };
  fillForm(text: string, values: Record<string, string>, opts: Record<string, unknown>): SbFillFormViewModel;
}

const engine = loadShared<Engine>(resolve(root, 'extension/formula-engine.js'));
const shared = loadShared<Shared>(resolve(root, 'extension/shared/fill-form.js'), () => engine);

const library: Row[] = [
  { shortcut: '::sig', body: 'Kind regards,\n{formtext: name=Sender}', lang: 'EN', fieldCfg: { Sender: { label: 'Your name' } } },
  { shortcut: '::addr', body: '1 Main Street', lang: 'EN' },
  { shortcut: '::hello', body: 'Hello,\n{import: ::addr}', lang: 'EN' },
  { shortcut: '::a', body: 'A then {import: ::b}', lang: 'EN' },
  { shortcut: '::b', body: 'B then {import: ::a}', lang: 'EN' },
];

function inline(body: string, opts: { lang?: string; self?: string[] } = {}, rows: Row[] = library) {
  return shared.inlineSnippet(body, null, rows, opts);
}

describe('snippet inside a snippet: putting it in', () => {
  it('puts the other snippet in where the token stands, nested ones too', () => {
    const r = inline('Thanks.\n{import: ::hello}\nBye');
    expect(r.body).toBe('Thanks.\nHello,\n1 Main Street\nBye');
    expect(r.changed).toBe(true);
    expect(r.problems).toEqual([]);
  });

  it('matches a shortcut whatever its prefix or case, Text Blaze style included', () => {
    expect(inline('{import: /ADDR}').body).toBe('1 Main Street');
    expect(inline('{import:addr}').body).toBe('1 Main Street');
    expect(inline('{ Import : ::addr }').body).toBe('1 Main Street');
  });

  it('leaves a missing snippet out and says so in plain words', () => {
    const r = inline('Hi\n{import: ::nope}\nBye');
    expect(r.problems).toEqual([{ shortcut: '::nope', why: 'missing' }]);
    expect(shared.importProblemText(r.problems[0]!)).toBe(
      'No snippet has the shortcut ::nope, so nothing goes in its place.',
    );
    // The engine prints nothing for it, and its empty line goes with it.
    expect(shared.fillForm(r.body, {}, {}).preview).toBe('Hi\nBye');
  });

  it('stops a snippet that would take itself in, directly or round a circle', () => {
    const self = inline('x {import: ::me}', { self: ['::me'] });
    expect(self.problems).toEqual([{ shortcut: '::me', why: 'loop' }]);
    const circle = inline('{import: ::a}');
    expect(circle.body).toBe('A then B then {import: ::a}');
    expect(circle.problems).toEqual([{ shortcut: '::a', why: 'loop' }]);
    expect(shared.fillForm(circle.body, {}, {}).preview).toBe('A then B then');
  });

  it('stops at the depth limit and says why', () => {
    const chain: Row[] = [];
    for (let i = 0; i < 8; i++) chain.push({ shortcut: `::c${i}`, body: `${i}{import: ::c${i + 1}}` });
    chain.push({ shortcut: '::c8', body: 'end' });
    const r = inline('{import: ::c0}', {}, chain);
    expect(shared.IMPORT_DEPTH).toBe(5);
    expect(r.body).toBe('01234{import: ::c5}');
    expect(r.problems).toEqual([{ shortcut: '::c5', why: 'deep' }]);
    expect(shared.importProblemText(r.problems[0]!)).toContain('only 5 inside each other');
  });

  it('reports each problem once, however often it is written', () => {
    expect(inline('{import: ::x}{import: ::X}{import: /x}').problems).toHaveLength(1);
  });

  it('leaves a body without an import exactly as it was', () => {
    const r = inline('Plain {formtext: name=A}');
    expect(r).toMatchObject({ body: 'Plain {formtext: name=A}', changed: false, problems: [] });
  });
});

describe('snippet inside a snippet: ready versus to fill', () => {
  it('a ready snippet that takes in one with a field becomes one to fill', () => {
    const ready = 'Thanks for your message.';
    expect(shared.fillForm(ready, {}, {}).fields).toHaveLength(0);
    const r = inline(`${ready}\n{import: ::sig}`);
    const vm = shared.fillForm(r.body, { Sender: 'Ada' }, { fieldCfg: r.fieldCfg });
    expect(vm.fields.map((f) => f.key)).toEqual(['Sender']);
    expect(vm.fields[0]?.label).toBe('Your name');
    expect(vm.preview).toBe('Thanks for your message.\nKind regards,\nAda');
  });

  it('a ready snippet that takes in a ready one stays ready', () => {
    const r = inline('See you at {import: ::addr}.');
    expect(shared.fillForm(r.body, {}, {}).fields).toHaveLength(0);
    expect(engine.resolveBody(r.body, {})).toBe('See you at 1 Main Street.');
  });

  it('one field name in both snippets is one box, filled once', () => {
    const rows: Row[] = [{ shortcut: '::close', body: 'Bye {formtext: name=Who}' }];
    const r = inline('Hi {formtext: name=Who}. {import: ::close}', {}, rows);
    const vm = shared.fillForm(r.body, { Who: 'Ada' }, {});
    expect(vm.fields.map((f) => f.key)).toEqual(['Who']);
    expect(vm.preview).toBe('Hi Ada. Bye Ada');
  });
});

describe('snippet inside a snippet: languages, layouts and every row shape', () => {
  it('takes the language of the snippet being used when the other one has it', () => {
    const rows: Row[] = [{ shortcut: '::bye', body: 'Bye', bodies: { EN: 'Bye', ES: 'Adiós' }, lang: 'EN' }];
    expect(inline('{import: ::bye}', { lang: 'ES' }, rows).body).toBe('Adiós');
    expect(inline('{import: ::bye}', { lang: 'IT' }, rows).body).toBe('Bye');
  });

  it('prefers the row in the same language when two share a shortcut', () => {
    const rows: Row[] = [
      { shortcut: '::bye', body: 'Bye', lang: 'EN' },
      { shortcut: '::bye', body: 'Ciao', lang: 'IT' },
    ];
    expect(inline('{import: ::bye}', { lang: 'IT' }, rows).body).toBe('Ciao');
    expect(inline('{import: ::bye}', { lang: 'FR' }, rows).body).toBe('Bye');
  });

  it("reads the dashboard's rows (triggers, content) and the phone's (body_html)", () => {
    const dash: Row[] = [{ triggers: ['sig', 'signature'], content: 'Dashboard text', language: 'EN' }];
    expect(inline('{import: ::signature}', {}, dash).body).toBe('Dashboard text');
    const phone: Row[] = [{ shortcut: 'sig', body: 'Phone text', body_html: '<b>Phone</b> text' }];
    const r = shared.inlineSnippet('{import: ::sig}', '<p>{import: ::sig}</p>', phone);
    expect(r.html).toBe('<p><b>Phone</b> text</p>');
  });

  it('makes plain text safe inside a layout, line breaks as breaks', () => {
    const r = shared.inlineSnippet('x', '<p>{import: ::t}</p>', [{ shortcut: 't', body: 'A & B\n<c>' }]);
    expect(r.html).toBe('<p>A &amp; B<br>&lt;c&gt;</p>');
  });

  it("keeps the snippet's own field settings over the ones it takes in", () => {
    const rows: Row[] = [{ shortcut: 's', body: '{formtext: name=X}', field_cfg: { X: { label: 'Inner' }, Y: { label: 'Y' } } }];
    const r = inline('{import: s}', {}, rows);
    expect(r.fieldCfg).toEqual({ X: { label: 'Inner' }, Y: { label: 'Y' } });
  });
});

describe('snippet inside a snippet: the engine on its own', () => {
  it('is never a field, prints nothing and takes its own line along', () => {
    expect(engine.extractFields('{import: ::sig} {A}')).toEqual(['A']);
    expect(engine.resolveBody('Hi\n{import: ::sig}\nBye', {})).toBe('Hi\nBye');
    expect(engine.resolveBody('Hi {import: ::sig} there', {})).toBe('Hi there');
  });
});

// The overlay's three entry points (a typed trigger, the picker, the context
// menu) each call _withImports before they decide between inserting and
// opening the form. Run the real function against a library.
function sliceFunction(src: string, signature: string): string {
  const start = src.indexOf(signature);
  if (start === -1) throw new Error(`"${signature}" not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error('unbalanced braces while slicing');
}

describe('snippet inside a snippet: on the page', () => {
  const content = readFileSync(resolve(root, 'extension/content/content.js'), 'utf8');
  const withImports = runInNewContext(`${sliceFunction(content, 'function _withImports(snip) {')};_withImports`, {
    _SBFF: shared,
    snippets: library,
  }) as (snip: Row) => Row;

  it('hands the form the text with the other snippet in, and its field settings', () => {
    const snip = { id: '1', shortcut: '::thanks', body: 'Thanks!\n{import: ::sig}', lang: 'EN', fieldCfg: {} };
    const out = withImports(snip);
    expect(out.body).toBe('Thanks!\nKind regards,\n{formtext: name=Sender}');
    expect(out.fieldCfg).toEqual({ Sender: { label: 'Your name' } });
    expect(out.id).toBe('1');
    // The snippet in the library is never changed.
    expect(snip.body).toBe('Thanks!\n{import: ::sig}');
    expect(engine.extractFields(String(out.body))).toEqual(['Sender']);
  });

  it('every entry point goes through it before it decides', () => {
    expect(content).toMatch(/function handleMatch\(el, snip, scLen\) \{[\s\S]{0,260}_startMatch\(el, snip, scLen\);/);
    expect(content).toMatch(/function _startMatch\(el, snip, scLen\) \{[\s\S]{0,120}snip = _withImports\(snip\);/);
    expect(content).toContain("if (mode === 'snippet') item = _withImports(item);");
    expect(content).toContain('var snip = _withImports(msg.snippet);');
  });

  it('a snippet without an import is handed back as it is', () => {
    const snip = { shortcut: '::x', body: 'Plain' };
    expect(withImports(snip)).toBe(snip);
  });
});

describe('snippet inside a snippet: on the phone', () => {
  const page = readFileSync(resolve(process.cwd(), 'public/mobile/index.html'), 'utf8');
  const mobImports = runInNewContext(`${sliceFunction(page, 'function mobImports(snip){')};mobImports`, {
    window: { SBFillForm: shared },
    allSnips: library,
  }) as (snip: Row) => { body: string; html: string | null; fieldCfg: Record<string, unknown> };

  it('builds its form, copy and share from the text with the other snippet in', () => {
    const r = mobImports({ shortcut: '::thanks', body: 'Thanks!\n{import: ::sig}', lang: 'EN', field_cfg: {} });
    expect(r.body).toBe('Thanks!\nKind regards,\n{formtext: name=Sender}');
    expect(r.fieldCfg).toEqual({ Sender: { label: 'Your name' } });
    // Ready or to fill, Fill in or Copy: every phone decision reads it.
    expect(page).not.toMatch(/extractFields\((?:s|item|active)\.body\|\|''\)/);
    expect(page).not.toContain("resolveBody(s.body||'',{},{lang:s.lang})");
  });
});

describe('snippet inside a snippet: in the editor', () => {
  it('is listed, with the shortcut it names, and taken out whole', () => {
    const body = 'Hi\n{import: ::sig}\nBye';
    const items = bodyItems(body).filter((i) => i.kind === 'import');
    expect(items).toHaveLength(1);
    const item = items[0]!;
    expect(itemTitle(item)).toBe('::sig');
    expect(itemDetail(item)).toBe("Another snippet's text goes in here");
    expect(body.slice(item.start, item.end)).toBe('{import: ::sig}');
    expect(body.slice(0, item.start) + body.slice(item.end)).toBe('Hi\n\nBye');
  });

  it('writes the token it reads back, and the chip says what it is', () => {
    const raw = buildImportToken(' ::sig ');
    expect(raw).toBe('{import: ::sig}');
    expect(importShortcutOf(raw)).toBe('::sig');
    expect(shared.importsIn(`a ${raw}`)).toEqual([{ start: 2, end: 2 + raw.length, raw, shortcut: '::sig' }]);
    expect(chipLabel(raw)).toBe('Snippet ::sig');
  });

  it("compares shortcuts exactly as the shared module does", () => {
    for (const s of ['::Sig', '/sig', 'sig', ' ;;sig ; x', '::Adiós', '', '::']) {
      expect(bareShortcut(s)).toBe(shared.bareShortcut(s));
    }
  });
});
