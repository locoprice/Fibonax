import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// _ceKeepSpaces (extension/content/content.js) keeps an indent, a gap and a tab
// alive in a rich editor that shows white-space as "normal", and leaves a field
// that keeps white-space as it is alone. Run the shipping source, as
// snippetInsertion.test.ts does, against a stub window.

const source = readFileSync(resolve(process.cwd(), '..', 'extension', 'content', 'content.js'), 'utf8');

function sliceFunction(src: string, signature: string): string {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error(`missing ${signature}`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error('unbalanced braces while slicing');
}

function keepSpaces(whiteSpace: string | null): (line: string) => string {
  const win =
    whiteSpace === null
      ? {}
      : {
          getSelection: () => ({ anchorNode: { nodeType: 1 } }),
          getComputedStyle: () => ({ whiteSpace }),
        };
  return new Function('window', `${sliceFunction(source, 'function _ceKeepSpaces(')}\nreturn _ceKeepSpaces;`)(win);
}

const NBSP = ' ';

describe('_ceKeepSpaces', () => {
  it('leaves a line with single spaces alone', () => {
    expect(keepSpaces('normal')('one space between words')).toBe('one space between words');
  });

  it('writes every second space of a run as a no-break space in a normal-white-space editor', () => {
    expect(keepSpaces('normal')('a  b')).toBe(`a ${NBSP}b`);
    expect(keepSpaces('normal')('a   b')).toBe(`a ${NBSP} b`);
  });

  it('turns a tab into four spaces that stay visible', () => {
    expect(keepSpaces('normal')('\tx')).toBe(` ${NBSP} ${NBSP}x`);
  });

  it('leaves the line alone where white-space is kept as it is', () => {
    expect(keepSpaces('pre-wrap')('a  b\tc')).toBe('a  b\tc');
    expect(keepSpaces('pre')('a  b')).toBe('a  b');
  });

  it('leaves the line alone when the field cannot be read', () => {
    expect(keepSpaces(null)('a  b')).toBe('a  b');
  });
});
