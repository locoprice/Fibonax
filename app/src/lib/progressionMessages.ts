/**
 * What a Geometric progression block prints when its numbers cannot give an
 * answer. Plain words in the author's snippet, which they may reword, so each
 * one holds no `{`, `}` or `"`.
 *
 * Kept apart from `formulaToken` so `conditionRule` can tell this block from a
 * rule the author wrote without one importing the other.
 */
export const PROGRESSION_MESSAGES = {
  missing: 'Fill in all four numbers.',
  periods: 'The number of payments must be more than 0.',
  rate: 'A rate cannot be -100% or lower.',
  notNumber: 'Use numbers only.',
} as const;

/** Whether `inner`, the text inside an `{if:}` block, is one of those messages' block. */
export function isProgressionBlock(inner: string): boolean {
  return inner.includes(PROGRESSION_MESSAGES.missing) && inner.includes(PROGRESSION_MESSAGES.notNumber);
}
