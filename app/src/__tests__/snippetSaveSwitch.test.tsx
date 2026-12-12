// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Format a snippet (colour, Bold, Underline), save it, open another one.
//
// Two faults met on that path. A coloured line was read as an email layout,
// so the snippet reopened in Email layout and every preview drew it as a
// 640px email shrunk into the panel. And a save still on its way closed
// whichever snippet was open when it came back, or reported its error over
// the next snippet's form.

const save = vi.hoisted(() => ({
  pending: [] as { resolve: (n: number) => void; reject: (e: Error) => void }[],
}));

vi.mock('@/lib/api/revisionsApi', () => ({
  revisionsApi: {
    saveWithRevision: () =>
      new Promise<number>((res, rej) => {
        save.pending.push({ resolve: res, reject: rej });
      }),
    listRevisions: async () => [],
    listBodyHistory: async () => [],
  },
}));

import { NewSnippetDialog } from '@/features/snippets/NewSnippetDialog';
import { isEmailLayout } from '@/lib/emailLayout';
import { colorRange, docFromPlain, docToHtml, type FormattedDoc } from '@/lib/formattedBody';
import { useLabelStore } from '@/stores/labelStore';
import { useSnippetStore } from '@/stores/snippetStore';
import { useUiStore } from '@/stores/uiStore';
import type { SnippetRow } from '@/types/database';

interface SharedLayout {
  isEmailLayout: (html: string | null) => boolean;
  formattedNote: (vm: { formatted: string | null; parts: unknown[] | null } | null, key: string) => string;
}

const A_TEXT = 'Here is your quote for the work we discussed.';
const B_TEXT = 'Sorry, this item is not available right now.';

/** What the bar writes for a line made brown, Bold and Underlined. */
function formattedLayout(text: string): string {
  const plain = docFromPlain(text);
  const marked: FormattedDoc = plain.map((block) => ({
    ...block,
    runs: block.runs.map((run) => ({ ...run, marks: ['b', 'u'] })),
  }));
  return docToHtml(colorRange(marked, 0, text.length, 'brown'));
}

function row(id: string, name: string, trigger: string, body: string, html: string | null): SnippetRow {
  return {
    id,
    user_id: 'u1',
    name,
    content: body,
    bodies: { EN: body },
    bodies_html: html ? { EN: html } : {},
    triggers: [trigger],
    is_formula: false,
    formula: null,
    variables: {},
    folder_id: null,
    organization_id: null,
    language: 'EN',
    lang_group_id: null,
    notion_page_id: null,
    pinned: false,
    is_active: true,
    check_unfinished: true,
    is_malformed: false,
    alternative_queries: [],
    usage_description: null,
    updated_at: '2026-12-01T00:00:00Z',
    updated_by: 'u1',
    review_status: 'approved',
    reviewed_by: null,
    reviewed_at: null,
    folder_name: null,
    usage_count: 0,
    created_at: '2026-11-01T00:00:00Z',
    last_used_at: null,
  };
}

let shared: SharedLayout;

beforeAll(() => {
  const dir = resolve(process.cwd(), '..', 'extension', 'shared');
  new Function(readFileSync(resolve(dir, 'fill-form.js'), 'utf8'))();
  shared = (window as unknown as { SBFillForm: SharedLayout }).SBFillForm;
});

describe('a coloured, Bold, Underlined line is the bar’s, not an email', () => {
  const html = formattedLayout(A_TEXT);

  it('is what the bar writes', () => {
    expect(html).toBe(`<div><span style="color:#8B5E3C"><b><u>${A_TEXT}</u></b></span></div>`);
  });

  it('opens in the editor as lines, not Email layout', () => {
    expect(isEmailLayout(html)).toBe(false);
  });

  it('previews as lines on every surface, at the panel’s own size', () => {
    expect(shared.isEmailLayout(html)).toBe(false);
    expect(shared.formattedNote({ formatted: html, parts: null }, 'copy')).toBe('');
  });

  it('still reads a span carrying anything else as an email', () => {
    for (const other of [
      '<span style="color:#8B5E3C;font-size:20px">Hi</span>',
      '<span style="color:red">Hi</span>',
      '<span class="x" style="color:#8B5E3C">Hi</span>',
      '<span style="background-color:#8B5E3C">Hi</span>',
    ]) {
      expect(isEmailLayout(other)).toBe(true);
      expect(shared.isEmailLayout(other)).toBe(true);
    }
  });
});

describe('save a formatted snippet, then open another', () => {
  const A = row('a', 'quote', 'quote', A_TEXT, null);
  const B = row('b', 'not available', 'na', B_TEXT, null);
  let host: HTMLDivElement;
  let root: Root;

  const nameInput = () => document.getElementById('snippet-name') as HTMLInputElement | null;
  const bodyBox = () => document.getElementById('snippet-content');
  const dialog = () => document.querySelector('[role="dialog"]');

  async function flush() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  async function saveNow() {
    const form = document.getElementById('snippet-form') as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
  }

  beforeEach(async () => {
    save.pending.length = 0;
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      onchange: null,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
    window.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    useSnippetStore.setState({ snippets: [A, B], folders: [], error: null });
    useLabelStore.setState({ setSnippetLabels: async () => {} });
    useUiStore.setState({ editSnippetId: null, newSnippetOpen: false, snippetPreviewOpen: false });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => {
      root.render(
        <MemoryRouter>
          <NewSnippetDialog />
        </MemoryRouter>,
      );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it('shows the second snippet whole after the first one saved', async () => {
    await act(async () => useUiStore.getState().openEditSnippet('a'));
    await flush();
    expect(nameInput()?.value).toBe('quote');
    expect(bodyBox()?.textContent).toContain(A_TEXT);

    // The formatting the bar would have written, then Save.
    const html = formattedLayout(A_TEXT);
    useSnippetStore.setState({
      snippets: [{ ...A, bodies_html: { EN: html } }, B],
    });
    await act(async () => useUiStore.getState().closeEditSnippet());
    await act(async () => useUiStore.getState().openEditSnippet('a'));
    await flush();
    expect(document.body.textContent).not.toContain('Remove layout');
    await saveNow();
    expect(save.pending).toHaveLength(1);
    await act(async () => save.pending[0]?.resolve(2));
    await flush();
    expect(useUiStore.getState().editSnippetId).toBeNull();

    await act(async () => useUiStore.getState().openEditSnippet('b'));
    await flush();
    expect(dialog()).not.toBeNull();
    expect(nameInput()?.value).toBe('not available');
    expect(bodyBox()?.textContent).toContain(B_TEXT);
    expect(bodyBox()?.textContent).not.toContain('quote');
  });

  it('keeps the second snippet open when the first one’s save comes back late', async () => {
    await act(async () => useUiStore.getState().openEditSnippet('a'));
    await flush();
    await saveNow();
    expect(save.pending).toHaveLength(1);

    // The editor is closed and the next snippet opened before the save answers.
    await act(async () => useUiStore.getState().closeEditSnippet());
    await act(async () => useUiStore.getState().openEditSnippet('b'));
    await flush();
    await act(async () => save.pending[0]?.resolve(2));
    await flush();

    expect(useUiStore.getState().editSnippetId).toBe('b');
    expect(dialog()).not.toBeNull();
    expect(nameInput()?.value).toBe('not available');
    expect(bodyBox()?.textContent).toContain(B_TEXT);
    // The first snippet's save still landed on the first snippet only.
    const rows = useSnippetStore.getState().snippets;
    expect(rows.find((s) => s.id === 'b')?.content).toBe(B_TEXT);
    expect(rows.find((s) => s.id === 'a')?.content).toBe(A_TEXT);
  });

  it('does not report a late save’s failure on the next snippet’s form', async () => {
    await act(async () => useUiStore.getState().openEditSnippet('a'));
    await flush();
    await saveNow();
    await act(async () => useUiStore.getState().closeEditSnippet());
    await act(async () => useUiStore.getState().openEditSnippet('b'));
    await flush();
    await act(async () => save.pending[0]?.reject(new Error('Network is down')));
    await flush();

    expect(useUiStore.getState().editSnippetId).toBe('b');
    expect(dialog()?.textContent).not.toContain('Network is down');
  });
});
