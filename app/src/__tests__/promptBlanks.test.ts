/**
 * The blanks of a prompt: the dashboard's readers against the shared module's,
 * and every blank the editor writes against the form that asks for it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  blankConfig,
  blankNameFor,
  blankSegments,
  blankTitles,
  buildBlank,
  cleanBlankTitle,
  keepBlanks,
  labelBlanks,
  labelPrompt,
  listBlanks,
  newBlank,
  promptBlanks,
  removeBlank,
  replaceBlank,
  type BlankConfig,
} from '@/lib/promptBlanks';

interface Pack {
  promptBlanks(text: string): unknown;
  labelBlanks(text: string, choices?: boolean): string;
  labelPrompt(text: string): string;
  promptPieces(text: string, whole?: string): { text?: string; raw?: string; title?: string }[];
  keepBlanks(before: string[], after: string[]): string[];
}

interface FormField {
  key: string;
  type: string;
  label: string;
  value: string;
  options: string[];
  multiple: boolean;
  other: string;
  long: boolean;
}

interface FillForm {
  promptForm(
    text: string,
    values: Record<string, string>,
    opts?: Record<string, unknown>,
  ): { fields: FormField[]; preview: string } | null;
}

function load<T>(name: string, given: Record<string, unknown> = {}): T {
  const src = readFileSync(resolve(__dirname, '../../../extension', name), 'utf8');
  const mod: { exports: unknown } = { exports: {} };
  const keys = Object.keys(given);
  new Function('module', 'exports', 'require', ...keys, src)(
    mod,
    mod.exports,
    (id: string) => load(id.includes('formula-engine') ? 'formula-engine.js' : `shared/${id.replace(/^.*\//, '')}`),
    ...keys.map((k) => given[k]),
  );
  return mod.exports as T;
}

const pack = load<Pack>('shared/memory-pack.js');
const fillForm = load<FillForm>('shared/fill-form.js');

const TEXTS = [
  '',
  'No blanks here, only {"json": {"a": 1}}, {{x}} and {WORD}.',
  'Write to {formtext: name=PERSON} about {formtext: name=TOPIC}, in a {formmenu: friendly,formal; name=TONE} tone. {TOPIC}!',
  '{formmenu: a, b; c} and {formmenu: name=X; default=b; a,b; other=Something else}',
  '{formtext: name=CITTA; label=Città} {CITTA} {formdate: name=DAY; label=Which day?}',
  '{formmenu: one,two; name=PICK; label=Pick, please} {PICK}',
  '{"a": {formtext: name=IN_JSON; default=1}}',
  '{formtext: } {formtext: label=Nameless} {FormText: name=Mixed} { Mixed }',
  '{brain: id=0f3e9c3a-1234-4bcd-9ef0-123456789abc; name=Marketing}\n\n{formtext: name=TOPIC}',
];

describe('the dashboard reads a prompt as the shared module does', () => {
  it.each(TEXTS)('%s', (text) => {
    expect(promptBlanks(text)).toEqual(pack.promptBlanks(text));
    expect(labelBlanks(text)).toBe(pack.labelBlanks(text));
    expect(labelBlanks(text, true)).toBe(pack.labelBlanks(text, true));
    expect(labelPrompt(text)).toBe(pack.labelPrompt(text));
  });

  it('never shows code for a blank, and leaves every other brace alone', () => {
    expect(labelPrompt(TEXTS[2] ?? '')).toBe('Write to [Person] about [Topic], in a [Tone] tone. [Topic]!');
    expect(labelPrompt(TEXTS[1] ?? '')).toBe(TEXTS[1]);
    expect(labelBlanks(TEXTS[2] ?? '', true)).toContain('[Tone: friendly or formal]');
  });
});

const CONFIGS: BlankConfig[] = [
  newBlank('text', 'Topic'),
  { ...newBlank('text', 'Città'), start: 'Roma' },
  { ...newBlank('text', "Who's reading?"), long: true },
  { ...newBlank('text', 'Customer name') },
  { ...newBlank('text', '名前') },
  { ...newBlank('number', 'Budget'), format: 'currency', currency: 'USD', start: '1200' },
  { ...newBlank('number', 'Discount'), format: 'percent' },
  newBlank('date', 'Meeting day'),
  { ...newBlank('date', 'Perché?'), dateFormat: 'long' },
  { ...newBlank('choice', 'Tone'), choices: ['friendly', 'formal'] },
  { ...newBlank('choice', 'Lingua (scegli)'), choices: ['Italiano', 'English'], multiple: true, picked: ['English'], other: 'Other' },
];

describe('a blank the editor writes', () => {
  it.each(CONFIGS.map((cfg) => [cfg.title, cfg] as const))('%s: read back as it was written', (_title, cfg) => {
    const name = blankNameFor(cfg.title, new Set());
    const token = buildBlank(cfg, name);
    expect(token).toMatch(/^\{[^{}]*\}$/);
    const back = blankConfig(token);
    expect(back).not.toBeNull();
    expect(buildBlank(back as BlankConfig, name)).toBe(token);
    expect(back?.title).toBe(cfg.title);
    expect(back?.kind).toBe(cfg.kind);
    expect(back?.choices).toEqual(cfg.choices);
  });

  it.each(CONFIGS.map((cfg) => [cfg.title, cfg] as const))('%s: asked for under its own words', (_title, cfg) => {
    const token = buildBlank(cfg, blankNameFor(cfg.title, new Set()));
    const vm = fillForm.promptForm(`Before ${token} after`, {});
    expect(vm?.fields).toHaveLength(1);
    const field = vm?.fields[0];
    expect(field?.label).toBe(cfg.title);
    expect(field?.type).toBe({ text: 'text', number: 'number', date: 'date', choice: 'dd' }[cfg.kind]);
    if (cfg.kind === 'choice') expect(field?.options).toEqual(cfg.choices);
    if (cfg.kind === 'text') expect(field?.value).toBe(cfg.start);
  });

  it('keeps what is typed as typed, whatever the blank is called', () => {
    const token = buildBlank(newBlank('text', 'Nome del progetto'), 'NOME_DEL_PROGETTO');
    const vm = fillForm.promptForm(`Parla di ${token}.`, { NOME_DEL_PROGETTO: 'app per {cani} (beta)' }, { lang: 'IT' });
    expect(vm?.preview).toBe('Parla di app per {cani} (beta).');
  });

  it('may be called what the engine calls something else', () => {
    const names = ['GREETING', 'CURSOR', 'TIME', 'SEASONAL', 'IF', 'ELSE', 'ENDIF'];
    const text = names.map((n) => `{${n}} {formtext: name=${n}} {${n}}`).join('\n');
    const values = Object.fromEntries(names.map((n) => [n, `my ${n.toLowerCase()}`]));
    const vm = fillForm.promptForm(text, values);
    expect(vm?.preview).toBe(names.map((n) => Array(3).fill(`my ${n.toLowerCase()}`).join(' ')).join('\n'));
  });

  it('offers no Edit when the window would drop a setting', () => {
    for (const raw of [
      '{formtext: name=A; link=after:Order}',
      '{formdate: name=B; type=time; format=HH:mm}',
      '{formdate: name=C; after=B}',
      '{formmenu: x,y; name=D; print=no}',
      '{formmenu: x,y; name=E; cols=10}',
      '{formtext: name=F; colour=red}',
    ]) {
      expect(blankConfig(raw), raw).toBeNull();
    }
  });

  it('takes a title apart from what a token cannot hold', () => {
    expect(cleanBlankTitle('  Who; {is}\nthis  ')).toBe('Who is this');
    expect(blankNameFor('Città', new Set())).toBe('CITTA');
    expect(blankNameFor('名前', new Set(['BLANK_1']))).toBe('BLANK_2');
  });
});

describe('the blanks of the parts being edited', () => {
  const TASK = 'Write about {formtext: name=TOPIC} in a {formmenu: friendly,formal; name=TONE} tone.';
  const RULES = 'Never leave {TOPIC}. Keep {"a": {TOPIC}} and {OTHER}.';
  const [topic, tone] = listBlanks([TASK, RULES]);

  it('lists each one once, with where it stands counted', () => {
    expect([topic?.title, topic?.detail, topic?.places]).toEqual(['Topic', 'Text', 3]);
    expect([tone?.title, tone?.detail, tone?.places]).toEqual(['Tone', 'friendly, formal', 1]);
  });

  it('cuts a part into words and blanks, one asked for in another part included', () => {
    const titles = blankTitles(listBlanks([TASK, RULES]));
    const segments = blankSegments(RULES, titles);
    expect(segments.filter((s) => s.kind === 'blank')).toHaveLength(2);
    expect(segments.map((s) => (s.kind === 'text' ? s.text : s.raw)).join('')).toBe(RULES);
    expect(blankSegments(RULES, new Map()).every((s) => s.kind === 'text')).toBe(true);
  });

  it('saves a renamed blank everywhere it stands', () => {
    if (!topic) throw new Error('no topic');
    const next = replaceBlank([TASK, RULES], topic, '{formtext: name=SUBJECT}', 'SUBJECT');
    expect(next[0]).toContain('{formtext: name=SUBJECT}');
    expect(next[1]).toBe('Never leave {SUBJECT}. Keep {"a": {SUBJECT}} and {OTHER}.');
  });

  it('takes a blank out whole and closes the gap', () => {
    if (!topic || !tone) throw new Error('missing');
    expect(removeBlank([TASK, RULES], topic)).toEqual([
      'Write about in a {formmenu: friendly,formal; name=TONE} tone.',
      'Never leave. Keep {"a": } and {OTHER}.',
    ]);
    expect(removeBlank([TASK], tone)).toEqual(['Write about {formtext: name=TOPIC} in a tone.']);
  });

  it('keeps asking for a blank whose first place was deleted', () => {
    expect(keepBlanks([TASK, RULES], ['Write.', RULES])[1]).toBe(
      'Never leave {formtext: name=TOPIC}. Keep {"a": {TOPIC}} and {OTHER}.',
    );
    expect(keepBlanks([TASK, RULES], [TASK, 'x'])).toEqual([TASK, 'x']);
  });

  // The phone's edit window cuts a prompt up and keeps its blanks through the
  // shared module, which must agree with the two functions above.
  it('is cut up and kept by the shared module the same way', () => {
    const whole = [TASK, RULES].join('\n');
    const titles = blankTitles(listBlanks([TASK, RULES]));
    for (const text of [TASK, RULES, ...TEXTS.filter((t) => !t.includes('{brain:'))]) {
      const mine = blankSegments(text, titles).map((s) => (s.kind === 'text' ? { text: s.text } : { raw: s.raw, title: s.title }));
      expect(pack.promptPieces(text, whole)).toEqual(mine);
    }
    expect(pack.promptPieces(TEXTS[8] ?? '').map((p) => p.title ?? p.text)).toEqual(['Brain: Marketing', '\n\n', 'Topic']);
    const edits = [['Write.', RULES], [TASK, 'x'], ['', ''], [RULES, RULES], ['{TOPIC} {TONE}', RULES]];
    for (const after of edits) expect(pack.keepBlanks([TASK, RULES], after)).toEqual(keepBlanks([TASK, RULES], after));
  });

  it('finds a menu nobody named by its own text', () => {
    const [menu] = listBlanks(['Use {formmenu: a,b}.']);
    expect(menu?.name).toBe('');
    if (!menu) throw new Error('no menu');
    expect(replaceBlank(['Use {formmenu: a,b}.'], menu, '{formmenu: a,b,c; name=PICK}', 'PICK')).toEqual([
      'Use {formmenu: a,b,c; name=PICK}.',
    ]);
  });
});
