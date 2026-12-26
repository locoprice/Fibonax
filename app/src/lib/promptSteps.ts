import { stepsOf } from '@/lib/interactiveSteps';
import type { PromptBlock, PromptStep, PromptSteps, PromptStepThen } from '@/types/database';

/**
 * "Your own steps" under Interactive Steps in the prompt editor: how they are
 * put on the blocks, and the words and examples the editor offers. Reading them
 * back and writing them into the prompt's text is lib/interactiveSteps.ts.
 */

/** The blocks carrying exactly these steps. Off and with none, no block keeps the key. */
export function withSteps(blocks: readonly PromptBlock[], steps: PromptSteps): PromptBlock[] {
  const kept = stepsOf([{ type: 'objective', steps }]);
  return blocks.map((block) => {
    const next: PromptBlock = { ...block };
    delete next.steps;
    if (block.type === 'objective' && (kept.on || kept.list.length > 0)) next.steps = kept;
    return next;
  });
}

export const STEP_THEN_OPTIONS: readonly { value: PromptStepThen; label: string }[] = [
  { value: 'wait', label: 'Then wait for me' },
  { value: 'choose', label: 'Then let me pick from 3 versions' },
  { value: 'go', label: 'Then keep going' },
];

export interface StepExample {
  label: string;
  steps: readonly PromptStep[];
}

/** Ready-made steps, offered while the list is empty. Generic on purpose. */
export const STEP_EXAMPLES: readonly StepExample[] = [
  {
    label: 'Write',
    steps: [
      { text: 'Suggest an opening line', then: 'choose' },
      { text: 'Write the first draft', then: 'wait' },
      { text: 'Make it shorter and clearer', then: 'go' },
    ],
  },
  {
    label: 'Decide',
    steps: [
      { text: 'List my options, with the good and bad of each', then: 'wait' },
      { text: 'Compare the best two', then: 'go' },
      { text: 'Recommend one and say why', then: 'wait' },
    ],
  },
  {
    label: 'Plan',
    steps: [
      { text: 'Break the goal into small tasks', then: 'wait' },
      { text: 'Put the tasks in order, with dates', then: 'wait' },
      { text: 'Point out what could go wrong and how to avoid it', then: 'go' },
    ],
  },
];

/** What these steps will feel like, in one line: how often the AI stops. */
export function stepsSummary(list: readonly PromptStep[]): string {
  const kept = list.filter((s) => s.text.trim() !== '');
  if (kept.length === 0) return 'Leave this empty and the AI plans the steps with you.';
  const stops = kept.filter((s) => s.then !== 'go').length;
  if (stops === 0) return 'The AI goes through every step without stopping.';
  return `The AI stops for you ${stops === 1 ? 'once' : `${stops} times`}, then gives you the final result.`;
}
