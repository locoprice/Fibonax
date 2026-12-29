import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFormNumberToken } from '@/lib/formNumberToken';
import { rulesInBody } from '@/lib/conditionRule';
import { BREAK_EVEN_MESSAGES, PROGRESSION_MESSAGES } from '@/lib/progressionMessages';
import {
  buildFormulaToken,
  buildInterestToken,
  buildPriceAdjustToken,
  INTEREST_SPECS,
  interestNames,
  isValidInterest,
  describeFormula,
  boxLabel,
  FORMULA_OPERATIONS,
  formulasInBody,
  formulaTextError,
  getFormulaOperation,
  getPriceAdjustment,
  isValidFormula,
  isValidPriceAdjust,
  MAX_OPERANDS,
  nextNumberNames,
  PRICE_ADJUSTMENTS,
  freeName,
  insideCondition,
  priceFieldNames,
  ratesInBody,
  type FormulaDecimals,
  type FormulaOperation,
  type PriceAdjustConfig,
} from '@/lib/formulaToken';

// The dashboard writes the block and the shipping engine resolves it, so the
// round trip runs against the REAL engine: a formula that looks right in the
// editor and prints 0 on the page is exactly the defect this builder replaces.
type Requirer = (id: string) => unknown;

function loadHelper<T>(path: string, req: Requirer = () => ({})): T {
  const src = readFileSync(path, 'utf8');
  const mod = { exports: {} as unknown };
  const run = new Function('module', 'exports', 'require', src) as (
    m: typeof mod,
    e: unknown,
    r: Requirer,
  ) => void;
  run(mod, mod.exports, req);
  return mod.exports as T;
}

interface FormulaEngine {
  extractFields: (body: string) => string[];
  buildFormFieldCfg: (body: string) => Record<string, { type: string; label?: string }>;
  buildFormNumberToken: (cfg: Record<string, unknown>) => string;
  resolveBody: (body: string, vals: Record<string, unknown>) => string;
  /** One formula's answer, or null when it has none. */
  evalFormula: (expr: string, vals: Record<string, unknown>) => number | null;
  validateTemplate: (body: string) => { ok: boolean };
}

const engine = loadHelper<FormulaEngine>(
  resolve(process.cwd(), '..', 'extension', 'formula-engine.js'),
);

// The Price line reads a body's boxes through the shared fill-form decider, so
// the price tests read them the same way. It asks for the engine by a path that
// resolves from its own folder, so it is handed the one already loaded.
const fillFormApi = loadHelper<{
  fillForm: (body: string, values: Record<string, string>, opts: Record<string, unknown>) => {
    fields: { key: string; type: string }[];
  };
}>(resolve(process.cwd(), '..', 'extension', 'shared', 'fill-form.js'), (id) => {
  if (id === '../formula-engine.js') return engine;
  throw new Error(`fill-form.js asked for an unexpected module: ${id}`);
});

/** Builds the block for `values.length` numbers and expands it with them. */
function run(operation: FormulaOperation, values: string[], decimals: FormulaDecimals = 2): string {
  const names = nextNumberNames('', values.length);
  const body = buildFormulaToken({ operation, names, decimals });
  const vals: Record<string, string> = {};
  names.forEach((n, i) => { vals[n] = values[i] ?? ''; });
  return engine.resolveBody(body, vals);
}

describe('formulaToken: writer', () => {
  it('writes the number fields and the answer in one block', () => {
    expect(buildFormulaToken({ operation: 'subtract', names: ['NUM_1', 'NUM_2'], decimals: 2 })).toBe(
      '{formtext: name=NUM_1; type=number; label=Subtract: first number} - ' +
        '{formtext: name=NUM_2; type=number; label=Subtract: second number} = {=NUM_1 - NUM_2}',
    );
  });

  it('names every box after its calculation, so the fill form is not a row of bare numbers', () => {
    for (const spec of FORMULA_OPERATIONS) {
      const names = nextNumberNames('', spec.minOperands);
      const body = buildFormulaToken({ operation: spec.id, names, decimals: 2 });
      const cfg = engine.buildFormFieldCfg(body) as Record<string, { label?: string }>;
      names.forEach((n, i) => {
        expect(cfg[n]?.label, `${spec.id} box ${i + 1}`).toBe(boxLabel(spec, i));
        expect(cfg[n]?.label).toMatch(new RegExp(`^${spec.label}: `));
      });
    }
    expect(boxLabel(getFormulaOperation('add'), 0)).toBe('Add: first number');
    expect(boxLabel(getFormulaOperation('add'), 2)).toBe('Add: third number');
    expect(boxLabel(getFormulaOperation('percentOf'), 0)).toBe('Percent of: amount');
    expect(boxLabel(getFormulaOperation('percentChange'), 1)).toBe('Percent change: to');
  });

  it('writes a caption identically on both sides, reads it back, and drops what would break the token', () => {
    const cfg = { name: 'NUM_1', format: 'plain' as const, currency: 'EUR' as const, default: '', label: 'Add: first number' };
    expect(buildFormNumberToken(cfg)).toBe('{formtext: name=NUM_1; type=number; label=Add: first number}');
    expect(engine.buildFormNumberToken(cfg)).toBe(buildFormNumberToken(cfg));
    expect(engine.buildFormFieldCfg(buildFormNumberToken(cfg)).NUM_1).toMatchObject({
      type: 'number',
      label: 'Add: first number',
    });
    // A semicolon, braces or a line break would end the token or split it.
    const dirty = { ...cfg, label: ' a;b {c}\nd ' };
    expect(buildFormNumberToken(dirty)).toBe('{formtext: name=NUM_1; type=number; label=a b c d}');
    expect(engine.buildFormNumberToken(dirty)).toBe(buildFormNumberToken(dirty));
    // Nothing written for an empty caption, and it sits after a default.
    expect(buildFormNumberToken({ ...cfg, label: '   ' })).toBe('{formtext: name=NUM_1; type=number}');
    expect(buildFormNumberToken({ ...cfg, default: '5' })).toBe(
      '{formtext: name=NUM_1; type=number; default=5; label=Add: first number}',
    );
    expect(engine.buildFormFieldCfg('{formtext: name=A; type=number; default=5; label=Amount}').A).toMatchObject({
      default: '5',
      label: 'Amount',
    });
    // A plain text box takes a caption too.
    expect(engine.buildFormFieldCfg('{formtext: name=GUEST; label=Guest name}').GUEST).toMatchObject({
      type: 'text',
      label: 'Guest name',
    });
    // No caption, no key: a box without one reads as it always did.
    expect(engine.buildFormFieldCfg('{formtext: name=A; type=number}').A).not.toHaveProperty('label');
  });

  it('never prints a box name: the message carries the numbers and the answer only', () => {
    const names = nextNumberNames('', 2);
    const body = buildFormulaToken({ operation: 'percentOf', names, decimals: 2 });
    expect(engine.resolveBody(body, { [names[0]!]: '100', [names[1]!]: '20' })).toBe('100 × 20% = 20');
  });

  it('wraps the answer in round() only when fewer than two decimals are asked for', () => {
    // Only the one-argument round(), which every released extension reads:
    // an extension older than v3.48.0 drops round()'s second argument.
    expect(buildFormulaToken({ operation: 'divide', names: ['A', 'B'], decimals: 0 })).toBe(
      '{formtext: name=A; type=number; label=Divide: first number} / ' +
        '{formtext: name=B; type=number; label=Divide: second number} = {=round(A / B)}',
    );
    expect(buildFormulaToken({ operation: 'divide', names: ['A', 'B'], decimals: 1 })).toBe(
      '{formtext: name=A; type=number; label=Divide: first number} / ' +
        '{formtext: name=B; type=number; label=Divide: second number} = {=round((A / B) * 10) / 10}',
    );
  });

  it('writes only what every released extension reads: no avg(), no two-argument round()', () => {
    // The dashboard deploys at once; each extension updates later. Anything a
    // pre-v3.48.0 extension cannot read prints blank or wrong until it does.
    const written: string[] = [];
    for (const op of FORMULA_OPERATIONS) {
      for (const decimals of [0, 1, 2] as FormulaDecimals[]) {
        written.push(buildFormulaToken({ operation: op.id, names: nextNumberNames('', op.minOperands + 1 > op.maxOperands ? op.minOperands : op.minOperands + 1), decimals }));
      }
    }
    for (const adjustment of ['minusPercent', 'plusPercent', 'percentOf', 'minusPrice', 'savingPercent'] as const) {
      for (const decimals of [0, 1, 2] as FormulaDecimals[]) {
        written.push(buildPriceAdjustToken({
          adjustment, price: 'P', other: 'Q', percentSource: 'typed', percent: '1.5', rate: '', newRate: 'R', decimals,
        }));
      }
    }
    for (const token of written) {
      expect(token).not.toMatch(/avg\(/);
      expect(token).not.toMatch(/round\([^()]*(\([^()]*\)[^()]*)*,/);
    }
  });

  it('hands out names the body does not use yet', () => {
    expect(nextNumberNames('', 3)).toEqual(['NUM_1', 'NUM_2', 'NUM_3']);
    expect(nextNumberNames('{formtext: name=NUM_1; type=number} {NUM_3}', 2)).toEqual(['NUM_2', 'NUM_4']);
  });

  it('refuses too few or too many numbers, bad names and repeats', () => {
    expect(isValidFormula({ operation: 'add', names: ['A', 'B'], decimals: 2 })).toBe(true);
    expect(isValidFormula({ operation: 'add', names: ['A'], decimals: 2 })).toBe(false);
    expect(isValidFormula({ operation: 'add', names: nextNumberNames('', MAX_OPERANDS + 1), decimals: 2 })).toBe(false);
    expect(isValidFormula({ operation: 'percentOf', names: ['A', 'B', 'C'], decimals: 2 })).toBe(false);
    expect(isValidFormula({ operation: 'add', names: ['A', '1B'], decimals: 2 })).toBe(false);
    expect(isValidFormula({ operation: 'add', names: ['A', ''], decimals: 2 })).toBe(false);
    expect(isValidFormula({ operation: 'add', names: ['PRICE', 'price'], decimals: 2 })).toBe(false);
  });
});

describe('formulaToken: every operation against the engine', () => {
  it.each(FORMULA_OPERATIONS.map((op) => [op.id]))(
    '%s asks for each number as a number field and writes a sound template',
    (id) => {
      const spec = FORMULA_OPERATIONS.find((op) => op.id === id)!;
      const names = nextNumberNames('', spec.minOperands);
      const body = buildFormulaToken({ operation: spec.id, names, decimals: 2 });
      expect(engine.extractFields(body)).toEqual(names);
      const cfg = engine.buildFormFieldCfg(body);
      expect(names.map((n) => cfg[n]?.type)).toEqual(names.map(() => 'number'));
      expect(engine.validateTemplate(body).ok).toBe(true);
    },
  );

  it('prints each sample exactly as the dialog promises', () => {
    const inputs: Record<FormulaOperation, string[]> = {
      add: ['100', '25', '5'],
      subtract: ['100', '25', '5'],
      multiply: ['4', '2.5'],
      divide: ['100', '4'],
      average: ['100', '25', '5'],
      percentOf: ['200', '15'],
      percentChange: ['100', '80'],
    };
    for (const spec of FORMULA_OPERATIONS) {
      expect(run(spec.id, inputs[spec.id])).toBe(spec.sample);
    }
  });

  it('adds and subtracts two and three numbers', () => {
    expect(run('add', ['5', '10'])).toBe('5 + 10 = 15');
    expect(run('add', ['5', '10', '15'])).toBe('5 + 10 + 15 = 30');
    expect(run('subtract', ['100', '25'])).toBe('100 - 25 = 75');
    expect(run('subtract', ['10', '25', '5'])).toBe('10 - 25 - 5 = -20');
  });

  it('multiplies and divides, left to right', () => {
    expect(run('multiply', ['2', '3', '4'])).toBe('2 × 3 × 4 = 24');
    expect(run('divide', ['100', '4', '5'])).toBe('100 / 4 / 5 = 5');
    expect(run('divide', ['10', '3'])).toBe('10 / 3 = 3.33');
  });

  it('prints no answer rather than a wrong one when dividing by 0', () => {
    expect(run('divide', ['100', '0'])).toBe('100 / 0 = ');
    expect(run('percentChange', ['0', '80'])).toBe('0 → 80 = ');
    expect(run('percentChange', ['', '80'])).toBe(' → 80 = ');
  });

  it('averages, counting an empty box as 0', () => {
    expect(run('average', ['2', '4'])).toBe('(2 + 4) / 2 = 3');
    expect(run('average', ['6', ''])).toBe('(6 + ) / 2 = 3');
  });

  it('works out percentages both ways', () => {
    expect(run('percentOf', ['80', '12.5'])).toBe('80 × 12.5% = 10');
    expect(run('percentChange', ['80', '100'])).toBe('80 → 100 = 25%');
  });

  it('rounds the answer to the decimals asked for', () => {
    expect(run('divide', ['10', '3'], 0)).toBe('10 / 3 = 3');
    expect(run('divide', ['10', '3'], 1)).toBe('10 / 3 = 3.3');
    expect(run('average', ['1', '2.26'], 1)).toBe('(1 + 2.26) / 2 = 1.6');
  });

  it('handles decimals in either separator without float noise', () => {
    expect(run('subtract', ['0.3', '0.1'])).toBe('0.3 - 0.1 = 0.2');
    expect(run('add', ['1,5', '2.25'])).toBe('1,5 + 2.25 = 3.75');
  });

  it('prints no answer when a value is not a number', () => {
    expect(run('add', ['5', 'abc'])).toBe('5 + abc = ');
  });
});

describe('formulaToken: adjust a price', () => {
  const base: PriceAdjustConfig = {
    adjustment: 'minusPercent',
    price: 'YOUR_PRICE',
    other: 'LIST_PRICE',
    percentSource: 'typed',
    percent: '',
    rate: '',
    newRate: '',
    decimals: 2,
  };

  it('keeps the percentage readable in the formula, so it can be changed by hand', () => {
    expect(buildPriceAdjustToken({ ...base, percent: '1.5' })).toBe('{=YOUR_PRICE * (100 - 1.5) / 100}');
    expect(buildPriceAdjustToken({ ...base, percent: '1,5' })).toBe('{=YOUR_PRICE * (100 - 1.5) / 100}');
    expect(buildPriceAdjustToken({ ...base, adjustment: 'plusPercent', percent: '3' })).toBe('{=YOUR_PRICE * (100 + 3) / 100}');
    expect(buildPriceAdjustToken({ ...base, adjustment: 'percentOf', percent: '30' })).toBe('{=YOUR_PRICE * 30 / 100}');
  });

  it('saves a typed percentage as a rate just before the answer', () => {
    expect(buildPriceAdjustToken({ ...base, percent: '1.5', newRate: 'BANK_DISCOUNT' })).toBe(
      '{var: BANK_DISCOUNT = 1.5}{=YOUR_PRICE * (100 - BANK_DISCOUNT) / 100}',
    );
  });

  it('reuses a rate the snippet already has', () => {
    expect(buildPriceAdjustToken({ ...base, adjustment: 'percentOf', percentSource: 'rate', rate: 'BANK_DISCOUNT' })).toBe(
      '{=YOUR_PRICE * BANK_DISCOUNT / 100}',
    );
  });

  it('writes the gap to another price, and the saving in % behind a guard', () => {
    // Your price first, the original second: the saving is original minus yours.
    expect(buildPriceAdjustToken({ ...base, adjustment: 'minusPrice' })).toBe('{=LIST_PRICE - YOUR_PRICE}');
    expect(buildPriceAdjustToken({ ...base, adjustment: 'savingPercent', decimals: 0 })).toBe(
      '{if: LIST_PRICE > 0}{=round((LIST_PRICE - YOUR_PRICE) / LIST_PRICE * 100)}%{endif}',
    );
  });

  it('names every input a change needs, so the Price line window can label it', () => {
    for (const spec of PRICE_ADJUSTMENTS) {
      expect(spec.label.length).toBeGreaterThan(0);
      expect(spec.hint.length).toBeGreaterThan(0);
      if (spec.needsPercent) expect(spec.percentLabel, `${spec.id} needs a percentLabel`).toBeTruthy();
      if (spec.needsOther) expect(spec.otherLabel, `${spec.id} needs an otherLabel`).toBeTruthy();
    }
  });

  it('writes no guard of its own inside a condition, since blocks cannot nest', () => {
    expect(insideCondition('{if: LIST_PRICE > 0}You save (-')).toBe(true);
    expect(insideCondition('{if: A > 0}x{endif} then ')).toBe(false);
    const saving = buildPriceAdjustToken({
      ...base, adjustment: 'savingPercent', decimals: 0, inCondition: true,
    });
    expect(saving).toBe('{=round((LIST_PRICE - YOUR_PRICE) / LIST_PRICE * 100)}%');
    const line = `{if: LIST_PRICE > 0}You save (-${saving}){endif}END`;
    expect(engine.resolveBody(line, { LIST_PRICE: '150', YOUR_PRICE: '100' })).toBe('You save (-33%)END');
    // The nested version printed a stray ")" here.
    expect(engine.resolveBody(line, { LIST_PRICE: '0', YOUR_PRICE: '100' })).toBe('END');
    expect(buildFormulaToken({ operation: 'percentChange', names: ['A', 'B'], decimals: 2, inCondition: true })).toBe(
      '{formtext: name=A; type=number; label=Percent change: from} → ' +
        '{formtext: name=B; type=number; label=Percent change: to} = {=(B - A) / A * 100}%',
    );
  });

  it('refuses a change it cannot write', () => {
    expect(isValidPriceAdjust({ ...base, percent: '' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, percent: 'abc' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, percent: '0' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, percent: '120' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, adjustment: 'plusPercent', percent: '120' })).toBe(true);
    expect(isValidPriceAdjust({ ...base, percent: '5', newRate: '9X' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, percentSource: 'rate', rate: '' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, adjustment: 'minusPrice', other: 'YOUR_PRICE' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, adjustment: 'minusPrice', other: '' })).toBe(false);
    expect(isValidPriceAdjust({ ...base, price: '', percent: '5' })).toBe(false);
  });

  it('finds the rates a body sets, first setting of each name', () => {
    expect(ratesInBody('{var: A = 1.5}x{var: B = 3}{var: A = 9}{var: C = X + 1}')).toEqual([
      { name: 'A', value: '1.5' },
      { name: 'B', value: '3' },
    ]);
    expect(freeName('DISCOUNT', ['PRICE'])).toBe('DISCOUNT');
    expect(freeName('DISCOUNT', ['discount', 'DISCOUNT_2'])).toBe('DISCOUNT_3');
  });

  it('offers number boxes only, never text boxes, menus or dates', () => {
    expect(priceFieldNames([
      { key: 'NOTE', type: 'text' },
      { key: 'WHEN', type: 'date' },
      { key: 'PRICE', type: 'number' },
      { key: 'PLAN', type: 'dd' },
      { key: 'OTHER_PRICE', type: 'number' },
    ])).toEqual(['PRICE', 'OTHER_PRICE']);
  });

  it('each change gives the answer its hint promises', () => {
    const at = (cfg: Partial<PriceAdjustConfig>, vals: Record<string, string>) =>
      engine.resolveBody(buildPriceAdjustToken({ ...base, ...cfg }), { ...vals });
    expect(at({ percent: '1.5' }, { YOUR_PRICE: '100' })).toBe('98.5');
    expect(at({ adjustment: 'plusPercent', percent: '3' }, { YOUR_PRICE: '100' })).toBe('103');
    expect(at({ adjustment: 'percentOf', percent: '30' }, { YOUR_PRICE: '100' })).toBe('30');
    expect(at({ percent: '1.5', newRate: 'R' }, { YOUR_PRICE: '100' })).toBe('98.5');
    expect(at({ adjustment: 'minusPrice' }, { YOUR_PRICE: '100', LIST_PRICE: '150' })).toBe('50');
    expect(at({ adjustment: 'savingPercent', decimals: 0 }, { YOUR_PRICE: '100', LIST_PRICE: '150' })).toBe('33%');
    // No original price, no percentage: nothing prints rather than a stray %.
    expect(at({ adjustment: 'savingPercent', decimals: 0 }, { YOUR_PRICE: '100', LIST_PRICE: '' })).toBe('');
  });

  it('measures a saving against the original price: 100 against 200 is 50%, not -100%', () => {
    // The Carla snippet: the difference and the percentage, both from the same two boxes.
    const cfg = { ...base, price: 'PRICE', other: 'OTHER_PRICE' };
    const line =
      buildPriceAdjustToken({ ...cfg, adjustment: 'minusPrice' }) + ' ' +
      buildPriceAdjustToken({ ...cfg, adjustment: 'savingPercent', decimals: 0 });
    expect(engine.resolveBody(line, { PRICE: '100', OTHER_PRICE: '200' })).toBe('100 50%');
    // A price above the original is a negative saving, which stays visible.
    expect(engine.resolveBody(line, { PRICE: '200', OTHER_PRICE: '100' })).toBe('-100 -100%');
  });

  // The quote that found the bug: two link boxes above one number box. The
  // list offered the links as prices, so "Original price" opened on a link and
  // the saving divided by a URL.
  const linkQuote =
    'Request: {formtext: name=linkpreventivo}\n' +
    'Portfolio: {formtext: name=linkportfolio}\n' +
    'Date: {formdate: name=DATE_1; format=DD/MM/YYYY}\n' +
    'Plan: {formmenu: A,B; name=Plan; default=A}\n' +
    '{formtext: name=price; type=number}\n';
  const links = {
    linkpreventivo: 'https://example.com/quote/48213',
    linkportfolio: 'https://example.com/portfolio/7',
  };
  // What the Price line inserts for a saving when the original needs a box.
  const originalBox = buildFormNumberToken({
    name: 'OTHER_PRICE', format: 'plain', currency: 'EUR', default: '',
    label: getPriceAdjustment('savingPercent').otherLabel,
  });

  it('never offers a link box as a price, so Original price starts on a new box', () => {
    const fields = fillFormApi.fillForm(linkQuote, {}, {}).fields;
    expect(fields.map((f) => f.key)).toEqual(expect.arrayContaining(['linkpreventivo', 'linkportfolio', 'price']));
    // Your price takes the one number box. Nothing is left for the original,
    // so the window adds a box for it instead of wiring in a link.
    expect(priceFieldNames(fields)).toEqual(['price']);
    const withOriginal = fillFormApi.fillForm(`${linkQuote}${originalBox}`, {}, {}).fields;
    expect(priceFieldNames(withOriginal)).toEqual(['price', 'OTHER_PRICE']);
    // The fill window names the new box, so 200 is not typed into Your price.
    expect(engine.buildFormFieldCfg(originalBox).OTHER_PRICE?.label).toBe('Original price');
  });

  it('prints exactly 50% for 100 against 200, with links typed in the boxes beside it', () => {
    const line = (decimals: FormulaDecimals) =>
      buildPriceAdjustToken({ ...base, adjustment: 'savingPercent', price: 'price', other: 'OTHER_PRICE', decimals });
    const vals = { ...links, price: '100', OTHER_PRICE: '200' };
    for (const decimals of [0, 1, 2] as FormulaDecimals[]) {
      const out = engine.resolveBody(`${linkQuote}${originalBox}\nSaving: ${line(decimals)}`, vals);
      expect(out.split('\n').pop(), `${decimals} decimals`).toBe('Saving: 50%');
    }
    // The line the old list wired, against the link: a URL is no price, so nothing prints.
    const wired = buildPriceAdjustToken({ ...base, adjustment: 'savingPercent', price: 'price', other: 'linkpreventivo', decimals: 0 });
    expect(engine.resolveBody(wired, { ...links, price: '100' })).toBe('');
  });

  it('gives the two price choices the same labels, so the order is never a guess', () => {
    for (const id of ['minusPrice', 'savingPercent'] as const) {
      const spec = PRICE_ADJUSTMENTS.find((a) => a.id === id)!;
      expect(spec.priceLabel).toBe('Your price');
      expect(spec.otherLabel).toBe('Original price');
      // The example needs the original above the price, or it would print a negative saving.
      expect(Number(spec.sample?.other)).toBeGreaterThan(Number(spec.sample?.price));
    }
  });

  // Every row of a real quote, built with the button alone: the discount is
  // saved once as a rate and two lines read it.
  const price = buildFormNumberToken({ name: 'YOUR_PRICE', format: 'plain', currency: 'EUR', default: '' });
  const list = buildFormNumberToken({ name: 'LIST_PRICE', format: 'plain', currency: 'EUR', default: '' });
  const adj = (cfg: Partial<PriceAdjustConfig>) => buildPriceAdjustToken({ ...base, ...cfg });
  const quote = (rateLine: string) =>
    `Your price: ${price}€\n` +
    `Bank transfer: ${rateLine}€\n` +
    `Pay by transfer and save ${adj({ adjustment: 'minusPrice' })}€ + ` +
    `${adj({ adjustment: 'percentOf', percentSource: 'rate', rate: 'BANK_DISCOUNT' })}€\n` +
    `List price: ${list}€\n` +
    `You save: ${adj({ adjustment: 'minusPrice' })}€ ` +
    `(-${adj({ adjustment: 'savingPercent', decimals: 0 })})`;

  it('builds every row of a quote from two typed prices and one rate', () => {
    const body = quote(adj({ percent: '1.5', newRate: 'BANK_DISCOUNT' }));
    expect(engine.resolveBody(body, { YOUR_PRICE: '100', LIST_PRICE: '150' })).toBe(
      'Your price: 100€\nBank transfer: 98.5€\nPay by transfer and save 50€ + 1.5€\n' +
      'List price: 150€\nYou save: 50€ (-33%)',
    );
  });

  it('changing the rate once changes every line that reads it', () => {
    const body = quote(adj({ percent: '1.5', newRate: 'BANK_DISCOUNT' })).replace(
      '{var: BANK_DISCOUNT = 1.5}',
      '{var: BANK_DISCOUNT = 2}',
    );
    expect(engine.resolveBody(body, { YOUR_PRICE: '100', LIST_PRICE: '150' })).toBe(
      'Your price: 100€\nBank transfer: 98€\nPay by transfer and save 50€ + 2€\n' +
      'List price: 150€\nYou save: 50€ (-33%)',
    );
  });
});

describe('formulaToken: formulas already in a body', () => {
  const remove = (body: string, index: number) => {
    const f = formulasInBody(body)[index]!;
    return body.slice(0, f.removeStart) + body.slice(f.removeEnd);
  };

  const quote =
    '**★ Your Price:** {formtext: name=YOUR_PRICE; type=number}€\n' +
    '- Bank Transfer: {var: BANK_DISCOUNT = 1.5}{=YOUR_PRICE * (100 - BANK_DISCOUNT) / 100}€\n' +
    '{if: OTA_PRICE > 0}[save {=OTA_PRICE - YOUR_PRICE}€ + {=YOUR_PRICE * BANK_DISCOUNT / 100}€ = ' +
    '{=OTA_PRICE - YOUR_PRICE + round(YOUR_PRICE * BANK_DISCOUNT / 100)}€ total]\n{endif}' +
    '**Original Price:** {formtext: name=OTA_PRICE; type=number}€\n' +
    '{if: OTA_PRICE > 0}✓ You save: {=OTA_PRICE - YOUR_PRICE}€ (-{=round((OTA_PRICE - YOUR_PRICE) / OTA_PRICE * 100)}%){endif}';

  it('lists every formula in a quote, in plain words, with the line it sits on', () => {
    expect(formulasInBody(quote).map((f) => [f.context, f.description])).toEqual([
      ['- Bank Transfer:', 'YOUR_PRICE minus BANK_DISCOUNT (1.5%)'],
      ['[save', 'OTA_PRICE minus YOUR_PRICE'],
      ['[save € +', 'BANK_DISCOUNT (1.5%) of YOUR_PRICE'],
      ['[save € + € =', 'Formula: OTA_PRICE - YOUR_PRICE + round(YOUR_PRICE * BANK_DISCOUNT / 100)'],
      ['✓ You save:', 'OTA_PRICE minus YOUR_PRICE'],
      ['✓ You save: € (-', 'Saving in %: YOUR_PRICE against OTA_PRICE, whole number'],
    ]);
  });

  it('keeps a rate other lines still read when its own line is removed', () => {
    const after = remove(quote, 0);
    expect(after).toContain('- Bank Transfer: {var: BANK_DISCOUNT = 1.5}€');
    expect(engine.resolveBody(after, { YOUR_PRICE: '100', OTA_PRICE: '150' })).toContain('[save 50€ + 1.5€ = 52€ total]');
  });

  it('removes a rate with its line when nothing else reads it', () => {
    const body = 'Price: {formtext: name=P; type=number}\nCard: {var: MARKUP = 3}{=P * (100 + MARKUP) / 100}€';
    expect(remove(body, 0)).toBe('Price: {formtext: name=P; type=number}\nCard: €');
  });

  it('removes the saving in % with its guard and its % sign', () => {
    const body = 'Old: {formtext: name=A; type=number}\nNew: {formtext: name=B; type=number}\nSave {if: A > 0}{=round((A - B) / A * 100)}%{endif}!';
    expect(remove(body, 0)).toBe('Old: {formtext: name=A; type=number}\nNew: {formtext: name=B; type=number}\nSave !');
  });

  it('removes a New numbers block whole: its boxes, its working and its answer', () => {
    const block = buildFormulaToken({ operation: 'subtract', names: ['NUM_1', 'NUM_2'], decimals: 2 });
    const body = `Total: ${block}\nThanks`;
    expect(formulasInBody(body)[0]?.description).toBe('NUM_1 minus NUM_2');
    expect(remove(body, 0)).toBe('Total: \nThanks');
  });

  it('leaves the boxes of a block when another formula still reads them', () => {
    const block = buildFormulaToken({ operation: 'add', names: ['NUM_1', 'NUM_2'], decimals: 2 });
    const body = `${block}\nDouble: {=NUM_1 * 2}`;
    expect(remove(body, 0)).toBe(
      '{formtext: name=NUM_1; type=number; label=Add: first number} + ' +
        '{formtext: name=NUM_2; type=number; label=Add: second number} = \nDouble: {=NUM_1 * 2}',
    );
  });

  it('describes every operation the builder writes', () => {
    const d = (op: FormulaOperation, decimals: FormulaDecimals = 2) =>
      formulasInBody(buildFormulaToken({ operation: op, names: ['A', 'B'], decimals }))[0]?.description;
    expect(d('add')).toBe('Add A, B');
    expect(d('subtract')).toBe('A minus B');
    expect(d('multiply')).toBe('Multiply A, B');
    expect(d('divide')).toBe('Divide A by B');
    expect(d('divide', 0)).toBe('Divide A by B, whole number');
    expect(d('divide', 1)).toBe('Divide A by B, 1 decimal');
    expect(d('average')).toBe('Average of A, B');
    expect(d('percentOf')).toBe('B% of A');
    expect(d('percentChange')).toBe('Percent change from A to B');
    expect(describeFormula('P * (100 - 1.5) / 100')).toBe('P minus 1.5%');
    expect(describeFormula('P * (100 + 3) / 100')).toBe('P plus 3%');
    expect(describeFormula('P * 30 / 100')).toBe('30% of P');
  });

  it('finds nothing in a body without formulas', () => {
    expect(formulasInBody('Hello {formtext: name=A; type=number}')).toEqual([]);
  });

  // Edit swaps only the formula's own text, so the guard, the rate and the % stay.
  const edit = (body: string, index: number, text: string) => {
    const e = formulasInBody(body)[index]!.expression!;
    return body.slice(0, e.start) + text + body.slice(e.end);
  };

  it('offers each formula text for editing, without the spaces around it', () => {
    expect(formulasInBody('Nights: {= datespan(A,B,"between") } nights').map((f) => f.expression?.text)).toEqual([
      'datespan(A,B,"between")',
    ]);
    expect(formulasInBody(quote).map((f) => f.expression?.text)).toEqual([
      'YOUR_PRICE * (100 - BANK_DISCOUNT) / 100',
      'OTA_PRICE - YOUR_PRICE',
      'YOUR_PRICE * BANK_DISCOUNT / 100',
      'OTA_PRICE - YOUR_PRICE + round(YOUR_PRICE * BANK_DISCOUNT / 100)',
      'OTA_PRICE - YOUR_PRICE',
      'round((OTA_PRICE - YOUR_PRICE) / OTA_PRICE * 100)',
    ]);
  });

  it('changes only the formula text, keeping its spaces, guard, rate and % sign', () => {
    expect(edit('Nights: {= datespan(A,B,"between") } nights', 0, 'datespan(A,B,"inclusive")')).toBe(
      'Nights: {= datespan(A,B,"inclusive") } nights',
    );
    const card = 'Card: {var: MARKUP = 3}{=P * (100 + MARKUP) / 100}€';
    expect(edit(card, 0, 'round(P * (100 + MARKUP) / 100)')).toBe(
      'Card: {var: MARKUP = 3}{=round(P * (100 + MARKUP) / 100)}€',
    );
    const saving = 'Save {if: A > 0}{=round((A - B) / A * 100)}%{endif}!';
    const after = edit(saving, 0, 'round((A - B) / A * 1000) / 10');
    expect(after).toBe('Save {if: A > 0}{=round((A - B) / A * 1000) / 10}%{endif}!');
    expect(engine.resolveBody(after, { A: '150', B: '100' })).toBe('Save 33.3%!');
  });

  it('leaves an interest block out of editing: its answers only make sense together', () => {
    const block = buildInterestToken({ kind: 'simple', names: ['PRINCIPAL', 'RATE', 'YEARS'], decimals: 2 });
    expect(formulasInBody(block)[0]?.expression).toBeUndefined();
  });

  it('refuses an edited formula that would break the snippet', () => {
    expect(formulaTextError('YOUR_PRICE * 2')).toBe('');
    expect(formulaTextError('   ')).toBe('Type a formula, or use Remove to take it out.');
    expect(formulaTextError('A + {B}')).toBe('This cannot hold { or }.');
    expect(formulaTextError('round((A - B) / A * 100')).toBe('Every ( needs a ) to close it.');
    expect(formulaTextError('A - B)')).toBe('Every ( needs a ) to close it.');
  });
});

describe('formulaToken: simple and compound interest', () => {
  const SIMPLE = ['PRINCIPAL', 'RATE', 'YEARS'];
  const COMPOUND = ['PRINCIPAL', 'RATE', 'YEARS', 'PER_YEAR'];
  const simple = (decimals: FormulaDecimals = 2) => buildInterestToken({ kind: 'simple', names: SIMPLE, decimals });
  const compound = (decimals: FormulaDecimals = 2) => buildInterestToken({ kind: 'compound', names: COMPOUND, decimals });
  const vals = (p: string, r: string, t: string, n = '12') => ({ PRINCIPAL: p, RATE: r, YEARS: t, PER_YEAR: n });

  it('writes the boxes, the working and the guarded answers', () => {
    expect(simple()).toBe(
      '{formtext: name=PRINCIPAL; type=number; label=Simple interest: principal} × ' +
        '{formtext: name=RATE; type=number; label=Simple interest: rate % a year}% × ' +
        '{formtext: name=YEARS; type=number; label=Simple interest: years} = ' +
        '{if: min(PRINCIPAL, RATE, YEARS) > 0}{=PRINCIPAL * RATE / 100 * YEARS} ' +
        '({PRINCIPAL} + {=PRINCIPAL * RATE / 100 * YEARS} = {=PRINCIPAL + PRINCIPAL * RATE / 100 * YEARS}){endif}',
    );
    expect(compound()).toBe(
      '{formtext: name=PRINCIPAL; type=number; label=Compound interest: principal} × (1 + ' +
        '{formtext: name=RATE; type=number; label=Compound interest: rate % a year}% / ' +
        '{formtext: name=PER_YEAR; type=number; default=12; label=Compound interest: times a year})^({PER_YEAR} × ' +
        '{formtext: name=YEARS; type=number; label=Compound interest: years}) = ' +
        '{if: min(PRINCIPAL, RATE, YEARS, PER_YEAR) > 0}{=PRINCIPAL * pow(1 + RATE / 100 / PER_YEAR, PER_YEAR * YEARS)} ' +
        '(+{=PRINCIPAL * pow(1 + RATE / 100 / PER_YEAR, PER_YEAR * YEARS) - PRINCIPAL}){endif}',
    );
  });

  it('prints the working, the interest and the total', () => {
    expect(engine.resolveBody(simple(), vals('1000', '5', '3'))).toBe('1000 × 5% × 3 = 150 (1000 + 150 = 1150)');
    expect(engine.resolveBody(simple(), vals('2500', '3.5', '2'))).toBe('2500 × 3.5% × 2 = 175 (2500 + 175 = 2675)');
  });

  it('prints the working, the final amount and the interest earned', () => {
    expect(engine.resolveBody(compound(), vals('1000', '5', '3'))).toBe(
      '1000 × (1 + 5% / 12)^(12 × 3) = 1161.47 (+161.47)',
    );
    expect(engine.resolveBody(compound(), vals('1000', '5', '3', '1'))).toBe(
      '1000 × (1 + 5% / 1)^(1 × 3) = 1157.63 (+157.63)',
    );
  });

  it('prints no answer for an empty, zero or negative box', () => {
    expect(engine.resolveBody(simple(), vals('1000', '', '3'))).toBe('1000 × % × 3 = ');
    expect(engine.resolveBody(simple(), vals('1000', '5', '0'))).toBe('1000 × 5% × 0 = ');
    expect(engine.resolveBody(simple(), vals('-1000', '5', '3'))).toBe('-1000 × 5% × 3 = ');
    // An empty times a year would divide by 0.
    expect(engine.resolveBody(compound(), vals('1000', '5', '3', ''))).toBe('1000 × (1 + 5% / )^( × 3) = ');
  });

  it('keeps the decimals asked for, with the one-argument round() only', () => {
    expect(simple(0)).toContain('{=round(PRINCIPAL * RATE / 100 * YEARS)}');
    expect(engine.resolveBody(compound(0), vals('1000', '5', '3'))).toBe(
      '1000 × (1 + 5% / 12)^(12 × 3) = 1161 (+161)',
    );
    expect(engine.resolveBody(compound(1), vals('1000', '5', '3'))).toBe(
      '1000 × (1 + 5% / 12)^(12 × 3) = 1161.5 (+161.5)',
    );
    for (const token of [simple(0), simple(1), compound(0), compound(1)]) {
      expect(token).not.toMatch(/round\([^()]*(\([^()]*\)[^()]*)*,/);
    }
  });

  it('simple interest needs no pow(), which older extensions do not read', () => {
    for (const d of [0, 1, 2] as FormulaDecimals[]) {
      expect(simple(d)).not.toMatch(/pow\(/);
      expect(compound(d)).toMatch(/pow\(/);
    }
  });

  it('writes no guard of its own inside a condition', () => {
    const inside = buildInterestToken({ kind: 'simple', names: SIMPLE, decimals: 2, inCondition: true });
    expect(inside).not.toContain('{if:');
    expect(inside).not.toContain('{endif}');
  });

  it('fills in as number boxes, named after the calculation, times a year starting on 12', () => {
    const cfg = engine.buildFormFieldCfg(compound()) as Record<string, { type: string; label?: string; default?: string }>;
    expect(Object.keys(cfg)).toEqual(['PRINCIPAL', 'RATE', 'PER_YEAR', 'YEARS']);
    for (const name of COMPOUND) expect(cfg[name]?.type).toBe('number');
    expect(cfg.PER_YEAR).toMatchObject({ default: '12', label: 'Compound interest: times a year' });
    expect(cfg.YEARS?.label).toBe('Compound interest: years');
    // The shared decider every fill surface draws from sees the same four boxes.
    expect(fillFormApi.fillForm(simple(), {}, {}).fields.map((f) => [f.key, f.type])).toEqual([
      ['PRINCIPAL', 'number'],
      ['RATE', 'number'],
      ['YEARS', 'number'],
    ]);
  });

  it('hands out names the body does not use yet', () => {
    expect(interestNames('', 'compound')).toEqual(COMPOUND);
    expect(interestNames('{formtext: name=PRINCIPAL; type=number} {=RATE * 2}', 'simple')).toEqual([
      'PRINCIPAL_2',
      'RATE_2',
      'YEARS',
    ]);
    // A word in the text is not a name.
    expect(interestNames('The principal rate for years', 'simple')).toEqual(SIMPLE);
  });

  it('refuses the wrong number of boxes, bad names and repeats', () => {
    expect(isValidInterest({ kind: 'simple', names: SIMPLE, decimals: 2 })).toBe(true);
    expect(isValidInterest({ kind: 'compound', names: SIMPLE, decimals: 2 })).toBe(false);
    expect(isValidInterest({ kind: 'simple', names: ['A', '1B', 'C'], decimals: 2 })).toBe(false);
    expect(isValidInterest({ kind: 'simple', names: ['A', 'a', 'C'], decimals: 2 })).toBe(false);
    expect(INTEREST_SPECS.compound.roles).toHaveLength(COMPOUND.length);
  });

  describe('in the formula list', () => {
    const remove = (body: string, index: number) => {
      const f = formulasInBody(body)[index]!;
      return body.slice(0, f.removeStart) + body.slice(f.removeEnd);
    };

    it('lists each block as one formula, in body order among the others', () => {
      const calc = buildFormulaToken({ operation: 'add', names: ['NUM_1', 'NUM_2'], decimals: 2 });
      const body = `Loan: ${simple()}\nSum: ${calc}\nSavings: ${buildInterestToken({
        kind: 'compound', names: ['P2', 'R2', 'T2', 'N2'], decimals: 2,
      })}`;
      expect(formulasInBody(body).map((f) => [f.context, f.description])).toEqual([
        ['Loan:', 'Simple interest: PRINCIPAL at RATE% for YEARS'],
        ['Sum:', 'Add NUM_1, NUM_2'],
        ['Savings:', 'Compound interest: P2 at R2% for T2, N2 times a year'],
      ]);
    });

    it('shows no line for two blocks side by side with no words around them', () => {
      const body = `${compound()}${buildInterestToken({ kind: 'simple', names: ['P2', 'R2', 'T2'], decimals: 2 })}`;
      expect(formulasInBody(body).map((f) => f.context)).toEqual(['', '']);
    });

    it('removes a block whole: its boxes, its working, its guard and its answers', () => {
      expect(remove(`Loan: ${simple()}\nThanks`, 0)).toBe('Loan: \nThanks');
      expect(remove(`Savings: ${compound(0)}\nThanks`, 0)).toBe('Savings: \nThanks');
    });

    it('keeps the boxes when another formula still reads one of them', () => {
      const body = `${simple()}\nMonthly: {=PRINCIPAL / 12}`;
      const after = remove(body, 0);
      expect(after).toBe(`${simple().slice(0, simple().indexOf(' = ') + 3)}\nMonthly: {=PRINCIPAL / 12}`);
      expect(formulasInBody(after).map((f) => f.description)).toEqual(['Formula: PRINCIPAL / 12']);
    });

    it('leaves the condition around a block written inside one', () => {
      const inside = buildInterestToken({ kind: 'simple', names: SIMPLE, decimals: 2, inCondition: true });
      const body = `{if: SHOW > 0}${inside}{endif}`;
      expect(formulasInBody(body)).toHaveLength(1);
      expect(remove(body, 0)).toBe('{if: SHOW > 0}{endif}');
    });
  });
});

describe('formulaToken: present value of equal payments', () => {
  const NAMES = ['PAYMENT', 'RATE', 'PERIODS'];
  const value = (decimals: FormulaDecimals = 2) => buildInterestToken({ kind: 'annuity', names: NAMES, decimals });
  const vals = (c: string, i: string, n: string) => ({ PAYMENT: c, RATE: i, PERIODS: n });
  const FORMULA = 'PAYMENT * (1 - pow(1 + RATE / 100, -PERIODS)) / (RATE / 100)';

  it('writes the boxes, the working and the guarded answer', () => {
    expect(value()).toBe(
      '{formtext: name=PAYMENT; type=number; label=Present value: payment} × (1 - (1 + ' +
        '{formtext: name=RATE; type=number; label=Present value: rate % a period}%)^-' +
        '{formtext: name=PERIODS; type=number; label=Present value: periods}) / {RATE}% = ' +
        `{if: min(PAYMENT, RATE, PERIODS) > 0}{=${FORMULA}}{endif}`,
    );
  });

  it('works out C × (1 - (1 + i)^-n) / i, against values from annuity tables', () => {
    // 7.7217 at 5% for 10 periods, 11.4699 at 6% for 20, 2.7232 at 5% for 3.
    expect(engine.resolveBody(value(), vals('100', '5', '10'))).toBe('100 × (1 - (1 + 5%)^-10) / 5% = 772.17');
    expect(engine.resolveBody(value(), vals('500', '6', '20'))).toBe('500 × (1 - (1 + 6%)^-20) / 6% = 5734.96');
    expect(engine.resolveBody(value(), vals('1000', '5', '3'))).toBe('1000 × (1 - (1 + 5%)^-3) / 5% = 2723.25');
    // A rate below 1% and a rate with decimals, as monthly payments have.
    expect(engine.evalFormula(FORMULA, vals('250', '0.5', '36'))).toBe(8217.75);
    expect(engine.evalFormula(FORMULA, vals('1200', '3.5', '15'))).toBe(13820.89);
    // One payment a period from now is that payment, discounted once.
    expect(engine.evalFormula(FORMULA, vals('100', '5', '1'))).toBe(95.24);
  });

  it('reads the numbers the way they are typed, with either decimal mark', () => {
    expect(engine.evalFormula(FORMULA, vals('1.200', '3,5', '15'))).toBe(13820.89);
  });

  it('prints no answer for an empty, zero or negative box', () => {
    expect(engine.resolveBody(value(), vals('100', '', '10'))).toBe('100 × (1 - (1 + %)^-10) / % = ');
    expect(engine.resolveBody(value(), vals('100', '0', '10'))).toBe('100 × (1 - (1 + 0%)^-10) / 0% = ');
    expect(engine.resolveBody(value(), vals('100', '-5', '10'))).toBe('100 × (1 - (1 + -5%)^-10) / -5% = ');
    expect(engine.resolveBody(value(), vals('', '5', '10'))).toBe(' × (1 - (1 + 5%)^-10) / 5% = ');
    expect(engine.resolveBody(value(), vals('100', '5', '0'))).toBe('100 × (1 - (1 + 5%)^-0) / 5% = ');
  });

  it('never prints a broken number, even with no guard around it', () => {
    // A rate of 0 divides by 0, and a box that holds words is not a number.
    expect(engine.evalFormula(FORMULA, vals('100', '0', '10'))).toBeNull();
    expect(engine.evalFormula(FORMULA, vals('100', 'five', '10'))).toBeNull();
    const inside = buildInterestToken({ kind: 'annuity', names: NAMES, decimals: 2, inCondition: true });
    expect(inside).not.toContain('{if:');
    expect(engine.resolveBody(inside, vals('100', '0', '10'))).toBe('100 × (1 - (1 + 0%)^-10) / 0% = ');
  });

  it('keeps the decimals asked for, with the one-argument round() only', () => {
    expect(engine.resolveBody(value(0), vals('100', '5', '10'))).toBe('100 × (1 - (1 + 5%)^-10) / 5% = 772');
    expect(engine.resolveBody(value(1), vals('100', '5', '10'))).toBe('100 × (1 - (1 + 5%)^-10) / 5% = 772.2');
    for (const token of [value(0), value(1)]) {
      expect(token).not.toMatch(/round\([^()]*(\([^()]*\)[^()]*)*,/);
    }
  });

  it('fills in as three number boxes, named after the calculation', () => {
    expect(fillFormApi.fillForm(value(), {}, {}).fields.map((f) => [f.key, f.type])).toEqual([
      ['PAYMENT', 'number'],
      ['RATE', 'number'],
      ['PERIODS', 'number'],
    ]);
    const cfg = engine.buildFormFieldCfg(value()) as Record<string, { type: string; label?: string }>;
    expect(cfg.RATE?.label).toBe('Present value: rate % a period');
  });

  it('hands out names the body does not use yet, and refuses bad ones', () => {
    expect(interestNames('', 'annuity')).toEqual(NAMES);
    expect(interestNames(buildInterestToken({ kind: 'simple', names: ['PRINCIPAL', 'RATE', 'YEARS'], decimals: 2 }), 'annuity')).toEqual([
      'PAYMENT',
      'RATE_2',
      'PERIODS',
    ]);
    expect(isValidInterest({ kind: 'annuity', names: NAMES, decimals: 2 })).toBe(true);
    expect(isValidInterest({ kind: 'annuity', names: ['PAYMENT', 'RATE'], decimals: 2 })).toBe(false);
    expect(isValidInterest({ kind: 'annuity', names: ['A', 'a', 'C'], decimals: 2 })).toBe(false);
    expect(INTEREST_SPECS.annuity.roles).toHaveLength(NAMES.length);
  });

  describe('in the formula list', () => {
    const remove = (body: string, index: number) => {
      const f = formulasInBody(body)[index]!;
      return body.slice(0, f.removeStart) + body.slice(f.removeEnd);
    };

    it('lists the block as one formula, with no Edit, beside the others', () => {
      const simple = buildInterestToken({ kind: 'simple', names: ['PRINCIPAL', 'R2', 'YEARS'], decimals: 2 });
      const body = `Worth today: ${value()}\nLoan: ${simple}`;
      const list = formulasInBody(body);
      expect(list.map((f) => [f.context, f.description])).toEqual([
        ['Worth today:', 'Present value: PAYMENT at RATE% for PERIODS'],
        ['Loan:', 'Simple interest: PRINCIPAL at R2% for YEARS'],
      ]);
      expect(list[0]?.expression).toBeUndefined();
    });

    it('removes the block whole, and putting the text back undoes it', () => {
      const body = `Worth today: ${value(0)}\nThanks`;
      const f = formulasInBody(body)[0]!;
      const removed = body.slice(f.removeStart, f.removeEnd);
      const after = remove(body, 0);
      expect(after).toBe('Worth today: \nThanks');
      expect(after.slice(0, f.removeStart) + removed + after.slice(f.removeStart)).toBe(body);
    });

    it('keeps the boxes when another formula still reads one of them', () => {
      const body = `${value()}\nPaid in all: {=PAYMENT * PERIODS}`;
      const after = remove(body, 0);
      expect(after).toBe(`${value().slice(0, value().indexOf(' = ') + 3)}\nPaid in all: {=PAYMENT * PERIODS}`);
      expect(formulasInBody(after).map((f) => f.description)).toEqual(['Multiply PAYMENT, PERIODS']);
    });

    it('leaves the condition around a block written inside one', () => {
      const inside = buildInterestToken({ kind: 'annuity', names: NAMES, decimals: 2, inCondition: true });
      const body = `{if: SHOW > 0}${inside}{endif}`;
      expect(formulasInBody(body)).toHaveLength(1);
      expect(remove(body, 0)).toBe('{if: SHOW > 0}{endif}');
    });
  });
});

describe('formulaToken: geometric progression', () => {
  const NAMES = ['PAYMENT', 'RATE', 'PERIODS', 'GROWTH'];
  const token = (decimals: FormulaDecimals = 2) => buildInterestToken({ kind: 'geometric', names: NAMES, decimals });
  const vals = (c: string, i: string, n: string, g: string) => ({ PAYMENT: c, RATE: i, PERIODS: n, GROWTH: g });
  const printed = (v: Record<string, string>) => engine.resolveBody(token(), v).split(' = ')[1];
  const M = PROGRESSION_MESSAGES;

  it('starts with the four number boxes and the working', () => {
    expect(token().startsWith(
      '{formtext: name=PAYMENT; type=number; label=Geometric progression: payment} × (1 - (1 + ' +
        '{formtext: name=RATE; type=number; label=Geometric progression: rate % a period}%)^-' +
        '{formtext: name=PERIODS; type=number; label=Geometric progression: periods} × (1 + ' +
        '{formtext: name=GROWTH; type=number; label=Geometric progression: growth % a period}%)^{PERIODS}) / ' +
        '({RATE}% - {GROWTH}%) = {if: PAYMENT = ""}',
    )).toBe(true);
  });

  it('works out C × (1 - q^n × (1 + i)^-n) / (1 + i - q) from percentages', () => {
    // Summing the payments one by one: 100 × 1.03^(k-1) / 1.05^k for k = 1..10.
    let sum = 0;
    for (let k = 1; k <= 10; k += 1) sum += (100 * 1.03 ** (k - 1)) / 1.05 ** k;
    expect(printed(vals('100', '5', '10', '3'))).toBe(String(Math.round(sum * 100) / 100));
    expect(printed(vals('100', '5', '10', '3'))).toBe('874.76');
    // Growth below the rate, above it, and negative.
    expect(Number(printed(vals('250', '4', '12', '6')))).toBeCloseTo(
      Array.from({ length: 12 }, (_, k) => (250 * 1.06 ** k) / 1.04 ** (k + 1)).reduce((a, b) => a + b, 0), 1);
    expect(Number(printed(vals('100', '5', '10', '-3')))).toBeCloseTo(
      Array.from({ length: 10 }, (_, k) => (100 * 0.97 ** k) / 1.05 ** (k + 1)).reduce((a, b) => a + b, 0), 1);
  });

  it('with no growth, gives the present value of equal payments', () => {
    expect(printed(vals('100', '5', '10', '0'))).toBe('772.17');
  });

  it('switches to C × n / (1 + i) when 1 + i = q, with no division by 0', () => {
    expect(printed(vals('100', '5', '10', '5'))).toBe('952.38');
    expect(printed(vals('100', '0', '10', '0'))).toBe('1000');
    expect(printed(vals('100', '5', '10', '5.0000000001'))).toBe('952.38');
    expect(printed(vals('100', '-20', '4', '-20'))).toBe('500');
  });

  it('is continuous across the limit case', () => {
    const near = Number(printed(vals('100', '5', '10', '5.01')));
    expect(near).toBeCloseTo(952.38, 0);
  });

  it('prints a message, never NaN or Infinity, for any bad number', () => {
    expect(printed(vals('', '5', '10', '3'))).toBe(M.missing);
    expect(printed(vals('100', '', '10', '3'))).toBe(M.missing);
    expect(printed(vals('100', '5', '', '3'))).toBe(M.missing);
    expect(printed(vals('100', '5', '10', ''))).toBe(M.missing);
    expect(printed(vals('100', '5', '0', '3'))).toBe(M.periods);
    expect(printed(vals('100', '5', '-4', '3'))).toBe(M.periods);
    expect(printed(vals('100', '-100', '10', '3'))).toBe(M.rate);
    expect(printed(vals('100', '5', '10', '-100'))).toBe(M.rate);
    expect(printed(vals('100', '-250', '10', '3'))).toBe(M.rate);
    expect(printed(vals('abc', '5', '10', '3'))).toBe(M.notNumber);
    expect(printed(vals('100', '5', 'ten', '3'))).toBe(M.notNumber);
    expect(printed(vals('100', 'x', '10', 'x'))).toBe(M.notNumber);
    expect(printed(vals('100', '5', '10', '€3'))).toBe(M.notNumber);
  });

  it('keeps the decimals asked for', () => {
    expect(engine.resolveBody(token(0), vals('100', '5', '10', '3')).endsWith('= 875')).toBe(true);
    expect(engine.resolveBody(token(1), vals('100', '5', '10', '3')).endsWith('= 874.8')).toBe(true);
  });

  it('cannot go inside a condition, and refuses bad names', () => {
    expect(isValidInterest({ kind: 'geometric', names: NAMES, decimals: 2 })).toBe(true);
    expect(isValidInterest({ kind: 'geometric', names: NAMES, decimals: 2, inCondition: true })).toBe(false);
    expect(isValidInterest({ kind: 'geometric', names: NAMES.slice(0, 3), decimals: 2 })).toBe(false);
    expect(isValidInterest({ kind: 'geometric', names: ['A', 'a', 'C', 'D'], decimals: 2 })).toBe(false);
    expect(INTEREST_SPECS.geometric.roles).toHaveLength(NAMES.length);
    expect(interestNames('', 'geometric')).toEqual(NAMES);
  });

  it('fills in as four number boxes', () => {
    expect(fillFormApi.fillForm(token(), {}, {}).fields.map((f) => [f.key, f.type])).toEqual(
      NAMES.map((n) => [n, 'number']),
    );
  });

  describe('in the lists', () => {
    it('is one formula, removed whole, and put back by undo', () => {
      const body = `Worth today: ${token()}\nThanks`;
      const list = formulasInBody(body);
      expect(list.map((f) => [f.context, f.description])).toEqual([
        ['Worth today:', 'Geometric progression: PAYMENT at RATE% growing GROWTH% for PERIODS'],
      ]);
      expect(list[0]?.expression).toBeUndefined();
      const f = list[0]!;
      const removed = body.slice(f.removeStart, f.removeEnd);
      const after = body.slice(0, f.removeStart) + body.slice(f.removeEnd);
      expect(after).toBe('Worth today: \nThanks');
      expect(after.slice(0, f.removeStart) + removed + after.slice(f.removeStart)).toBe(body);
    });

    it('keeps the boxes another formula reads', () => {
      const body = `${token()}\nTotal paid: {=PAYMENT * PERIODS}`;
      const f = formulasInBody(body)[0]!;
      const after = body.slice(0, f.removeStart) + body.slice(f.removeEnd);
      expect(after).toBe(`${token().slice(0, token().indexOf(' = ') + 3)}\nTotal paid: {=PAYMENT * PERIODS}`);
    });

    it('is not offered as a show or hide rule', () => {
      expect(rulesInBody(`Hi\n${token()}`)).toEqual([]);
      expect(rulesInBody(`${token()}\n{if: A = "x"}Yes{endif}`)).toHaveLength(1);
    });

    it('sits beside the other interest blocks', () => {
      const simple = buildInterestToken({ kind: 'simple', names: ['PRINCIPAL', 'R2', 'YEARS'], decimals: 2 });
      const list = formulasInBody(`${token()}\n${simple}`);
      expect(list.map((f) => f.description)).toEqual([
        'Geometric progression: PAYMENT at RATE% growing GROWTH% for PERIODS',
        'Simple interest: PRINCIPAL at R2% for YEARS',
      ]);
    });
  });
});

describe('formulaToken: break-even point', () => {
  const NAMES = ['FIXED_COSTS', 'VARIABLE_COST', 'SELLING_PRICE'];
  const token = (decimals: FormulaDecimals = 2) => buildInterestToken({ kind: 'breakEven', names: NAMES, decimals });
  const vals = (f: string, v: string, p: string) => ({ FIXED_COSTS: f, VARIABLE_COST: v, SELLING_PRICE: p });
  const line = (v: Record<string, string>, decimals: FormulaDecimals = 2) => engine.resolveBody(token(decimals), v);
  const printed = (v: Record<string, string>, decimals: FormulaDecimals = 2) => line(v, decimals).split(' = ').slice(1).join(' = ');
  const M = BREAK_EVEN_MESSAGES;

  it('prints the working, the units and the revenue', () => {
    expect(line(vals('10000', '30', '50'))).toBe('10000 / (50 - 30) = 500 (500 × 50 = 25000)');
    expect(printed(vals('1000', '20', '50'))).toBe('33.33 (33.33 × 50 = 1666.67)');
    expect(printed(vals('1000', '20', '50'), 1)).toBe('33.3 (33.3 × 50 = 1666.7)');
  });

  it('accepts no fixed costs and no variable cost', () => {
    expect(printed(vals('0', '30', '50'))).toBe('0 (0 × 50 = 0)');
    expect(printed(vals('100', '0', '50'))).toBe('2 (2 × 50 = 100)');
  });

  it('rounds a whole number of units up, and keeps the cents of the revenue', () => {
    expect(printed(vals('1000', '20', '50'), 0)).toBe('34 (34 × 50 = 1700)');
    expect(printed(vals('100', '5', '9.99'), 0)).toBe('21 (21 × 9.99 = 209.79)');
    // Exactly 3 on paper, 3.0000000000000004 or so to a computer.
    expect(printed(vals('0.3', '0.2', '0.3'), 0)).toBe('3 (3 × 0.3 = 0.9)');
    expect(printed(vals('10000', '30', '50'), 0)).toBe('500 (500 × 50 = 25000)');
  });

  it('prints a message, never NaN or Infinity, for any bad number', () => {
    for (const d of [0, 1, 2] as const) {
      expect(printed(vals('', '30', '50'), d)).toBe(M.missing);
      expect(printed(vals('10000', '', '50'), d)).toBe(M.missing);
      expect(printed(vals('10000', '30', ''), d)).toBe(M.missing);
      expect(printed({}, d)).toBe(M.missing);
      expect(printed(vals('-1', '30', '50'), d)).toBe(M.negative);
      expect(printed(vals('10000', '-30', '50'), d)).toBe(M.negative);
      expect(printed(vals('10000', '30', '-50'), d)).toBe(M.negative);
      expect(printed(vals('10000', '50', '50'), d)).toBe(M.price);
      expect(printed(vals('10000', '60', '50'), d)).toBe(M.price);
      expect(printed(vals('0', '0', '0'), d)).toBe(M.price);
      expect(printed(vals('abc', '30', '50'), d)).toBe(M.notNumber);
      expect(printed(vals('10000', 'x', '50'), d)).toBe(M.notNumber);
      expect(printed(vals('10000', '30', 'x'), d)).toBe(M.notNumber);
    }
  });

  it('cannot go inside a condition, and refuses bad names', () => {
    expect(isValidInterest({ kind: 'breakEven', names: NAMES, decimals: 2 })).toBe(true);
    expect(isValidInterest({ kind: 'breakEven', names: NAMES, decimals: 2, inCondition: true })).toBe(false);
    expect(isValidInterest({ kind: 'breakEven', names: ['A', 'a', 'C'], decimals: 2 })).toBe(false);
    expect(interestNames('', 'breakEven')).toEqual(NAMES);
    expect(interestNames(token(), 'breakEven')).toEqual(NAMES.map((n) => `${n}_2`));
  });

  it('fills in as three number boxes', () => {
    expect(fillFormApi.fillForm(token(), {}, {}).fields.map((f) => [f.key, f.type])).toEqual([
      ['FIXED_COSTS', 'number'],
      ['SELLING_PRICE', 'number'],
      ['VARIABLE_COST', 'number'],
    ]);
  });

  it('is listed as one formula, removed whole, for every rounding', () => {
    for (const d of [0, 1, 2] as const) {
      const body = `To cover: ${token(d)}\nThanks {if: A = "x"}Yes{endif}`;
      const list = formulasInBody(body);
      expect(list.map((f) => [f.context, f.description, f.expression])).toEqual([
        ['To cover:', 'Break-even point: FIXED_COSTS at price SELLING_PRICE and cost VARIABLE_COST', undefined],
      ]);
      const f = list[0]!;
      expect(body.slice(f.removeStart, f.removeEnd)).toBe(token(d));
      expect(rulesInBody(body)).toHaveLength(1);
    }
  });

  it('keeps the boxes another formula reads', () => {
    const body = `${token()}\n{=SELLING_PRICE * 2}`;
    const f = formulasInBody(body)[0]!;
    const after = body.slice(0, f.removeStart) + body.slice(f.removeEnd);
    expect(after).toBe(`${token().slice(0, token().indexOf(' = ') + 3)}\n{=SELLING_PRICE * 2}`);
  });
});

describe('formulaToken: loan amortization', () => {
  const NAMES = ['LOAN', 'YEARS', 'RATE', 'FREQUENCY'];
  const block = () => buildInterestToken({ kind: 'amortization', names: NAMES, decimals: 2 });
  const vals = (loan: string, years: string, rate: string, frequency: string) => ({
    LOAN: loan,
    YEARS: years,
    RATE: rate,
    FREQUENCY: frequency,
  });
  const schedule = (v: Record<string, string>) => {
    const lines = engine.resolveBody(block(), v).split('\n');
    // The five figures of a line, read by the name printed in front of each.
    const row = /^Period (\S+): Payment (\S+) \| Interest (\S+) \| Principal repaid (\S+) \| Remaining balance (\S+)$/;
    return lines.slice(1).map((l) => (row.exec(l) ?? []).slice(1));
  };

  it('writes the sentence with its boxes and menu, then the schedule token', () => {
    const lines = block().split('\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('{formtext: name=LOAN; type=number');
    expect(lines[0]).toContain('{formmenu: Yearly,Twice a year,Quarterly,Monthly; name=FREQUENCY; default=Yearly}');
    expect(lines[1]).toBe('{amortization: principal=LOAN; rate=RATE; years=YEARS; frequency=FREQUENCY}');
  });

  it('asks for the numbers and the menu, and the schedule token is no field', () => {
    expect(engine.extractFields(block())).toEqual(NAMES);
    expect(isValidInterest({ kind: 'amortization', names: NAMES, decimals: 2 })).toBe(true);
    expect(isValidInterest({ kind: 'amortization', names: ['A', 'B', 'C'], decimals: 2 })).toBe(false);
    expect(isValidInterest({ kind: 'amortization', names: ['A', 'a', 'C', 'D'], decimals: 2 })).toBe(false);
    expect(INTEREST_SPECS.amortization.roles).toHaveLength(NAMES.length);
  });

  it('starts on yearly payments and prints the introduction with the answers', () => {
    const out = engine.resolveBody(block(), vals('10000', '3', '5', 'Yearly'));
    expect(out.split('\n')[0]).toBe('Loan 10000 over 3 years at 5% a year. Payments: Yearly');
    expect(engine.resolveBody(block(), vals('10000', '1', '5', 'Monthly')).split('\n')[0]).toBe(
      'Loan 10000 over 1 year at 5% a year. Payments: Monthly',
    );
  });

  it('pays 3672.09 a year on 10000 over 3 years at 5%, and closes at exactly 0.00', () => {
    expect(schedule(vals('10000', '3', '5', 'Yearly'))).toEqual([
      ['1', '3672.09', '500.00', '3172.09', '6827.91'],
      ['2', '3672.09', '341.40', '3330.69', '3497.22'],
      ['3', '3672.08', '174.86', '3497.22', '0.00'],
    ]);
  });

  it.each([
    ['Yearly', 3, 1],
    ['Twice a year', 3, 2],
    ['Quarterly', 3, 4],
    ['Monthly', 3, 12],
    ['12', 3, 12],
  ])('scales the payments and the rate for %s', (frequency, years, perYear) => {
    const rows = schedule(vals('25000', String(years), '6', frequency));
    const n = years * perYear;
    expect(rows).toHaveLength(n);
    const i = 0.06 / perYear;
    const fixed = (25000 * i) / (1 - Math.pow(1 + i, -n));
    expect(Number(rows[0]?.[1])).toBeCloseTo(fixed, 2);
    expect(Number(rows[0]?.[2])).toBeCloseTo(25000 * i, 2);
    expect(rows[n - 1]?.[4]).toBe('0.00');
    // Every line: payment = interest + principal, and the balance follows.
    let balance = 25000;
    for (const [period, payment, interest, principal, left] of rows) {
      expect(Number(period)).toBeGreaterThan(0);
      expect(Number(payment)).toBeCloseTo(Number(interest) + Number(principal), 2);
      balance = Math.round((balance - Number(principal)) * 100) / 100;
      expect(Number(left)).toBeCloseTo(balance, 2);
    }
  });

  it('lets the last payment absorb the rounding, whatever the loan', () => {
    for (const [loan, years, rate, frequency] of [
      ['123456.78', '7', '4.37', 'Twice a year'],
      ['999.99', '30', '7.25', 'Monthly'],
      ['1', '0.25', '9', 'Monthly'],
    ] as const) {
      const rows = schedule(vals(loan, years, rate, frequency));
      expect(rows[rows.length - 1]?.[4]).toBe('0.00');
      const repaid = rows.reduce((sum, r) => sum + Number(r[3]), 0);
      expect(repaid).toBeCloseTo(Number(loan), 2);
    }
  });

  it('prints one plain sentence, never NaN or Infinity, when the numbers cannot give a schedule', () => {
    const ask: [Record<string, string>, string][] = [
      [vals('', '1', '5', 'Yearly'), 'Amortization: enter the loan amount.'],
      [vals('1000', '', '5', 'Yearly'), 'Amortization: enter the years.'],
      [vals('1000', '1', '', 'Yearly'), 'Amortization: enter the interest rate.'],
      [vals('abc', '1', '5', 'Yearly'), 'Amortization: enter a number for the loan amount.'],
      [vals('0', '1', '5', 'Yearly'), 'Amortization: the loan amount must be above 0.'],
      [vals('-5', '1', '5', 'Yearly'), 'Amortization: the loan amount must be above 0.'],
      [vals('1000', '0', '5', 'Yearly'), 'Amortization: the years must be above 0.'],
      [vals('1000', '-1', '5', 'Yearly'), 'Amortization: the years must be above 0.'],
      [
        vals('1000', '1', '0', 'Yearly'),
        'Amortization: the rate must be above 0%. A loan with no interest has nothing to split.',
      ],
      [
        vals('1000', '1', '-3', 'Yearly'),
        'Amortization: the rate must be above 0%. A loan with no interest has nothing to split.',
      ],
      [
        vals('1000', '2.5', '5', 'Yearly'),
        'Amortization: the years times the payments a year must be a whole number of payments.',
      ],
      [vals('1000', '1', '5', ''), 'Amortization: pick how often the payments are made.'],
      [vals('1000', '1', '5', 'Weekly-ish'), 'Amortization: pick how often the payments are made.'],
      [vals('1000', '200', '5', 'Monthly'), 'Amortization: that is 2400 payments. The most is 1200.'],
    ];
    for (const [v, want] of ask) {
      const out = engine.resolveBody(block(), v);
      expect(out.split('\n').slice(1).join('\n')).toBe(want);
      expect(out).not.toMatch(/NaN|Infinity|undefined/);
    }
  });

  it('prints a real table in a formatted text', () => {
    const out = engine.resolveBody(block(), vals('1000', '1', '5', 'Yearly'));
    expect(out).toContain('1050.00');
    const html = (engine.resolveBody as (b: string, v: Record<string, unknown>, o: { html: boolean }) => string)(
      '{amortization: principal=LOAN; rate=RATE; years=YEARS; frequency=FREQUENCY}',
      vals('1000', '1', '5', 'Yearly'),
      { html: true },
    );
    const cells = (tag: string) => [...html.matchAll(new RegExp(`<${tag} [^>]*>([^<]*)</${tag}>`, 'g'))].map((m) => m[1]);
    expect(html).toMatch(/^<table [^>]*>.*<\/table>$/);
    expect(cells('th')).toEqual(['Period', 'Payment', 'Interest', 'Principal repaid', 'Remaining balance']);
    expect(cells('td')).toEqual(['1', '1050.00', '50.00', '1000.00', '0.00']);
  });

  it('carries the table beside the text, for an email, and only when there is one', () => {
    const fill = (v: Record<string, string>) =>
      fillFormApi.fillForm(`${block()}\nA < B`, v, {}) as unknown as {
        preview: string;
        formatted: string | null;
        parts: { text: string }[] | null;
      };
    const vm = fill(vals('1000', '2', '5', 'Yearly'));
    expect(vm.preview).toContain('Period 2: Payment');
    expect(vm.formatted).toMatch(/^Loan 1000 over 2 years at 5% a year\. Payments: Yearly<br><table .*<\/table>A &lt; B$/);
    expect(vm.parts?.map((p) => p.text).join('')).toBe(vm.preview);
    const wrong = fill(vals('1000', '2', '0', 'Yearly'));
    expect(wrong.preview).toContain('the rate must be above 0%');
    expect(wrong.formatted).toBeNull();
  });

  describe('in the formula list', () => {
    const remove = (body: string, index: number) => {
      const f = formulasInBody(body)[index]!;
      return body.slice(0, f.removeStart) + body.slice(f.removeEnd);
    };

    it('lists the block as one formula, with no Edit', () => {
      const list = formulasInBody(`Loan table:\n${block()}`);
      expect(list).toHaveLength(1);
      expect(list[0]?.description).toBe('Amortization: LOAN over YEARS years at RATE%, paid FREQUENCY');
      expect(list[0]?.expression).toBeUndefined();
    });

    it('removes the block whole, and putting the text back undoes it', () => {
      const body = `Intro\n${block()}\nThanks`;
      const f = formulasInBody(body)[0]!;
      const removed = body.slice(f.removeStart, f.removeEnd);
      const after = remove(body, 0);
      expect(after).toBe('Intro\n\nThanks');
      expect(after.slice(0, f.removeStart) + removed + after.slice(f.removeStart)).toBe(body);
    });

    it('keeps the boxes when another formula still reads one of them', () => {
      const body = `${block()}\nIn all: {=LOAN * 2}`;
      const f = formulasInBody(body).find((x) => x.description.startsWith('Amortization'))!;
      const after = body.slice(0, f.removeStart) + body.slice(f.removeEnd);
      expect(after).toContain('{formtext: name=LOAN');
      expect(after).not.toContain('{amortization:');
    });
  });
});

describe('hand-typed spreadsheet-style formulas', () => {
  // The shape of a real quote snippet, written straight into the body.
  const quote =
    'Price: {formtext: default=0; name=YOUR_PRICE}\n' +
    'Transfer: {=YOUR_PRICE * 0.985}\n' +
    'List: {formtext: default=0; name=LIST_PRICE}\n' +
    '{if: LIST_PRICE > 0}You save {=LIST_PRICE - YOUR_PRICE} ' +
    '(-{=round((LIST_PRICE - YOUR_PRICE) / LIST_PRICE * 100)}%){endif}';

  it('resolves a quote with multiply, subtract, a percentage and a condition', () => {
    expect(engine.resolveBody(quote, { YOUR_PRICE: '850', LIST_PRICE: '1000' })).toBe(
      'Price: 850\nTransfer: 837.25\nList: 1000\nYou save 150 (-15%)',
    );
    expect(engine.resolveBody(quote, { YOUR_PRICE: '850', LIST_PRICE: '0' })).toBe(
      'Price: 850\nTransfer: 837.25\nList: 0\n',
    );
  });

  it('keeps the decimals round() is given, and averages with avg()', () => {
    // Not '2.456': one mark followed by exactly three digits reads as thousands.
    expect(engine.resolveBody('{=round(X, 1)}', { X: '2.4567' })).toBe('2.5');
    expect(engine.resolveBody('{=round(X, -2)}', { X: '1234' })).toBe('1200');
    expect(engine.resolveBody('{=avg(A, B, C)}', { A: '1', B: '2', C: '4' })).toBe('2.33');
  });
});
