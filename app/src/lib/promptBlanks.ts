/**
 * The blanks a prompt asks for each time it is used.
 *
 * A blank is the snippet editor's own field, written the same way in the
 * prompt's text:
 *
 *   {formtext: name=TOPIC}    {formmenu: friendly,formal; name=TONE}
 *   {formdate: name=DAY}      {TOPIC} repeats one already asked for
 *
 * Any of them may carry `label=`, the author's own words for it when the name
 * cannot hold them ("Città"). The form that asks for them is `promptForm` in
 * extension/shared/fill-form.js, the same on every surface. Only these tokens
 * count: a prompt is full of braces that mean something else (JSON, code,
 * `{{…}}`), so every other brace is text and is never touched.
 *
 * Nobody who writes a prompt sees a token. The editor shows a chip
 * (`blankSegments`), a card or a search result shows the blank by name
 * (`labelPrompt`).
 *
 * The first half of this file is MIRRORED from extension/shared/memory-pack.js,
 * which the dashboard cannot read while it draws;
 * app/src/__tests__/promptBlanks.test.ts holds the two together.
 */
import { parseFormDateToken, parseFormNumberToken, parseFormTextToken } from '@/lib/bodyItems';
import { buildFormDateToken, DATE_FORMAT_OPTIONS, DEFAULT_DATE_FORMAT } from '@/lib/formDateToken';
import { buildFormMenuToken, parseFormMenuToken, sanitizeMenuOption } from '@/lib/formMenuToken';
import {
  buildFormNumberToken,
  DEFAULT_CURRENCY,
  type CurrencyCode,
  type NumberFormat,
} from '@/lib/formNumberToken';
import { buildFormTextToken } from '@/lib/formTextToken';
import { fieldNameFromWords } from '@/lib/linkFieldName';
import { labelBrainTokens } from '@/lib/promptBrain';

// ── Reading a prompt (mirrored) ─────────────────────────────────────────────

const BLANK_TOKEN_RE = /\{\s*form(text|date|menu):([^{}]*)\}/gi;
const BLANK_REPEAT_RE = /\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}/g;
// What opens a menu's named setting; any other piece of it is choices.
const BLANK_MENU_SETTING_RE = /^\s*(?:name|label|default|multiple|cols|link|print|other)\s*=/i;

export interface PromptBlank {
  /** The key its answer is stored under, or '' for a menu nobody named. */
  name: string;
  /** What a person reads: "Meeting day". */
  title: string;
  /** A menu's choices; empty for every other kind. */
  choices: string[];
}

/** MEETING_DAY as a person reads it: "Meeting day". */
export function blankTitle(name: string): string {
  const words = name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** One token as a blank, or null when it asks for nothing. */
function readBlank(kind: string, settings: string): PromptBlank | null {
  const menu = kind.toLowerCase() === 'menu';
  let name = '';
  let label = '';
  const choices: string[] = [];
  for (const piece of settings.split(';')) {
    if (menu && !BLANK_MENU_SETTING_RE.test(piece)) {
      for (const part of piece.split(',')) {
        const choice = part.trim();
        if (choice && !choices.includes(choice)) choices.push(choice);
      }
      continue;
    }
    const set = /^\s*(name|label)\s*=\s*([\s\S]*?)\s*$/i.exec(piece);
    if (!set) continue;
    const value = set[2] ?? '';
    if (set[1]?.toLowerCase() === 'label') label = label || value;
    else name = name || (/^[A-Za-z_][A-Za-z0-9_]*/.exec(value)?.[0] ?? '');
  }
  if (!name && !(menu && choices.length > 0)) return null;
  return { name, title: label || (name ? blankTitle(name) : 'Choice'), choices };
}

/** The blanks a prompt asks for, once each, in order. */
export function promptBlanks(text: string): PromptBlank[] {
  const out: PromptBlank[] = [];
  for (const match of text.matchAll(BLANK_TOKEN_RE)) {
    const blank = readBlank(match[1] ?? '', match[2] ?? '');
    if (blank && !(blank.name && out.some((b) => b.name === blank.name))) out.push(blank);
  }
  return out;
}

/**
 * The prompt with each blank as words in square brackets: [Topic]. With
 * `choices`, a menu names what can be picked: [Tone: friendly or formal].
 */
export function labelBlanks(text: string, choices = false): string {
  const titles = new Map(promptBlanks(text).filter((b) => b.name).map((b) => [b.name, b.title]));
  return text
    .replace(BLANK_TOKEN_RE, (token: string, kind: string, settings: string) => {
      const blank = readBlank(kind, settings);
      if (!blank) return token;
      return `[${blank.title}${choices && blank.choices.length > 0 ? `: ${blank.choices.join(' or ')}` : ''}]`;
    })
    .replace(BLANK_REPEAT_RE, (token: string, name: string) => {
      const title = titles.get(name);
      return title === undefined ? token : `[${title}]`;
    });
}

// A blank or a Brain cut in half, at the end of an excerpt.
const CUT_TOKEN_RE = /\{\s*(?:fo?r?|form[a-z]*|br?a?i?|brain)(?::[^{}]*)?$/i;

/**
 * The prompt as a list, a card or the history reads: no code, blanks and Brains
 * by name. One cut short can end inside one, which then reads as the cut it is.
 */
export function labelPrompt(text: string): string {
  return labelBlanks(labelBrainTokens(text)).replace(CUT_TOKEN_RE, '…');
}

// ── Building one ────────────────────────────────────────────────────────────

export type BlankKind = 'text' | 'choice' | 'number' | 'date';

/** What the editor's window holds about one blank. */
export interface BlankConfig {
  kind: BlankKind;
  /** The words above its box, as the author typed them. */
  title: string;
  /** What the box opens with, for text and a number; '' for an empty box. */
  start: string;
  /** Text: a taller box that takes several lines. */
  long: boolean;
  /** Text: whether capitals are added as in a person's name. Undefined leaves it to the engine. */
  personName: boolean | undefined;
  choices: string[];
  /** Choice: what is picked when the form opens; empty for the first one. */
  picked: string[];
  /** Choice: several can be picked. */
  multiple: boolean;
  /** Choice: one more choice that opens a box to type in, or null for none. */
  other: string | null;
  format: NumberFormat;
  currency: CurrencyCode;
  dateFormat: string;
}

export const BLANK_TITLE_MAX = 60;

/** A window's starting point: an empty blank of that kind. */
export function newBlank(kind: BlankKind = 'text', title = ''): BlankConfig {
  return {
    kind,
    title,
    start: '',
    long: false,
    // What is typed goes into the prompt as typed, whatever the blank is called.
    personName: false,
    choices: [],
    picked: [],
    multiple: false,
    other: null,
    format: 'plain',
    currency: DEFAULT_CURRENCY,
    dateFormat: DEFAULT_DATE_FORMAT,
  };
}

/** A title as a token can carry it: one line, none of the characters that end a setting. */
export function cleanBlankTitle(raw: string): string {
  return raw
    .replace(/[;{}\r\n]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, BLANK_TITLE_MAX)
    .trim();
}

/** The name a title is stored under, or the next free BLANK_n when its letters make none. */
export function blankNameFor(title: string, taken: ReadonlySet<string>): string {
  let n = 1;
  while (taken.has(`BLANK_${n}`)) n += 1;
  return fieldNameFromWords(title.replace(/\|/g, ' '), '', `BLANK_${n}`);
}

/** The token for a blank stored as `name`. */
export function buildBlank(cfg: BlankConfig, name: string): string {
  const token = blankToken(cfg, name);
  const title = cleanBlankTitle(cfg.title);
  return title === '' || title === blankTitle(name) ? token : `${token.slice(0, -1)}; label=${title}}`;
}

function blankToken(cfg: BlankConfig, name: string): string {
  switch (cfg.kind) {
    case 'text':
      return buildFormTextToken({
        name,
        default: cfg.start,
        ...(cfg.long ? { long: true } : { personName: cfg.personName }),
      });
    case 'number':
      return buildFormNumberToken({ name, format: cfg.format, currency: cfg.currency, default: cfg.start });
    case 'date':
      return buildFormDateToken({ name, kind: 'date', format: cfg.dateFormat });
    case 'choice':
      return buildFormMenuToken({
        name,
        options: cfg.choices,
        selected: cfg.picked,
        multiple: cfg.multiple,
        cols: null,
        ...(cfg.other === null ? {} : { other: cfg.other }),
      });
  }
}

// ── The blanks of the parts being edited ────────────────────────────────────

const LABEL_SETTING_RE = /;\s*label\s*=[^;{}]*/i;

/**
 * A token as the window's settings, or null when it holds one the window does
 * not show (written by hand): that blank can be removed but not edited, so a
 * Save never drops a setting nobody was told about.
 */
export function blankConfig(raw: string): BlankConfig | null {
  const title = promptBlanks(raw)[0]?.title;
  if (title === undefined) return null;
  const token = raw.replace(LABEL_SETTING_RE, '');
  const text = parseFormTextToken(token);
  if (text) {
    if (text.link) return null;
    return { ...newBlank('text', title), start: text.default, long: text.long === true, personName: text.personName };
  }
  const number = parseFormNumberToken(token);
  if (number) {
    if (number.link) return null;
    return { ...newBlank('number', title), start: number.default, format: number.format, currency: number.currency };
  }
  const date = parseFormDateToken(token);
  if (date) {
    if (date.kind !== 'date' || date.link || date.after) return null;
    return { ...newBlank('date', title), dateFormat: date.format };
  }
  const menu = parseFormMenuToken(token);
  if (!menu || menu.link || menu.print === false || menu.cols !== null) return null;
  return {
    ...newBlank('choice', title),
    choices: menu.options,
    picked: menu.selected,
    multiple: menu.multiple,
    other: menu.other ?? null,
  };
}

/** One blank of the prompt being written, as its list shows it. */
export interface ListedBlank {
  /** Its name, or the token itself for a menu nobody named. */
  key: string;
  name: string;
  title: string;
  /** What it asks for, in a few words: "Text", "friendly, formal". */
  detail: string;
  raw: string;
  /** How many times it is in the prompt. */
  places: number;
  /** Null when the window cannot show everything it holds. */
  cfg: BlankConfig | null;
}

function blankDetail(raw: string, blank: PromptBlank, cfg: BlankConfig | null): string {
  if (blank.choices.length > 0) return blank.choices.join(', ');
  if (/^\{\s*formdate:/i.test(raw)) {
    const format = DATE_FORMAT_OPTIONS.find((o) => o.value === cfg?.dateFormat);
    return format ? `Date · ${format.sample}` : 'Date';
  }
  if (/;\s*type\s*=\s*number\s*(?:;|\}$)/i.test(raw)) {
    if (cfg?.format === 'currency') return `Money · ${cfg.currency}`;
    return cfg?.format === 'percent' ? 'Percent' : 'Number';
  }
  if (cfg?.start) return `Text · starts with “${cfg.start}”`;
  return cfg?.long ? 'Long text' : 'Text';
}

/** Every blank of the parts, once each, in the order the form asks for them. */
export function listBlanks(texts: readonly string[]): ListedBlank[] {
  const out: ListedBlank[] = [];
  const text = texts.join('\n');
  for (const match of text.matchAll(BLANK_TOKEN_RE)) {
    const blank = readBlank(match[1] ?? '', match[2] ?? '');
    if (!blank) continue;
    const key = blank.name || match[0];
    const listed = out.find((b) => b.key === key);
    if (listed) {
      listed.places += 1;
      continue;
    }
    const cfg = blankConfig(match[0]);
    out.push({
      key,
      name: blank.name,
      title: blank.title,
      detail: blankDetail(match[0], blank, cfg),
      raw: match[0],
      places: 1,
      cfg,
    });
  }
  for (const match of text.matchAll(BLANK_REPEAT_RE)) {
    const listed = out.find((b) => b.name !== '' && b.name === match[1]);
    if (listed) listed.places += 1;
  }
  return out;
}

export type BlankSegment = { kind: 'text'; text: string } | { kind: 'blank'; raw: string; title: string };

/** Each named blank's title, for `blankSegments`: a part shows a blank another part asks for. */
export function blankTitles(blanks: readonly ListedBlank[]): ReadonlyMap<string, string> {
  return new Map(blanks.filter((b) => b.name !== '').map((b) => [b.name, b.title]));
}

/** A part's text cut into its words and its blanks. Every other brace stays in the words. */
export function blankSegments(text: string, titles: ReadonlyMap<string, string>): BlankSegment[] {
  const out: BlankSegment[] = [];
  let at = 0;
  for (const match of text.matchAll(/\{\s*(?:form(text|date|menu):([^{}]*)|([A-Za-z_][A-Za-z0-9_]*)\s*)\}/gi)) {
    const [raw, kind, settings, repeat] = match;
    const title = repeat !== undefined ? titles.get(repeat) : readBlank(kind ?? '', settings ?? '')?.title;
    if (title === undefined) continue;
    const start = match.index ?? 0;
    if (start > at) out.push({ kind: 'text', text: text.slice(at, start) });
    out.push({ kind: 'blank', raw, title });
    at = start + raw.length;
  }
  if (at < text.length) out.push({ kind: 'text', text: text.slice(at) });
  return out;
}

/** Whether a declared token or a repeat stands for this blank. */
function isPlaceOf(blank: Pick<ListedBlank, 'key' | 'name'>, raw: string): boolean {
  const repeat = /^\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}$/.exec(raw);
  if (repeat) return blank.name !== '' && repeat[1] === blank.name;
  return (promptBlanks(raw)[0]?.name || raw) === blank.key;
}

const ANY_PLACE_RE = /\{\s*(?:form(?:text|date|menu):[^{}]*|[A-Za-z_][A-Za-z0-9_]*\s*)\}/gi;

/** The parts with a blank saved again as `token`, everywhere it stands. */
export function replaceBlank(texts: readonly string[], blank: ListedBlank, token: string, name: string): string[] {
  return texts.map((text) =>
    text.replace(ANY_PLACE_RE, (raw) => {
      if (!isPlaceOf(blank, raw)) return raw;
      return /^\{\s*form(?:text|date|menu):/i.test(raw) ? token : `{${name}}`;
    }),
  );
}

/** The parts without a blank, taken out everywhere it stands, with the gap it leaves closed. */
export function removeBlank(texts: readonly string[], blank: ListedBlank): string[] {
  return texts.map((text) => {
    let out = '';
    let at = 0;
    for (const match of text.matchAll(ANY_PLACE_RE)) {
      if (!isPlaceOf(blank, match[0])) continue;
      const start = match.index ?? 0;
      out += text.slice(at, start);
      at = start + match[0].length;
      // "about [Topic], in" becomes "about, in" and "a [Tone] tone" "a tone".
      if (out.endsWith(' ') && /^[ ,.;:!?)]/.test(text.slice(at))) out = out.slice(0, -1);
    }
    return out + text.slice(at);
  });
}

/**
 * The parts after an edit, with every blank still standing somewhere still
 * asked for. Deleting the place that holds a blank's settings, or taking out
 * the part it sits in, would leave its other places as bare words in braces;
 * the first of them takes the settings over instead.
 */
export function keepBlanks(before: readonly string[], after: readonly string[]): string[] {
  const now = new Set(promptBlanks(after.join('\n')).map((b) => b.name));
  let texts = [...after];
  for (const blank of listBlanks(before)) {
    if (blank.name === '' || now.has(blank.name)) continue;
    let given = false;
    texts = texts.map((text) =>
      text.replace(BLANK_REPEAT_RE, (raw: string, name: string) => {
        if (given || name !== blank.name) return raw;
        given = true;
        return blank.raw;
      }),
    );
  }
  return texts;
}

/** A choice as the token can carry it, or '' when nothing is left of it. */
export const cleanChoice = sanitizeMenuOption;
