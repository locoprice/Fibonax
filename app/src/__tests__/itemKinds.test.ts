import { describe, expect, it } from 'vitest';
import { AUTHORABLE_KINDS, kindChoices } from '@/features/memory/itemKinds';

// Which kinds the Edit item dialog's Kind box lists.
//
// The bug this pins: an uploaded piece is a "document", the box only listed the
// three kinds a person writes, and so it opened on "Fact" for an item that
// saved as "document".

describe('kindChoices', () => {
  it('offers the three written kinds on a new item, never Document', () => {
    expect(kindChoices(null)).toEqual(['fact', 'note', 'conversation']);
  });

  it('offers the same three when editing a written item', () => {
    expect(kindChoices('fact')).toEqual(['fact', 'note', 'conversation']);
    expect(kindChoices('note')).toEqual(['fact', 'note', 'conversation']);
    expect(kindChoices('conversation')).toEqual(['fact', 'note', 'conversation']);
  });

  it('adds Document, last, when editing an uploaded piece, so the box can show it', () => {
    expect(kindChoices('document')).toEqual(['fact', 'note', 'conversation', 'document']);
  });

  it('does not change the shared list when it adds Document', () => {
    kindChoices('document');
    expect(AUTHORABLE_KINDS).toEqual(['fact', 'note', 'conversation']);
  });
});
