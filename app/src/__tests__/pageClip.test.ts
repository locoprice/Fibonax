// @vitest-environment jsdom
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// Save page to Fibonax: what extension/content/page-clip.js reads off a page
// and the Brain items it makes of it. The real files run here, over real DOM.
const load = createRequire(import.meta.url);
const extension = (path: string): string => resolve(process.cwd(), '..', 'extension', path);

interface Page {
  title: string;
  source: string;
  host: string;
  byline: string;
  published: string;
  blocks: string[];
}
interface PageClip {
  read(doc: Document, loc: Pick<Location, 'href' | 'hostname'>): Page | null;
  pack(page: Page, chunker: unknown): { forced: number; items: { body: string; summary: string }[] };
  toPlain(markdown: string): string;
}

const clip = load(extension('content/page-clip.js')) as PageClip;
const chunker = load(extension('shared/memory-chunk.js')) as { MAX_BODY: number };
const globals = globalThis as unknown as Record<string, unknown>;

const LOC = { href: 'https://example.com/bread', hostname: 'example.com' };
const TEXT = 'Good bread takes time, and a long rest makes the crumb open and the crust crisp. ';
const paragraphs = (n: number): string => `<p>${TEXT.repeat(3)}</p>`.repeat(n);

function read(body: string, head = '<title>Bread</title>'): Page | null {
  document.head.innerHTML = head;
  document.body.innerHTML = body;
  return clip.read(document, LOC);
}

beforeAll(() => {
  globals.Readability = load(extension('shared/readability.js'));
});

afterEach(() => {
  delete globals.SBChatCapture;
});

describe('what is read off a page', () => {
  it('keeps the article and leaves menus, footers and hidden text out', () => {
    const page = read(
      `<nav>MENU</nav><div style="display:none">COOKIES</div>
       <article><h1>Bread</h1>${paragraphs(6)}</article><footer>FOOTER</footer>`,
      `<title>Bread | A site</title><meta property="og:title" content="Bread">
       <meta name="author" content="Ann Baker"><meta property="article:published_time" content="2026-05-04T10:00:00Z">`,
    );
    const text = page?.blocks.join('\n') ?? '';
    expect(page).toMatchObject({ title: 'Bread', byline: 'Ann Baker', published: '2026-05-04', source: LOC.href });
    expect(page?.blocks).toHaveLength(6);
    expect(text).not.toMatch(/MENU|COOKIES|FOOTER/);
  });

  it('leaves the page itself as it was', () => {
    read(`<nav>MENU</nav><article>${paragraphs(6)}</article>`);
    expect(document.querySelector('nav')?.textContent).toBe('MENU');
    expect(document.querySelectorAll('article p')).toHaveLength(6);
  });

  it('reads the whole page when its article is one corner of it', () => {
    const page = read(
      `<main><div><p>${TEXT.repeat(9)}</p></div><ul>${'<li><a href="/x">Item on offer</a></li>'.repeat(300)}</ul></main>`,
    );
    expect(page?.blocks.join('\n')).toContain('- Item on offer');
  });

  it('reads a page of a few words', () => {
    expect(read('<nav>MENU</nav><main><p>Closed on Monday.</p></main>')?.blocks).toEqual(['Closed on Monday.']);
  });

  it('answers null when there is no text', () => {
    expect(read('<canvas></canvas><img src="x" alt="map">')).toBeNull();
  });

  it('reads an AI conversation as its messages', () => {
    globals.SBChatCapture = {
      capture: () => ({ title: 'Trip' }),
      toBlocks: () => ['### You\nPlan it', '### ChatGPT\nSure'],
    };
    expect(read('<div>SIDEBAR</div>')).toMatchObject({ title: 'Trip', blocks: ['### You\nPlan it', '### ChatGPT\nSure'] });
  });
});

describe('how it is written', () => {
  const written = (html: string): string => read(`<main>${html}</main>`)?.blocks.join('\n\n') ?? '';

  it('keeps headings, nested lists and quotes', () => {
    expect(written('<h2>Steps <a href="#s">#</a></h2><ol start="3"><li>Mix<ul><li>flour</li></ul></li><li>Bake</li></ol><blockquote><p>One</p><p>Two</p></blockquote>'))
      .toBe('## Steps\n\n3. Mix\n   - flour\n4. Bake\n\n> One\n> \n> Two');
  });

  it('keeps a table, and a layout table reads as text', () => {
    expect(written('<table><tr><th>Flour</th><th>Water|salt</th></tr><tr><td>500 g</td><td>350 g</td></tr></table>'))
      .toBe('| Flour | Water\\|salt |\n| --- | --- |\n| 500 g | 350 g |');
    expect(written('<table><tr><td>Left</td><td>Right</td></tr></table>')).toBe('Left\n\nRight');
  });

  it('keeps code exactly, blank lines and indentation included', () => {
    expect(written('<pre><code>a {\n  b\n\n  c\n}</code></pre>')).toBe('```\na {\n  b\n\n  c\n}\n```');
  });

  it('keeps the words of a link and drops its address', () => {
    expect(written('<p>Read <a href="https://x.test">the <b>guide</b></a> first.</p>')).toBe('Read the guide first.');
  });

  it('shows plain words in the preview and the summary', () => {
    expect(clip.toPlain('## Steps\n\n> `One`\n\n| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe('Steps\n\nOne\n\nA · B\n1 · 2');
  });
});

describe('the Brain items', () => {
  const page: Page = { title: 'Bread', source: LOC.href, host: LOC.hostname, byline: 'Ann', published: '2026-05-04', blocks: [] };

  it('opens every item with the title and the source, inside the size limit', () => {
    const { items, forced } = clip.pack({ ...page, blocks: Array.from({ length: 400 }, () => TEXT.trim()) }, chunker);
    expect(items.length).toBeGreaterThan(1);
    expect(forced).toBe(0);
    for (const item of items) {
      expect(item.body.startsWith(`# Bread\nSource: ${LOC.href}\nBy Ann · Published 2026-05-04\n\n`)).toBe(true);
      expect(item.body.length).toBeLessThanOrEqual(chunker.MAX_BODY);
      expect(item.summary.startsWith('Good bread')).toBe(true);
    }
  });
});
