/**
 * What a Geometric progression or a Break-even point block prints when its
 * numbers cannot give an answer. Plain words in the author's snippet, which
 * they may reword, so each one holds no `{`, `}` or `"`.
 *
 * Kept apart from `formulaToken` so `conditionRule` can tell these blocks from
 * a rule the author wrote without one importing the other.
 */
export const PROGRESSION_MESSAGES = {
  missing: 'Fill in all four numbers.',
  periods: 'The number of payments must be more than 0.',
  rate: 'A rate cannot be -100% or lower.',
  notNumber: 'Use numbers only.',
} as const;

export const BREAK_EVEN_MESSAGES = {
  missing: 'Fill in all three numbers.',
  negative: 'Costs and prices cannot be negative.',
  price: 'The selling price must be higher than the variable cost.',
  notNumber: 'Use numbers only.',
} as const;

/** Whether `inner`, the text inside an `{if:}` block, is one of those messages' blocks. */
export function isAnswerWithMessages(inner: string): boolean {
  return [PROGRESSION_MESSAGES, BREAK_EVEN_MESSAGES].some(
    (m) => inner.includes(m.missing) && inner.includes(m.notNumber),
  );
}
