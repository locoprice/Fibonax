import { useMemo, useState } from 'react';

// A list that holds still while the person works through it.
//
// Snippets, prompts and Brains sort by "Updated" by default, so saving one
// moved it to the top of the list. The person, going for the next row where
// it was a moment ago, clicked the one just saved and saw its text again.
// Once an editor opens, the rows keep the order they had; they sort again
// when the person changes the sort, a filter or the folder, or comes back to
// the page. A saved row stays where it was, as an inbox keeps a read email.

/**
 * `rows` in the order `order` lists their ids. Rows `order` does not know (one
 * just created) follow in their own order; ids no longer in `rows` drop out.
 */
export function keepOrder<T>(rows: readonly T[], order: readonly string[], idOf: (row: T) => string): T[] {
  const at = new Map(order.map((id, i) => [id, i]));
  const known: T[] = [];
  const fresh: T[] = [];
  for (const row of rows) (at.has(idOf(row)) ? known : fresh).push(row);
  known.sort((a, b) => (at.get(idOf(a)) ?? 0) - (at.get(idOf(b)) ?? 0));
  return [...known, ...fresh];
}

/**
 * `rows` as they are until `editorOpen` first turns true; from then on in the
 * order they had at that moment, until `view` (the sort, filters and folder,
 * as one string) changes. Their content stays live; only where each one sits
 * is held.
 */
export function useFrozenOrder<T>(
  rows: T[],
  editorOpen: boolean,
  view: string,
  idOf: (row: T) => string,
): T[] {
  // The order held and the view it was taken in. Set during render, the way
  // React derives state from a change in props.
  const [held, setHeld] = useState<{ order: string[]; view: string } | null>(null);
  if (held !== null && held.view !== view) setHeld(editorOpen ? { order: rows.map(idOf), view } : null);
  else if (held === null && editorOpen) setHeld({ order: rows.map(idOf), view });
  const order = held !== null && held.view === view ? held.order : null;
  return useMemo(() => (order === null ? rows : keepOrder(rows, order, idOf)), [rows, order, idOf]);
}
