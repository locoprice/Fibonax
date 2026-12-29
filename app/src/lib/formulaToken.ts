/**
 * Formula writer for the snippet body editor.
 *
 * One block holds the numbers and the answer, so the fill form asks for every
 * number the formula reads:
 *
 * ```
 * {formtext: name=NUM_1; type=number} - {formtext: name=NUM_2; type=number} = {=NUM_1 - NUM_2}
 * ```
 *
 * which expands to `100 - 25 = 75`.
 *
 * **Why the number fields come with it.** A bare `{=A - B}` declares no field,
 * so no fill form opens, A and B read as "not answered" and the snippet prints
 * 0 every time. The formula is only as good as the boxes behind it, so the
 * builder writes both in one insert.
 *
 * The builder's other mode, "Adjust a price", works from a box the body
 * already has and writes only the answer; see `PRICE_ADJUSTMENTS` below.
 *
 * **Adding a formula.** Every operation is one entry in `FORMULA_OPERATIONS`
 * (or `PRICE_ADJUSTMENTS` for a change to an existing price):
 * how many numbers it takes, what prints before the `=`, and the expression the
 * engine works out. The dialog, the validation and the tests read the list, so
 * a new entry needs nothing else here. If the expression calls a function the
 * engine does not know yet, add it to `safeEval` and `FUNS` in
 * `extension/formula-engine.js` and to `sbEvalFormula` in
 * `app/public/mobile/index.html`; `scripts/check-snippets.js` fails until the
 * two agree.
 *
 * Nothing else reaches the engine: the numbers are ordinary number fields and
 * the answer is an ordinary `{= }` formula, which every expansion surface (the
 * overlay, the popup, the live preview and mobile) already resolves.
 * `src/__tests__/formulaToken.test.ts` pins the round trip against the real
 * engine.
 */

import { buildFormMenuToken } from '@/lib/formMenuToken';
import {
  buildFormNumberToken,
  DEFAULT_CURRENCY,
  isValidFieldName,
  nextNumberName,
} from '@/lib/formNumberToken';
import { BREAK_EVEN_MESSAGES, PROGRESSION_MESSAGES } from '@/lib/progressionMessages';

export type FormulaOperation =
  | 'add'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'average'
  | 'percentOf'
  | 'percentChange';

export interface FormulaOperationSpec {
  id: FormulaOperation;
  /** Button text in the dialog. */
  label: string;
  /** One line on what it works out, and what happens at the edge cases. */
  hint: string;
  /** What 100, 25 and 5 (or the two-number equivalent) print as. */
  sample: string;
  minOperands: number;
  maxOperands: number;
  /**
   * What each row is, for an operation whose numbers are not interchangeable.
   * Absent when any number can sit in any row.
   */
  roles?: readonly string[];
  /** Drawn between rows in the dialog, for an operation without roles. */
  rowSign?: string;
  /** What prints before the `=`, built from the field tokens. */
  working: (fields: string[]) => string;
  /** What the engine works out, built from the field names. */
  expression: (names: string[]) => string;
  /** Printed straight after the answer, e.g. `%`. */
  suffix?: string;
  /**
   * When the answer exists at all. Without it a suffix would print alone, as
   * `= %`, when the answer cannot be worked out.
   */
  guard?: (names: string[]) => string;
}

/** Past this the fill form stops being quicker than a calculator. */
export const MAX_OPERANDS = 10;

/** Fewer than two numbers is not a formula. */
export const MIN_OPERANDS = 2;

// The printed working uses signs a reader recognises in any language: × and
// the arrow instead of words like "of" or "from", which would put English into
// an Italian or Spanish message.
export const FORMULA_OPERATIONS: readonly FormulaOperationSpec[] = [
  {
    id: 'add',
    rowSign: '+',
    label: 'Add',
    hint: 'Adds every number.',
    sample: '100 + 25 + 5 = 130',
    minOperands: MIN_OPERANDS,
    maxOperands: MAX_OPERANDS,
    working: (f) => f.join(' + '),
    expression: (n) => n.join(' + '),
  },
  {
    id: 'subtract',
    rowSign: '-',
    label: 'Subtract',
    hint: 'Takes each number from the first, left to right.',
    sample: '100 - 25 - 5 = 70',
    minOperands: MIN_OPERANDS,
    maxOperands: MAX_OPERANDS,
    working: (f) => f.join(' - '),
    expression: (n) => n.join(' - '),
  },
  {
    id: 'multiply',
    rowSign: '×',
    label: 'Multiply',
    hint: 'Multiplies every number.',
    sample: '4 × 2.5 = 10',
    minOperands: MIN_OPERANDS,
    maxOperands: MAX_OPERANDS,
    working: (f) => f.join(' × '),
    expression: (n) => n.join(' * '),
  },
  {
    id: 'divide',
    rowSign: '/',
    label: 'Divide',
    hint: 'Divides the first number by the others, left to right. Dividing by 0 prints no answer instead of a wrong one.',
    sample: '100 / 4 = 25',
    minOperands: MIN_OPERANDS,
    maxOperands: MAX_OPERANDS,
    working: (f) => f.join(' / '),
    expression: (n) => n.join(' / '),
  },
  {
    id: 'average',
    rowSign: '+',
    label: 'Average',
    hint: 'The mean of every number. An empty box still counts, as 0.',
    sample: '(100 + 25 + 5) / 3 = 43.33',
    minOperands: MIN_OPERANDS,
    maxOperands: MAX_OPERANDS,
    working: (f) => `(${f.join(' + ')}) / ${f.length}`,
    // The sum over the count rather than avg(): an extension older than
    // v3.48.0 has no avg() and would print nothing. Same answer on every one.
    expression: (n) => `(${n.join(' + ')}) / ${n.length}`,
  },
  {
    id: 'percentOf',
    label: 'Percent of',
    hint: 'A percentage of an amount. Type 15 for 15 percent.',
    sample: '200 × 15% = 30',
    minOperands: 2,
    maxOperands: 2,
    roles: ['Amount', 'Percent'],
    working: ([amount, percent]) => `${amount} × ${percent}%`,
    expression: ([amount, percent]) => `${amount} * ${percent} / 100`,
  },
  {
    id: 'percentChange',
    label: 'Percent change',
    hint: 'How much the second number rose or fell against the first. From 0 there is no percentage, so it prints no answer.',
    sample: '100 → 80 = -20%',
    minOperands: 2,
    maxOperands: 2,
    roles: ['From', 'To'],
    working: ([from, to]) => `${from} → ${to}`,
    expression: ([from, to]) => `(${to} - ${from}) / ${from} * 100`,
    suffix: '%',
    guard: ([from]) => `${from} != 0`,
  },
];

export function getFormulaOperation(id: FormulaOperation): FormulaOperationSpec {
  const spec = FORMULA_OPERATIONS.find((op) => op.id === id);
  if (!spec) throw new Error(`Unknown formula operation: ${id}`);
  return spec;
}

/**
 * How many decimals the answer keeps. 2 is what the engine does anyway, so it
 * writes no `round()` at all.
 */
export type FormulaDecimals = 0 | 1 | 2;

export const DEFAULT_DECIMALS: FormulaDecimals = 2;

/**
 * Wraps an expression so the answer keeps `decimals` decimals.
 *
 * Written only with the one-argument `round()`, never `round(X, 1)`. The
 * dashboard ships the moment it deploys, but each person's extension updates
 * on its own schedule, and a release before v3.48.0 drops round()'s second
 * argument: `round(X, 1)` would print 3 where 3.3 was meant. `round(X * 10) /
 * 10` gives the same answer on every version.
 */
export function withRounding(expr: string, decimals: FormulaDecimals): string {
  if (decimals === DEFAULT_DECIMALS) return expr;
  if (decimals === 0) return `round(${expr})`;
  const scale = 10 ** decimals;
  return `round((${expr}) * ${scale}) / ${scale}`;
}

export interface FormulaConfig {
  operation: FormulaOperation;
  /** Field names in the order the operation reads them. */
  names: string[];
  decimals: FormulaDecimals;
  /**
   * The block lands inside an `{if:}` already, so no guard of its own is
   * written. Conditions cannot nest: the engine closes a block at the first
   * `{endif}`, so an inner one would end the outer one early and leave the rest
   * of the line printing when it should not.
   */
  inCondition?: boolean;
}

/** Whether a cursor sits inside an `{if:}` block, judged by the text before it. */
export function insideCondition(before: string): boolean {
  const opens = (before.match(/\{if:/gi) ?? []).length;
  const closes = (before.match(/\{endif\}/gi) ?? []).length;
  return opens > closes;
}

/**
 * The next `count` unused `NUM_n` names for a body. Each one handed out counts
 * as used for the next, so a three-number formula never wires two boxes to one
 * value.
 */
export function nextNumberNames(body: string, count: number): string[] {
  const names: string[] = [];
  let seen = body;
  for (let i = 0; i < count; i += 1) {
    const name = nextNumberName(seen);
    names.push(name);
    seen += ` ${name}`;
  }
  return names;
}

/** Whether two rows share a name, which would wire two boxes to one value. */
export function hasDuplicateNames(names: string[]): boolean {
  return new Set(names.map((n) => n.toUpperCase())).size !== names.length;
}

/**
 * Whether the block can be written: as many numbers as the operation takes,
 * each a name the engine accepts, and no two alike.
 */
export function isValidFormula(cfg: FormulaConfig): boolean {
  const spec = getFormulaOperation(cfg.operation);
  const { names } = cfg;
  if (names.length < spec.minOperands || names.length > spec.maxOperands) return false;
  if (!names.every(isValidFieldName)) return false;
  return !hasDuplicateNames(names);
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];

/**
 * What the fill form calls a Calculator box: the operation and the box's part in
 * it, "Add: first number" or "Percent of: amount". Without it each row is a
 * bare number beside a sign, and nobody can tell which calculation it belongs to.
 * Shown above the box, never printed.
 */
export function boxLabel(spec: FormulaOperationSpec, index: number): string {
  const part = spec.roles?.[index]?.toLowerCase() ?? `${ORDINALS[index] ?? `number ${index + 1}`} number`;
  return `${spec.label}: ${part}`;
}

/** Writes the block: the number fields, then ` = ` and the answer. */
export function buildFormulaToken(cfg: FormulaConfig): string {
  const spec = getFormulaOperation(cfg.operation);
  const fields = cfg.names.map((name, i) =>
    buildFormNumberToken({
      name,
      format: 'plain',
      currency: DEFAULT_CURRENCY,
      default: '',
      label: boxLabel(spec, i),
    }),
  );
  const answer = withRounding(spec.expression(cfg.names), cfg.decimals);
  const result = spec.guard && !cfg.inCondition
    ? `{if: ${spec.guard(cfg.names)}}{=${answer}}${spec.suffix ?? ''}{endif}`
    : `{=${answer}}${spec.suffix ?? ''}`;
  return `${spec.working(fields)} = ${result}`;
}

// ── ADJUST A PRICE ──────────────────────────────────────────────────
// The second mode of the builder, for a price the snippet already asks for.
// A quote types its prices once and works several lines out of them, so this
// writes only the answer, `{=YOUR_PRICE * (100 - 1.5) / 100}`, at the cursor: no new box,
// and no working printed beside it.

export type PriceAdjustment =
  | 'minusPercent'
  | 'plusPercent'
  | 'percentOf'
  | 'minusPrice'
  | 'savingPercent';


export interface PriceAdjustmentSpec {
  id: PriceAdjustment;
  /** The choice as a person would say it. */
  label: string;
  /** What it is for, with one worked example. */
  hint: string;
  /** What the first price is called. Defaults to "Price". */
  priceLabel?: string;
  /** What the percentage box is called, for a change that takes one. */
  percentLabel?: string;
  /** What the second price is called, for a change that takes one. */
  otherLabel?: string;
  /** Takes a percentage: typed in the builder, or a rate the snippet has. */
  needsPercent: boolean;
  /** Takes a second price from the snippet. */
  needsOther: boolean;
  /** What a new rate for this change is called unless the author renames it. */
  rateName?: string;
  /** Where the rounding starts when this change is picked. */
  defaultDecimals: FormulaDecimals;
  /**
   * The two prices the example fills in, for a change where which is larger
   * matters: a saving needs the original above the price.
   */
  sample?: { price: string; other: string };
  /**
   * `percent` goes into the expression as written: a number such as `1.5`, or
   * a rate's name. Either way it stays readable in the body, so changing 1.5
   * to 2 later is an edit of the number itself, not of a multiplier like 0.985
   * someone has to work out.
   */
  expression: (price: string, other: string, percent: string) => string;
  suffix?: string;
  guard?: (price: string, other: string) => string;
}

export const PRICE_ADJUSTMENTS: readonly PriceAdjustmentSpec[] = [
  {
    id: 'minusPercent',
    label: 'Minus a percentage',
    hint: 'For a discount. 1.5% off 100 is 98.5.',
    percentLabel: 'Percentage to take off',
    needsPercent: true,
    needsOther: false,
    rateName: 'DISCOUNT',
    defaultDecimals: 2,
    expression: (price, _other, pct) => `${price} * (100 - ${pct}) / 100`,
  },
  {
    id: 'plusPercent',
    label: 'Plus a percentage',
    hint: 'For a fee or a markup. 3% on 100 is 103.',
    percentLabel: 'Percentage to add',
    needsPercent: true,
    needsOther: false,
    rateName: 'MARKUP',
    defaultDecimals: 2,
    expression: (price, _other, pct) => `${price} * (100 + ${pct}) / 100`,
  },
  {
    id: 'percentOf',
    label: 'A percentage of it',
    hint: 'For a deposit. 30% of 100 is 30.',
    percentLabel: 'Percentage',
    needsPercent: true,
    needsOther: false,
    rateName: 'PERCENT',
    defaultDecimals: 2,
    expression: (price, _other, pct) => `${price} * ${pct} / 100`,
  },
  {
    id: 'minusPrice',
    label: 'What the client saves',
    hint: 'The original price minus your price. 150 and 100 gives 50.',
    priceLabel: 'Your price',
    otherLabel: 'Original price',
    sample: { price: '100', other: '150' },
    needsPercent: false,
    needsOther: true,
    defaultDecimals: 2,
    // Your price is the one typed first, the original the one it is compared with,
    // so the saving reads as a positive number when your price is the lower one.
    expression: (price, other) => `${other} - ${price}`,
  },
  {
    id: 'savingPercent',
    label: 'Saving as a percentage',
    hint: 'How much lower your price is than the original. 150 and 100 gives 33%.',
    priceLabel: 'Your price',
    otherLabel: 'Original price',
    sample: { price: '100', other: '150' },
    needsPercent: false,
    needsOther: true,
    defaultDecimals: 0,
    // Measured against the original, so 100 against 200 is 50%, not 100%.
    expression: (price, other) => `(${other} - ${price}) / ${other} * 100`,
    suffix: '%',
    guard: (_price, other) => `${other} > 0`,
  },
];

export function getPriceAdjustment(id: PriceAdjustment): PriceAdjustmentSpec {
  const spec = PRICE_ADJUSTMENTS.find((a) => a.id === id);
  if (!spec) throw new Error(`Unknown price adjustment: ${id}`);
  return spec;
}

// ── RATES ───────────────────────────────────────────────────────────
// A rate is a percentage with a name, `{var: BANK_DISCOUNT = 1.5}`. Every line
// that uses it reads the one number, so changing a discount or a markup is one
// edit however many lines depend on it. The engine and the phone already read
// `{var:}`; it prints nothing.
//
// A rate is read from where it is set onward, so a line above it would get 0.
// Callers pass only the body before the cursor to `ratesInBody`.

export interface SnippetRate {
  name: string;
  value: string;
}

/** The rates set in a body, first setting of each name, in order. */
export function ratesInBody(body: string): SnippetRate[] {
  const out: SnippetRate[] = [];
  const re = /\{var:\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(\d+(?:\.\d+)?)\s*\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const name = m[1] ?? '';
    if (!out.some((r) => r.name === name)) out.push({ name, value: m[2] ?? '' });
  }
  return out;
}

export function buildRateToken(name: string, value: string): string {
  return `{var: ${name} = ${value}}`;
}

/** `base` if nothing in `taken` claims it, else `base_2`, `base_3`, and so on. */
export function freeName(base: string, taken: readonly string[]): string {
  const used = new Set(taken.map((t) => t.toUpperCase()));
  if (!used.has(base.toUpperCase())) return base;
  let n = 2;
  while (used.has(`${base}_${n}`.toUpperCase())) n += 1;
  return `${base}_${n}`;
}

export interface PriceAdjustConfig {
  adjustment: PriceAdjustment;
  /** A field the body already declares. */
  price: string;
  /** The second field, read only by adjustments that take one. */
  other: string;
  /** Whether the percentage is typed here or read from an existing rate. */
  percentSource: 'typed' | 'rate';
  /** As typed: `1.5` or `1,5`. */
  percent: string;
  /** The existing rate, when `percentSource` is `rate`. */
  rate: string;
  /**
   * Saves the typed percentage as a new rate under this name, written just
   * before the answer. '' writes the number straight into the formula.
   */
  newRate: string;
  decimals: FormulaDecimals;
  /** As in `FormulaConfig`: the answer lands inside an `{if:}` already. */
  inCondition?: boolean;
}

/**
 * The fields a price can be read from: number boxes only. A text box holds
 * whatever was typed, often a link or a name, and offering it made "Original
 * price" open on a link box, so the saving divided by a URL and printed
 * nothing. A price that has no number box yet gets a new one from the picker.
 */
export function priceFieldNames(fields: readonly { key: string; type: string }[]): string[] {
  return fields.filter((f) => f.type === 'number').map((f) => f.key);
}

/** A typed percentage as a number, or null when it is not one. */
export function parsePercent(raw: string): number | null {
  const s = raw.trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return n > 0 ? n : null;
}

/**
 * Whether the change can be written. A discount past 100% is not one. Whether
 * a new rate's name is free depends on the body, so the dialog checks that.
 */
export function isValidPriceAdjust(cfg: PriceAdjustConfig): boolean {
  const spec = getPriceAdjustment(cfg.adjustment);
  if (!isValidFieldName(cfg.price)) return false;
  if (spec.needsOther && (!isValidFieldName(cfg.other) || cfg.other === cfg.price)) return false;
  if (!spec.needsPercent) return true;
  if (cfg.percentSource === 'rate') return isValidFieldName(cfg.rate);
  const pct = parsePercent(cfg.percent);
  if (pct === null) return false;
  if (cfg.adjustment === 'minusPercent' && pct > 100) return false;
  return cfg.newRate === '' || isValidFieldName(cfg.newRate);
}

/** Writes the answer for the cursor, with a new rate just before it if one is saved. */
export function buildPriceAdjustToken(cfg: PriceAdjustConfig): string {
  const spec = getPriceAdjustment(cfg.adjustment);
  let operand = '';
  let rateToken = '';
  if (spec.needsPercent) {
    if (cfg.percentSource === 'rate') {
      operand = cfg.rate;
    } else {
      const literal = String(parsePercent(cfg.percent) ?? 0);
      if (cfg.newRate !== '') {
        rateToken = buildRateToken(cfg.newRate, literal);
        operand = cfg.newRate;
      } else {
        operand = literal;
      }
    }
  }
  const expr = spec.expression(cfg.price, cfg.other, operand);
  const answer = `{=${withRounding(expr, cfg.decimals)}}${spec.suffix ?? ''}`;
  return rateToken + (spec.guard && !cfg.inCondition ? `{if: ${spec.guard(cfg.price, cfg.other)}}${answer}{endif}` : answer);
}

// ── INTEREST ────────────────────────────────────────────────────────
// Simple interest, compound interest and present value, each a button on the
// Interest toggle with its own window. Like a Calculator block, the window
// writes the number boxes and the working, then the answers, so the fill form
// asks for every number:
//
//   1000 × 5% × 3 = 150 (1000 + 150 = 1150)
//   1000 × (1 + 5% / 12)^(12 × 3) = 1161.47 (+161.47)
//   100 × (1 - (1 + 5%)^-10) / 5% = 772.17
//
// Present value is what a run of equal payments, each made at the end of its
// period, is worth today: C × (1 - (1 + i)^-n) / i, with the rate i for one
// period and n the number of periods.
//
// Signs, never words, so the line reads the same in any language. The answers
// sit behind `min(...) > 0`: an empty, zero or negative box prints no answer
// rather than a wrong one (an empty "times a year" or a rate of 0 would divide
// by 0).
//
// Compound interest and present value call pow(), which only the engine from
// v3.52.0 knows. An older extension prints the working and no answer until it
// updates.
//
// Break-even point is not interest, and its button sits on the Calculator
// toggle, but it is built the same way: boxes with a part each, the working,
// then the answers. So it is one more entry here, with the same window.
//
//   10000 / (50 - 30) = 500 (500 × 50 = 25000)

/**
 * How often the payments of an amortization are made, as the menu offers them.
 * The engine reads these words (`AMORT_FREQUENCIES` in extension/formula-engine.js),
 * and the first one is where the menu opens (`AMORTIZATION_DEFAULT_FREQUENCY`).
 */
export const AMORTIZATION_FREQUENCIES: readonly string[] = ['Yearly', 'Twice a year', 'Quarterly', 'Monthly'];
const AMORTIZATION_DEFAULT_FREQUENCY = 'Yearly';

export type InterestKind = 'simple' | 'compound' | 'annuity' | 'geometric' | 'amortization' | 'breakEven';

export interface InterestSpec {
  id: InterestKind;
  label: string;
  /** What each box is, in the order `InterestConfig.names` holds them. */
  roles: readonly string[];
  /** What each box is called unless the author renames it. */
  baseNames: readonly string[];
  /** What each box opens on in the fill form. */
  defaults: readonly string[];
  /** What the example fills the boxes with. */
  sample: readonly string[];
}

export const INTEREST_SPECS: Record<InterestKind, InterestSpec> = {
  simple: {
    id: 'simple',
    label: 'Simple interest',
    roles: ['Principal', 'Rate % a year', 'Years'],
    baseNames: ['PRINCIPAL', 'RATE', 'YEARS'],
    defaults: ['', '', ''],
    sample: ['1000', '5', '3'],
  },
  compound: {
    id: 'compound',
    label: 'Compound interest',
    roles: ['Principal', 'Rate % a year', 'Years', 'Times a year'],
    baseNames: ['PRINCIPAL', 'RATE', 'YEARS', 'PER_YEAR'],
    // Monthly is the most common, and 12 in the box says so without a word.
    defaults: ['', '', '', '12'],
    sample: ['1000', '5', '3', '12'],
  },
  annuity: {
    id: 'annuity',
    label: 'Present value',
    roles: ['Payment', 'Rate % a period', 'Periods'],
    baseNames: ['PAYMENT', 'RATE', 'PERIODS'],
    defaults: ['', '', ''],
    sample: ['100', '5', '10'],
  },
  geometric: {
    id: 'geometric',
    label: 'Geometric progression',
    roles: ['Payment', 'Rate % a period', 'Periods', 'Growth % a period'],
    baseNames: ['PAYMENT', 'RATE', 'PERIODS', 'GROWTH'],
    defaults: ['', '', '', ''],
    sample: ['100', '5', '10', '3'],
  },
  // The schedule of a loan repaid in equal payments. The fourth box is the
  // menu of how often the payments are made, and starts on yearly.
  amortization: {
    id: 'amortization',
    label: 'Amortization',
    roles: ['Loan amount', 'Years', 'Rate % a year', 'Payments'],
    baseNames: ['LOAN', 'YEARS', 'RATE', 'FREQUENCY'],
    defaults: ['', '', '', AMORTIZATION_DEFAULT_FREQUENCY],
    sample: ['10000', '2', '5', AMORTIZATION_DEFAULT_FREQUENCY],
  },
  breakEven: {
    id: 'breakEven',
    label: 'Break-even point',
    roles: ['Fixed costs', 'Variable cost per unit', 'Selling price per unit'],
    baseNames: ['FIXED_COSTS', 'VARIABLE_COST', 'SELLING_PRICE'],
    defaults: ['', '', ''],
    sample: ['10000', '30', '50'],
  },
};

/**
 * Whether the answer is a chain of `{if:}`, `{elseif:}` and `{else}` that
 * prints a message when the numbers cannot give one. The engine ends an `{if:}`
 * at the first `{endif}`, so such a block cannot sit inside another condition.
 */
export function printsMessages(kind: InterestKind): boolean {
  return kind === 'geometric' || kind === 'breakEven';
}

export interface InterestConfig {
  kind: InterestKind;
  /**
   * Principal, rate, years and, for compound, times a year. For present value:
   * payment, rate a period, periods. For a geometric progression: payment,
   * rate a period, periods, growth a period. For a break-even point: fixed
   * costs, variable cost, selling price.
   */
  names: string[];
  decimals: FormulaDecimals;
  /** As in `FormulaConfig`: the answers land inside an `{if:}` already. */
  inCondition?: boolean;
}

/** The names a body's tokens already use, so new boxes never take one. */
function namesInTokens(body: string): string[] {
  const out: string[] = [];
  for (const token of body.match(/\{[^}]*\}/g) ?? []) {
    out.push(...(token.match(/[A-Za-z_][A-Za-z0-9_]*/g) ?? []));
  }
  return out;
}

/** Free box names for an interest block: PRINCIPAL, RATE, YEARS, or PRINCIPAL_2 and on. */
export function interestNames(body: string, kind: InterestKind): string[] {
  const taken = namesInTokens(body);
  return INTEREST_SPECS[kind].baseNames.map((base) => {
    const name = freeName(base, taken);
    taken.push(name);
    return name;
  });
}

export function isValidInterest(cfg: InterestConfig): boolean {
  const { names } = cfg;
  if (names.length !== INTEREST_SPECS[cfg.kind].roles.length) return false;
  if (!names.every(isValidFieldName)) return false;
  if (printsMessages(cfg.kind) && cfg.inCondition) return false;
  return !hasDuplicateNames(names);
}

/**
 * The answer of a Geometric progression, as one chain, so the engine reads
 * the first line that is true and nothing ever prints NaN or Infinity:
 *
 *   - a box left empty                       → asks for all four numbers
 *   - 1 + rate = 1 + growth (to 1e-10)        → payment × periods / (1 + rate)
 *   - periods, 1 + rate and 1 + growth all
 *     above 0                                → the standard answer
 *   - periods 0 or less                      → says so
 *   - a rate of -100% or lower               → says so
 *   - anything else (words in a box)         → asks for numbers
 *
 * The rates are typed as percentages, so 1 + rate = 1 + RATE / 100 and the
 * limit case is |RATE - GROWTH| / 100 below 1e-10, written as
 * |RATE - GROWTH| × 1e8 below 1. A box that is not a number makes the line
 * unanswerable, so each answer line holds a `min()` over every box: one that
 * cannot be read ends the line before it prints.
 */
function progressionAnswer(cfg: InterestConfig, [c, r, n, g]: string[]): string {
  const answer = (expr: string) => `{=${withRounding(expr, cfg.decimals)}}`;
  const m = PROGRESSION_MESSAGES;
  const usable = `abs(${c}) + 1, ${n}, ${r} + 100, ${g} + 100`;
  const standard = `${c} * (1 - pow(1 + ${r} / 100, -${n}) * pow(1 + ${g} / 100, ${n})) / ((${r} - ${g}) / 100)`;
  const limit = `${c} * ${n} / (1 + ${r} / 100)`;
  return (
    [c, r, n, g].map((name, i) => `{${i === 0 ? 'if' : 'elseif'}: ${name} = ""}${m.missing}`).join('') +
    `{elseif: min(${usable}, 1 - abs(${r} - ${g}) * 100000000) > 0}${answer(limit)}` +
    `{elseif: min(${usable}) > 0}${answer(standard)}` +
    `{elseif: ${n} <= 0}${m.periods}` +
    `{elseif: min(${r}, ${g}) <= -100}${m.rate}` +
    `{else}${m.notNumber}{endif}`
  );
}

/**
 * The answers of a Break-even point, as one chain like the one above: the units
 * to sell, fixed costs / (price - variable cost), then what they bring in.
 *
 *   - a box left empty                       → asks for all three numbers
 *   - any number below 0                     → says so
 *   - price above the variable cost          → the answers
 *   - price at or below the variable cost    → says so: no number of units would do
 *   - anything else (words in a box)         → asks for numbers
 *
 * A whole number of units is rounded up, never to the nearest: 33 units of a
 * needed 33.33 are still a loss. The inner round() drops the dust of decimal
 * arithmetic, so an exact 3 never becomes 4. The money keeps its cents.
 */
function breakEvenAnswer(cfg: InterestConfig, [fixed, variable, price]: string[]): string {
  const m = BREAK_EVEN_MESSAGES;
  const exact = `${fixed} / (${price} - ${variable})`;
  const whole = cfg.decimals === 0;
  const units = whole ? `ceil(round(${exact} * 1000000) / 1000000)` : exact;
  const answer = (expr: string) => `{=${whole ? expr : withRounding(expr, cfg.decimals)}}`;
  return (
    [fixed, variable, price].map((name, i) => `{${i === 0 ? 'if' : 'elseif'}: ${name} = ""}${m.missing}`).join('') +
    `{elseif: min(${fixed}, ${variable}, ${price}) < 0}${m.negative}` +
    `{elseif: min(${fixed} + 1, ${price} - ${variable}) > 0}` +
    `${answer(units)} (${answer(units)} × {${price}} = ${answer(`${units} * ${price}`)})` +
    `{elseif: min(${fixed} + 1, ${variable} - ${price} + 1) > 0}${m.price}` +
    `{else}${m.notNumber}{endif}`
  );
}

/** Writes the block: the boxes, the working, then ` = ` and the answers. */
export function buildInterestToken(cfg: InterestConfig): string {
  const spec = INTEREST_SPECS[cfg.kind];
  const box = (i: number) =>
    buildFormNumberToken({
      name: cfg.names[i] ?? '',
      format: 'plain',
      currency: DEFAULT_CURRENCY,
      default: spec.defaults[i] ?? '',
      label: `${spec.label}: ${(spec.roles[i] ?? '').toLowerCase()}`,
    });
  const answer = (expr: string) => `{=${withRounding(expr, cfg.decimals)}}`;
  const [p = '', r = '', t = '', n = ''] = cfg.names;

  if (cfg.kind === 'amortization') {
    // Boxes in the order the roles list them: loan, years, rate, payments.
    // The rows print themselves, so there is no rounding to choose and no
    // guard: an input that cannot give a schedule prints a sentence saying so.
    const [loan = '', years = '', rate = '', frequency = ''] = cfg.names;
    const how = buildFormMenuToken({
      options: [...AMORTIZATION_FREQUENCIES],
      selected: [spec.defaults[3] ?? ''],
      name: frequency,
      multiple: false,
      cols: null,
      print: true,
    });
    return (
      `Loan ${box(0)} over ${box(1)} year(s) at ${box(2)}% a year. Payments: ${how}\n` +
      `{amortization: principal=${loan}; rate=${rate}; years=${years}; frequency=${frequency}}`
    );
  }

  if (cfg.kind === 'breakEven') {
    return `${box(0)} / (${box(2)} - ${box(1)}) = ${breakEvenAnswer(cfg, cfg.names)}`;
  }

  let working: string;
  let result: string;
  if (cfg.kind === 'simple') {
    const interest = `${p} * ${r} / 100 * ${t}`;
    working = `${box(0)} × ${box(1)}% × ${box(2)}`;
    result = `${answer(interest)} ({${p}} + ${answer(interest)} = ${answer(`${p} + ${interest}`)})`;
  } else if (cfg.kind === 'compound') {
    const amount = `${p} * pow(1 + ${r} / 100 / ${n}, ${n} * ${t})`;
    working = `${box(0)} × (1 + ${box(1)}% / ${box(3)})^({${n}} × ${box(2)})`;
    result = `${answer(amount)} (+${answer(`${amount} - ${p}`)})`;
  } else if (cfg.kind === 'annuity') {
    // Here the third box is the number of periods, and the rate is for one.
    const value = `${p} * (1 - pow(1 + ${r} / 100, -${t})) / (${r} / 100)`;
    working = `${box(0)} × (1 - (1 + ${box(1)}%)^-${box(2)}) / {${r}}%`;
    result = answer(value);
  } else {
    // Payment, rate a period, periods, growth a period: the payments grow by
    // the same percentage each period. `n` is the growth box here, `t` the periods.
    working = `${box(0)} × (1 - (1 + ${box(1)}%)^-${box(2)} × (1 + ${box(3)}%)^{${t}}) / ({${r}}% - {${n}}%)`;
    return `${working} = ${progressionAnswer(cfg, [p, r, t, n])}`;
  }
  const guarded = cfg.inCondition ? result : `{if: min(${cfg.names.join(', ')}) > 0}${result}{endif}`;
  return `${working} = ${guarded}`;
}

// ── FORMULAS ALREADY IN A BODY ──────────────────────────────────────
// What the builder lists under "In this snippet", each with the range a Remove
// button deletes. A formula is removed whole, as it was inserted: its guard,
// its rate and, for a New numbers block, its number boxes and the working in
// front of it. Anything another formula still reads stays, since removing it
// would make that formula read 0 without a word.

export interface FormulaInBody {
  /** Where the answer token itself sits, for the list's order and its key. */
  at: number;
  /** The range the Remove button deletes. */
  removeStart: number;
  removeEnd: number;
  /** The words on the same line, so the author knows which line this is. */
  context: string;
  /** What it works out, in plain words. */
  description: string;
  /**
   * The formula's own text, inside `{= }` and without the spaces around it, so
   * Edit changes only that and the guard, rate and boxes stay as they are.
   * Absent for an interest block: its answers only make sense together.
   */
  expression?: { start: number; end: number; text: string };
}

const ANSWER_TOKEN = /\{=([^}]*)\}/g;
const NUMBER_BOX = /\{formtext:[^}]*type=number[^}]*\}/i;

/** Whether every bracket in `s` closes, so an unwrap never splits a formula. */
function balanced(s: string): boolean {
  let depth = 0;
  for (const ch of s) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0;
}

/**
 * Why text typed into a row's edit box cannot be saved, or '' when it can.
 * `empty` says what to do with a box left blank.
 */
export function editTextError(text: string, empty: string): string {
  const s = text.trim();
  if (s === '') return empty;
  // A brace would end the token early and print the rest as text.
  if (/[{}]/.test(s)) return 'This cannot hold { or }.';
  if (!balanced(s)) return 'Every ( needs a ) to close it.';
  return '';
}

/** Why an edited formula cannot be saved, or '' when it can. */
export function formulaTextError(text: string): string {
  return editTextError(text, 'Type a formula, or use Remove to take it out.');
}

/** A `{var: NAME = …}` the body sets: a saved percentage, or a result other lines read. */
export interface SavedValueInBody {
  start: number;
  end: number;
  name: string;
  /** The value's own text, after the `=`, for Edit. */
  expression: { start: number; end: number; text: string };
}

export function savedValuesInBody(body: string): SavedValueInBody[] {
  const out: SavedValueInBody[] = [];
  const re = /\{var:\s*([A-Za-z_][A-Za-z0-9_]*)\s*=([^}]*)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const value = m[2] ?? '';
    const valueAt = m.index + m[0].length - 1 - value.length;
    const exprStart = valueAt + (value.length - value.trimStart().length);
    out.push({
      start: m.index,
      end: m.index + m[0].length,
      name: m[1] ?? '',
      expression: { start: exprStart, end: exprStart + value.trim().length, text: value.trim() },
    });
  }
  return out;
}

/** The rounding the builder wrapped around an answer, and what is inside it. */
function unwrapRounding(expr: string): { inner: string; rounding: string } {
  const oneDecimal = /^round\(\((.*)\) \* 10\) \/ 10$/.exec(expr);
  if (oneDecimal && balanced(oneDecimal[1] ?? '')) return { inner: oneDecimal[1] ?? '', rounding: '1 decimal' };
  const whole = /^round\((.*)\)$/.exec(expr);
  if (whole && balanced(whole[1] ?? '') && !(whole[1] ?? '').includes(',')) {
    return { inner: whole[1] ?? '', rounding: 'whole number' };
  }
  return { inner: expr, rounding: '' };
}

/** A formula's answer in plain words, or the expression itself when it is not one the builder writes. */
export function describeFormula(expr: string, rates: readonly SnippetRate[] = []): string {
  const { inner, rounding } = unwrapRounding(expr.trim());
  const pct = (x: string) => {
    const rate = rates.find((r) => r.name === x);
    return rate ? `${x} (${rate.value}%)` : `${x}%`;
  };
  const w = '([A-Za-z_][A-Za-z0-9_]*)';
  const n = '([A-Za-z_][A-Za-z0-9_]*|\\d+(?:\\.\\d+)?)';
  let m: RegExpExecArray | null;
  let text = '';
  if ((m = new RegExp(`^${w} \\* \\(100 - ${n}\\) / 100$`).exec(inner))) text = `${m[1]} minus ${pct(m[2] ?? '')}`;
  else if ((m = new RegExp(`^${w} \\* \\(100 \\+ ${n}\\) / 100$`).exec(inner))) text = `${m[1]} plus ${pct(m[2] ?? '')}`;
  else if ((m = new RegExp(`^${w} \\* ${n} / 100$`).exec(inner))) text = `${pct(m[2] ?? '')} of ${m[1]}`;
  else if ((m = new RegExp(`^\\(${w} - ${w}\\) / \\1 \\* 100$`).exec(inner))) text = `Saving in %: ${m[2]} against ${m[1]}`;
  else if ((m = new RegExp(`^\\(${w} - ${w}\\) / \\2 \\* 100$`).exec(inner))) text = `Percent change from ${m[2]} to ${m[1]}`;
  else if ((m = new RegExp(`^\\(${w}(?: \\+ ${w})+\\) / \\d+$`).exec(inner))) text = `Average of ${inner.slice(1, inner.lastIndexOf(')')).split(' + ').join(', ')}`;
  else if (new RegExp(`^${w}(?: - ${w})+$`).test(inner)) text = inner.split(' - ').join(' minus ');
  else if (new RegExp(`^${w}(?: \\+ ${w})+$`).test(inner)) text = `Add ${inner.split(' + ').join(', ')}`;
  else if (new RegExp(`^${w}(?: \\* ${w})+$`).test(inner)) text = `Multiply ${inner.split(' * ').join(', ')}`;
  else if (new RegExp(`^${w}(?: / ${w})+$`).test(inner)) text = `Divide ${inner.split(' / ').join(' by ')}`;
  else return `Formula: ${expr.trim()}`;
  return rounding ? `${text}, ${rounding}` : text;
}

/** The author's words on the line, without tokens or style markers. */
export function lineContext(body: string, from: number, to: number): string {
  const lineStart = body.lastIndexOf('\n', from - 1) + 1;
  const nl = body.indexOf('\n', to);
  const lineEnd = nl === -1 ? body.length : nl;
  const clean = (s: string) =>
    s.replace(/\{[^}]*\}/g, ' ')
      .replace(/\*\*/g, '')
      .replace(/\[\/?(?:blue|yellow|red)\]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  // Signs left over from another formula's working on the same line, such as
  // `× % × =`, say nothing about which line this is.
  const words = (s: string) => (/\p{L}/u.test(s) ? s : '');
  const before = words(clean(body.slice(lineStart, from)));
  const text = before !== '' ? before : words(clean(body.slice(to, lineEnd)));
  return text.length > 40 ? `${text.slice(0, 40).trim()}…` : text;
}

/** Whether `name` appears as a whole word inside any token outside the range. */
function usedElsewhere(body: string, name: string, start: number, end: number): boolean {
  const rest = body.slice(0, start) + body.slice(end);
  const re = new RegExp(`\\{[^}]*\\b${name}\\b[^}]*\\}`);
  return re.test(rest);
}

// An interest block as `buildInterestToken` writes it. Its answers are listed
// as one formula, since they were inserted as one and only make sense together.
const BOX = String.raw`\{formtext:[^}]*\}`;
const REF = String.raw`\{[A-Za-z_][A-Za-z0-9_]*\}`;
const ANS = String.raw`\{=[^}]*\}`;
const GUARD = String.raw`(\{if:[^}]*\})?`;
// A geometric progression or a break-even point ends in the whole chain, which
// holds no brace but its own `{elseif:}`, `{else}`, answers and box names.
const CHAIN = String.raw`\{if:[^}]*\}(?:[^{}]|\{(?:elseif:[^}]*|=[^}]*|(?!endif\})[A-Za-z_][A-Za-z0-9_]*)\})*\{endif\}`;
const INTEREST_BLOCKS: readonly {
  kind: InterestKind;
  re: RegExp;
  /** The block in plain words, from its box names in the order the working prints them. */
  describe: (boxes: string[]) => string;
}[] = [
  {
    kind: 'simple',
    re: new RegExp(`${BOX} × ${BOX}% × ${BOX} = ${GUARD}(${ANS} \\(${REF} \\+ ${ANS} = ${ANS}\\))(\\{endif\\})?`, 'g'),
    describe: ([p, r, t]) => `Simple interest: ${p} at ${r}% for ${t}`,
  },
  {
    kind: 'compound',
    re: new RegExp(`${BOX} × \\(1 \\+ ${BOX}% / ${BOX}\\)\\^\\(${REF} × ${BOX}\\) = ${GUARD}(${ANS} \\(\\+${ANS}\\))(\\{endif\\})?`, 'g'),
    describe: ([p, r, n, t]) => `Compound interest: ${p} at ${r}% for ${t}, ${n} times a year`,
  },
  {
    kind: 'annuity',
    re: new RegExp(`${BOX} × \\(1 - \\(1 \\+ ${BOX}%\\)\\^-${BOX}\\) / ${REF}% = ${GUARD}(${ANS})(\\{endif\\})?`, 'g'),
    describe: ([c, r, n]) => `Present value: ${c} at ${r}% for ${n}`,
  },
  {
    kind: 'geometric',
    // Group 1 stands where the others hold a guard, which this one never has.
    re: new RegExp(
      `${BOX} × \\(1 - \\(1 \\+ ${BOX}%\\)\\^-${BOX} × \\(1 \\+ ${BOX}%\\)\\^${REF}\\) / \\(${REF}% - ${REF}%\\) = ()(${CHAIN})`,
      'g',
    ),
    describe: ([c, r, n, g]) => `Geometric progression: ${c} at ${r}% growing ${g}% for ${n}`,
  },
  {
    kind: 'breakEven',
    // Group 1 is empty here too.
    re: new RegExp(`${BOX} / \\(${BOX} - ${BOX}\\) = ()(${CHAIN})`, 'g'),
    describe: ([f, p, v]) => `Break-even point: ${f} at price ${p} and cost ${v}`,
  },
];

// An amortization block as `buildInterestToken` writes it: the sentence with
// its boxes and its menu, then the schedule token on the next line.
const AMORTIZATION_BLOCK = new RegExp(
  `Loan ${BOX} over ${BOX} year\\(s\\) at ${BOX}% a year\\. Payments: \\{formmenu:[^}]*\\}\\n\\{amortization:[^}]*\\}`,
  'g',
);

interface InterestBlock {
  /** The whole block, working included. */
  start: number;
  end: number;
  entry: FormulaInBody;
}

function interestBlocks(body: string): InterestBlock[] {
  const out: InterestBlock[] = [];
  for (const { kind, re, describe } of INTEREST_BLOCKS) {
    const all = new RegExp(re.source, 'g');
    let m: RegExpExecArray | null;
    while ((m = all.exec(body)) !== null) {
      // A chain with messages closes itself, with no guard.
      const guard = printsMessages(kind) ? undefined : m[1];
      const endif = printsMessages(kind) ? undefined : m[3];
      // An `{if:}` opened here and not closed here is not one the window wrote.
      if (guard !== undefined && endif === undefined) continue;
      const start = m.index;
      // Without its own guard, an `{endif}` straight after belongs to the
      // condition around the block, and stays.
      const end = start + m[0].length - (guard === undefined && endif !== undefined ? endif.length : 0);
      const answersAt = start + m[0].indexOf(m[2] ?? '', m[0].indexOf(' = '));
      const names = [...m[0].matchAll(/name=([A-Za-z_][A-Za-z0-9_]*)/g)].map((b) => b[1] ?? '');
      // The boxes go with the block, unless another formula reads one of them.
      // Then only the answers go, the way a Calculator block keeps shared boxes.
      const ownsBoxes = names.every((b) => !usedElsewhere(body, b, start, end));
      const removeStart = ownsBoxes ? start : answersAt - (guard?.length ?? 0);
      out.push({
        start,
        end,
        entry: {
          at: answersAt,
          removeStart,
          removeEnd: end,
          context: lineContext(body, start, end),
          description: describe(names),
        },
      });
    }
  }
  // Not part of the loop above: it has no guard and no answers of its own, the
  // schedule token is the whole answer.
  const all = new RegExp(AMORTIZATION_BLOCK.source, 'g');
  let a: RegExpExecArray | null;
  while ((a = all.exec(body)) !== null) {
    const start = a.index;
    const end = start + a[0].length;
    const names = [...a[0].matchAll(/name=([A-Za-z_][A-Za-z0-9_]*)/g)].map((b) => b[1] ?? '');
    const answersAt = start + a[0].indexOf('{amortization:');
    // The boxes go with the block, unless another formula reads one of them.
    // Then only the schedule goes.
    const ownsBoxes = names.every((b) => !usedElsewhere(body, b, start, end));
    const [loan = '', years = '', rate = '', frequency = ''] = names;
    out.push({
      start,
      end,
      entry: {
        at: answersAt,
        removeStart: ownsBoxes ? start : answersAt,
        removeEnd: end,
        context: lineContext(body, start, end),
        description: `Amortization: ${loan} over ${years} years at ${rate}%, paid ${frequency}`,
      },
    });
  }
  return out;
}

export function formulasInBody(body: string): FormulaInBody[] {
  const rates = ratesInBody(body);
  const blocks = interestBlocks(body);
  const out: FormulaInBody[] = blocks.map((b) => b.entry);
  const re = new RegExp(ANSWER_TOKEN.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const expr = m[1] ?? '';
    const at = m.index;
    if (blocks.some((b) => at >= b.start && at < b.end)) continue;
    let start = at;
    let end = at + m[0].length;

    // The builder's own guard: `{if: G}{=…}%{endif}`, with nothing else inside.
    const guardBefore = /\{if:[^}]*\}$/.exec(body.slice(0, start));
    const guardAfter = /^%?\{endif\}/.exec(body.slice(end));
    if (guardBefore && guardAfter) {
      start = guardBefore.index;
      end += guardAfter[0].length;
    } else if (body.charAt(end) === '%') {
      end += 1;
    }

    // A rate saved with this formula goes with it, unless another line reads it.
    const rateBefore = /\{var:\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\d+(?:\.\d+)?\s*\}$/.exec(body.slice(0, start));
    if (rateBefore && !usedElsewhere(body, rateBefore[1] ?? '', rateBefore.index, end)) {
      start = rateBefore.index;
    }

    // A New numbers block: number boxes and the working, then ` = ` and this
    // answer. The boxes go too, unless another formula reads one of them.
    const working = /((?:\{formtext:[^}]*\}|[ \t+\-×/()→%\d.,])*)= $/.exec(body.slice(0, start));
    if (working && NUMBER_BOX.test(working[1] ?? '')) {
      const boxes = [...(working[1] ?? '').matchAll(/name=([A-Za-z_][A-Za-z0-9_]*)/g)].map((b) => b[1] ?? '');
      const blockStart = working.index + ((working[1] ?? '').length - (working[1] ?? '').trimStart().length);
      const ownsBoxes =
        boxes.length > 0 &&
        boxes.every((b) => new RegExp(`\\b${b}\\b`).test(expr) && !usedElsewhere(body, b, blockStart, end));
      if (ownsBoxes) start = blockStart;
    }

    const exprStart = at + 2 + (expr.length - expr.trimStart().length);
    out.push({
      at,
      removeStart: start,
      removeEnd: end,
      context: lineContext(body, start, end),
      description: describeFormula(expr, rates),
      expression: { start: exprStart, end: exprStart + expr.trim().length, text: expr.trim() },
    });
  }
  return out.sort((a, b) => a.at - b.at);
}
