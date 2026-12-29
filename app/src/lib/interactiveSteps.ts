import type { PromptStep, PromptSteps } from '@/types/database';

/**
 * "Interactive Steps": the AI works one step at a time and waits in between.
 * It is switched on in two places:
 *
 * - for one prompt, in the prompt editor, with steps of the person's own when
 *   they want them. It is kept on the Objective block (`steps`) and written into
 *   the prompt's text (promptStepsSection), so every surface hands it out.
 * - for every prompt handed out by this browser, a device setting that puts
 *   INTERACTIVE_STEPS_BLOCK before a prompt that has no steps of its own.
 *
 * The extension and mobile run extension/shared/interactive-steps.js. The
 * dashboard cannot load extension code, so this is its copy, and
 * scripts/check-interactive-steps.js runs both over the same cases and fails
 * when they differ.
 *
 * The key is shared with mobile, which is served from the same origin, so one
 * browser keeps one setting across both.
 */

export const INTERACTIVE_STEPS_KEY = 'sb_interactive_steps_enabled';

const OPEN = '<INTERACTIVE_STEPS>';

export const INTERACTIVE_STEPS_BLOCK = [
  OPEN,
  'Work through this task with me one step at a time.',
  '1. Start by listing the steps you plan to take, one short line each, and ask me to confirm the plan.',
  '2. Then complete one step per reply. Show the result of that step and stop.',
  '3. End each reply with one short question: continue, change something, or skip ahead.',
  '4. Wait for my answer before you start the next step. Apply any change I ask for first.',
  '5. After the last step, give me the complete final result in one piece.',
  'If this prompt also asks you to ask me clarifying questions, ask them before you list the steps.',
  '</INTERACTIVE_STEPS>',
].join('\n');

const THEN: Record<PromptStep['then'], string> = {
  wait: 'Then stop and wait for my answer.',
  choose: 'Give me 3 different versions of it, then stop and wait for me to choose one.',
  go: 'Then go straight on to the next step.',
};
const THEN_LAST_GO = 'Then finish.';

function readStep(raw: unknown): PromptStep | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { text, then } = raw as { text?: unknown; then?: unknown };
  if (typeof text !== 'string') return null;
  const line = text.replace(/\s+/g, ' ').trim();
  return line === '' ? null : { text: line, then: then === 'choose' || then === 'go' ? then : 'wait' };
}

/** The steps these blocks carry, cleaned: each on one line, blank ones left out. */
export function stepsOf(blocks: readonly { type: string; steps?: unknown }[] | null): PromptSteps {
  const stored = blocks?.find((b) => b.type === 'objective')?.steps;
  if (typeof stored !== 'object' || stored === null) return { on: false, list: [] };
  const { on, list } = stored as { on?: unknown; list?: unknown };
  return {
    on: on === true,
    list: Array.isArray(list)
      ? (list as unknown[]).map(readStep).filter((s): s is PromptStep => s !== null)
      : [],
  };
}

/** What a prompt's own switch writes into its text: '' while it is off. */
export function promptStepsSection(blocks: readonly { type: string; steps?: unknown }[]): string {
  const { on, list } = stepsOf(blocks);
  if (!on) return '';
  if (list.length === 0) return INTERACTIVE_STEPS_BLOCK;
  return [
    OPEN,
    'Work through this task with me in these steps, in this order:',
    ...list.flatMap((step, i) => [
      `${i + 1}. ${step.text}`,
      `   ${i === list.length - 1 && step.then === 'go' ? THEN_LAST_GO : THEN[step.then]}`,
    ]),
    'Show the result of each step. When a step tells you to stop, end your reply there.',
    'Apply any change I ask for before you go on.',
    'After the last step, give me the complete final result in one piece.',
    'If this prompt also asks you to ask me clarifying questions, ask them before the first step.',
    '</INTERACTIVE_STEPS>',
  ].join('\n');
}

/**
 * The text a prompt hands out: the block, a blank line, then the prompt. An
 * empty prompt stays empty, and a prompt that already carries a block, its own
 * included, is left alone, so no text ever has two.
 */
export function applyInteractiveSteps(text: string, on: boolean): string {
  if (!on || !text.trim()) return text;
  if (/(^|\n)\s*<INTERACTIVE_STEPS>\s*\n/.test(text)) return text;
  return `${INTERACTIVE_STEPS_BLOCK}\n\n${text}`;
}

/** Off unless this browser has stored an explicit "on". */
export function loadInteractiveSteps(): boolean {
  try {
    return window.localStorage.getItem(INTERACTIVE_STEPS_KEY) === 'true';
  } catch (err) {
    console.error('Interactive Steps: could not read the setting on this device:', err);
    return false;
  }
}

/** False when the browser refused the write, so the caller can say so. */
export function saveInteractiveSteps(on: boolean): boolean {
  try {
    window.localStorage.setItem(INTERACTIVE_STEPS_KEY, on ? 'true' : 'false');
    return true;
  } catch (err) {
    console.error('Interactive Steps: could not save the setting on this device:', err);
    return false;
  }
}
