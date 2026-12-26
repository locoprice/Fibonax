import type { PromptBlock } from '@/types/database';

/**
 * "Your own questions" under Ask me questions first: what the AI must ask
 * before anything else. They are stored on the prompt's Objective block, as a
 * Brain is stored on the Context block, so they travel with the blocks through
 * save, version history, export and import.
 */

/** What is kept of a typed list: each question on one line, blank ones left out. */
export function cleanQuestions(questions: readonly string[]): string[] {
  return questions.map((q) => q.replace(/\s+/g, ' ').trim()).filter((q) => q !== '');
}

/** The questions these blocks carry, cleaned; none when the key is missing or unreadable. */
export function questionsOf(blocks: readonly { type: string; questions?: unknown }[] | null): string[] {
  const stored = blocks?.find((b) => b.type === 'objective')?.questions;
  if (!Array.isArray(stored)) return [];
  return cleanQuestions((stored as unknown[]).filter((q): q is string => typeof q === 'string'));
}

/** The blocks carrying exactly these questions. With none, no block keeps the key. */
export function withQuestions(blocks: readonly PromptBlock[], questions: readonly string[]): PromptBlock[] {
  const kept = cleanQuestions(questions);
  return blocks.map((block) => {
    const next: PromptBlock = { ...block };
    delete next.questions;
    if (block.type === 'objective' && kept.length > 0) next.questions = kept;
    return next;
  });
}
