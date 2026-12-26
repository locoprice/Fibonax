// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A snippet kept as one row per language (grouped by lang_group_id) opened
// with only its own language filled: the other language buttons were empty.
// The button of a language held by another row now opens that row.

vi.mock('@/lib/api/revisionsApi', () => ({
  revisionsApi: {
    saveWithRevision: async () => 1,
    listRevisions: async () => [],
    listBodyHistory: async () => [],
  },
}));

import { NewSnippetDialog } from '@/features/snippets/NewSnippetDialog';
import { useLabelStore } from '@/stores/labelStore';
import { useSnippetStore } from '@/stores/snippetStore';
import { useUiStore } from '@/stores/uiStore';
import type { SnippetLanguage, SnippetRow } from '@/types/database';

const IT_TEXT = 'Gentile cliente, il prezzo indicato non e aggiornato.';
const EN_TEXT = 'Dear guest, the price displayed is not up to date.';

function row(id: string, trigger: string, language: SnippetLanguage, body: string): SnippetRow {
  return {
    id,
    user_id: 'u1',
    name: 'PREZZO NON AGGIORNATO',
    content: body,
    bodies: { [language]: body },
    bodies_html: {},
    triggers: [trigger],
    is_formula: false,
    formula: null,
    variables: {},
    folder_id: null,
    organization_id: null,
    language,
    lang_group_id: 'price',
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

const IT = row('it', 'price', 'IT', IT_TEXT);
const EN = row('en', '::price', 'EN', EN_TEXT);

describe('a snippet kept as one row per language', () => {
  let host: HTMLDivElement;
  let root: Root;

  const bodyBox = () => document.getElementById('snippet-content');
  const pill = (label: string) =>
    [...document.querySelectorAll('button')].find((b) => b.textContent?.trim() === label) as
      | HTMLButtonElement
      | undefined;

  async function flush() {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }

  beforeEach(async () => {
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
    useSnippetStore.setState({ snippets: [IT, EN], folders: [], error: null });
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

  it('opens the row that holds English when English is pressed', async () => {
    await act(async () => useUiStore.getState().openEditSnippet('it'));
    await flush();
    expect(bodyBox()?.textContent).toContain(IT_TEXT);

    await act(async () => pill('EN')?.click());
    await flush();
    expect(useUiStore.getState().editSnippetId).toBe('en');
    expect(bodyBox()?.textContent).toContain(EN_TEXT);

    await act(async () => pill('IT')?.click());
    await flush();
    expect(useUiStore.getState().editSnippetId).toBe('it');
    expect(bodyBox()?.textContent).toContain(IT_TEXT);
  });

  it('asks for a save first when there is unsaved typing, and stays put', async () => {
    await act(async () => useUiStore.getState().openEditSnippet('it'));
    await flush();
    const name = document.getElementById('snippet-name') as HTMLInputElement;
    await act(async () => {
      const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      set?.call(name, 'PREZZO CAMBIATO');
      name.dispatchEvent(new Event('input', { bubbles: true }));
    });

    await act(async () => pill('EN')?.click());
    await flush();
    expect(useUiStore.getState().editSnippetId).toBe('it');
    expect(document.body.textContent).toContain('Save your changes first');
  });

  const rowText = {
    EN: 'Thank you for your message, we will reply to you soon.',
    ES: 'Gracias por su mensaje, le responderemos muy pronto.',
    oldES: 'Hola, gracias por escribir, le contestamos en breve.',
    FR: 'Merci pour votre message, nous vous répondrons bientôt.',
  };

  async function openWith(rows: SnippetRow[], id: string, language?: SnippetLanguage) {
    await act(async () => {
      useSnippetStore.setState({ snippets: rows });
      useUiStore.getState().openEditSnippet(id, language);
    });
    await flush();
  }

  async function press(label: string) {
    await act(async () => pill(label)?.click());
    await flush();
  }

  it('lands on the language pressed when the other row holds several', async () => {
    const es = { ...row('es', 'hi', 'ES', rowText.ES), bodies: { EN: rowText.EN, ES: rowText.ES } };
    const fr = row('fr', 'hi', 'FR', rowText.FR);
    await openWith([es, fr], 'fr');
    await press('EN');
    expect(useUiStore.getState().editSnippetId).toBe('es');
    expect(bodyBox()?.textContent).toContain(rowText.EN);
  });

  it('does not take looking at another language for a change', async () => {
    const es = { ...row('es', 'hi', 'ES', rowText.ES), bodies: { EN: rowText.EN, ES: rowText.ES } };
    const fr = row('fr', 'hi', 'FR', rowText.FR);
    await openWith([es, fr], 'es');
    await press('EN');
    expect(bodyBox()?.textContent).toContain(rowText.EN);
    await press('IT');
    await press('FR');
    expect(document.body.textContent).not.toContain('Save your changes first');
    expect(useUiStore.getState().editSnippetId).toBe('fr');
  });

  it('edits the text a trigger inserts, not a copy inside another row', async () => {
    const en = { ...row('en2', 'hi', 'EN', rowText.EN), bodies: { EN: rowText.EN, ES: rowText.oldES } };
    const es = row('es2', 'hi', 'ES', rowText.ES);
    await openWith([en, es], 'en2');
    await press('ES');
    expect(useUiStore.getState().editSnippetId).toBe('es2');
    expect(bodyBox()?.textContent).toContain(rowText.ES);
  });

  it('opens on the language the list was showing', async () => {
    const fr = { ...row('fr', 'hi', 'FR', rowText.FR), bodies: { EN: rowText.EN, FR: rowText.FR } };
    await openWith([fr], 'fr', 'EN');
    expect(bodyBox()?.textContent).toContain(rowText.EN);
    await openWith([fr, IT], 'it', 'EN');
    expect(bodyBox()?.textContent).toContain(IT_TEXT);
  });
});
