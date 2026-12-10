// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { keepOrder, useFrozenOrder } from '@/lib/frozenOrder';

// Snippets, prompts and Brains sort by "Updated". Saving one moved it to the
// top of the list, and the next click, aimed at the row that had been there,
// opened it again. Once an editor opens the list holds its order; it sorts
// again when the sort, a filter or the folder changes.

interface Row {
  id: string;
  updated: number;
}

const idOf = (row: Row): string => row.id;
const byUpdated = (rows: Row[]): Row[] => [...rows].sort((a, b) => b.updated - a.updated);
const ids = (rows: readonly Row[]): string[] => rows.map(idOf);

describe('keepOrder', () => {
  it('puts rows in the order held, new ones after, gone ones out', () => {
    const rows = [
      { id: 'quote', updated: 3 },
      { id: 'new', updated: 4 },
      { id: 'na', updated: 2 },
    ];
    expect(ids(keepOrder(rows, ['na', 'gone', 'quote'], idOf))).toEqual(['na', 'quote', 'new']);
  });
});

describe('useFrozenOrder', () => {
  function mount() {
    let shown: string[] = [];
    let rows: Row[] = [
      { id: 'na', updated: 2 },
      { id: 'quote', updated: 1 },
    ];
    let frozen = false;
    let view = 'updated';
    function Probe() {
      shown = ids(useFrozenOrder(byUpdated(rows), frozen, view, idOf));
      return null;
    }
    const root = createRoot(document.createElement('div'));
    const render = async (next: { rows?: Row[]; frozen?: boolean; view?: string }) => {
      rows = next.rows ?? rows;
      frozen = next.frozen ?? frozen;
      view = next.view ?? view;
      await act(async () => root.render(<Probe />));
      return shown;
    };
    return { render, unmount: () => act(async () => root.unmount()) };
  }

  it('keeps a saved snippet where it was after its editor closes', async () => {
    const list = mount();
    expect(await list.render({})).toEqual(['na', 'quote']);

    // Open "quote", save it (the editor closes): it is now the newest.
    await list.render({ frozen: true });
    const saved = [
      { id: 'na', updated: 2 },
      { id: 'quote', updated: 5 },
    ];
    expect(await list.render({ rows: saved })).toEqual(['na', 'quote']);
    expect(await list.render({ frozen: false })).toEqual(['na', 'quote']);

    // The next snippet is still under the cursor; a new one goes last.
    const added = [...saved, { id: 'new', updated: 9 }];
    expect(await list.render({ rows: added })).toEqual(['na', 'quote', 'new']);

    // A change of sort or filter sorts the list again.
    expect(await list.render({ view: 'updated-asc' })).toEqual(['new', 'quote', 'na']);
    await list.unmount();
  });

  it('sorts as usual until an editor has opened', async () => {
    const list = mount();
    const rows = [
      { id: 'na', updated: 2 },
      { id: 'quote', updated: 7 },
    ];
    expect(await list.render({ rows })).toEqual(['quote', 'na']);
    await list.unmount();
  });
});
