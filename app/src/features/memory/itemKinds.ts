import type { MemoryItemKind } from '@/types/database';

/**
 * The kinds a person can choose for an item they are writing. A document piece
 * is made by an upload, so it is never offered on a new item.
 */
export const AUTHORABLE_KINDS: MemoryItemKind[] = ['fact', 'note', 'conversation'];

/**
 * The kinds the Kind box lists for one item.
 *
 * An item that already IS a document piece has to show that, or the box names
 * something it is not: with only the three authorable kinds listed, an uploaded
 * piece opened as "Fact" while still saving as "document". The list is built
 * from the item as it was opened rather than from the choice being made, so
 * switching away from Document leaves a way back.
 */
export function kindChoices(openedAs: MemoryItemKind | null): MemoryItemKind[] {
  return openedAs === 'document' ? [...AUTHORABLE_KINDS, 'document'] : AUTHORABLE_KINDS;
}
