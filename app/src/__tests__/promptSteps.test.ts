import { describe, expect, it } from 'vitest';
import { INTERACTIVE_STEPS_BLOCK, applyInteractiveSteps, stepsOf } from '@/lib/interactiveSteps';
import { joinPrompts } from '@/lib/joinItems';
import { promptsFromJson } from '@/lib/promptIo';
import { STEP_EXAMPLES, stepsSummary, withSteps } from '@/lib/promptSteps';
import { withQuestions } from '@/lib/promptQuestions';
import { assembleBlocks, foldReasoningIntoConstraints } from '@/lib/promptUtils';
import { promptFormSchema } from '@/types/schemas';
import type { Prompt, PromptBlock, PromptStep } from '@/types/database';

// "Your own steps" under Interactive Steps. They live on the Objective block
// and are written at the end of the prompt's text while the switch is on.

const BLOCKS: PromptBlock[] = [
  { type: 'role', content: 'You are an editor.', enabled: true },
  { type: 'objective', content: 'Write a reply.', enabled: true },
];
const TEXT = '## Role\nYou are an editor.\n\n## Objective\nWrite a reply.';
const LIST: PromptStep[] = [
  { text: 'Suggest an opening line', then: 'choose' },
  { text: ' Write the\ndraft ', then: 'wait' },
  { text: '  ', then: 'wait' },
  { text: 'Make it shorter', then: 'go' },
  { text: 'Check the spelling', then: 'go' },
];
const STEPPED = withSteps(BLOCKS, { on: true, list: LIST });
const read = (blocks: PromptBlock[]) => assembleBlocks(blocks, { interactiveSteps: true });

describe('own steps on the blocks', () => {
  it('keeps each on one line and drops the blank ones', () => {
    expect(stepsOf(STEPPED).list.map((s) => s.text)).toEqual([
      'Suggest an opening line', 'Write the draft', 'Make it shorter', 'Check the spelling',
    ]);
  });

  it('keeps the steps while the switch is off, and no key without any', () => {
    const off = withSteps(STEPPED, { on: false, list: LIST });
    expect(stepsOf(off)).toEqual({ on: false, list: stepsOf(STEPPED).list });
    expect(withSteps(off, { on: false, list: [] })).toEqual(BLOCKS);
  });

  it('reads stray values as nothing, and an unknown ending as a stop', () => {
    expect(stepsOf(null)).toEqual({ on: false, list: [] });
    expect(stepsOf([{ type: 'objective', steps: 'yes' }])).toEqual({ on: false, list: [] });
    expect(stepsOf([{ type: 'objective', steps: { on: 1, list: [null, 'x', { text: 'A', then: 'later' }] } }])).toEqual({
      on: false, list: [{ text: 'A', then: 'wait' }],
    });
  });

  it('survives own questions, the form check and the retired Reasoning block', () => {
    expect(stepsOf(withQuestions(STEPPED, ['Who?']))).toEqual(stepsOf(STEPPED));
    expect(promptFormSchema.shape.blocks.parse(STEPPED)).toEqual(STEPPED);
    const folded = foldReasoningIntoConstraints([...STEPPED, { type: 'reasoning', content: 'Think.', enabled: true }]);
    expect(stepsOf(folded)).toEqual(stepsOf(STEPPED));
  });
});

describe('own steps in the prompt text', () => {
  it('lists them in order, each with what the AI does next', () => {
    expect(read(STEPPED)).toBe(
      `${TEXT}\n\n<INTERACTIVE_STEPS>\nWork through this task with me in these steps, in this order:\n` +
        '1. Suggest an opening line\n' +
        '   Give me 3 different versions of it, then stop and wait for me to choose one.\n' +
        '2. Write the draft\n   Then stop and wait for my answer.\n' +
        '3. Make it shorter\n   Then go straight on to the next step.\n' +
        '4. Check the spelling\n   Then finish.\n' +
        'Show the result of each step. When a step tells you to stop, end your reply there.\n' +
        'Apply any change I ask for before you go on.\n' +
        'After the last step, give me the complete final result in one piece.\n' +
        'If this prompt also asks you to ask me clarifying questions, ask them before the first step.\n' +
        '</INTERACTIVE_STEPS>',
    );
  });

  it('lets the AI plan when there are none, and adds nothing while off', () => {
    expect(read(withSteps(BLOCKS, { on: true, list: [] }))).toBe(`${TEXT}\n\n${INTERACTIVE_STEPS_BLOCK}`);
    expect(read(withSteps(BLOCKS, { on: false, list: LIST }))).toBe(TEXT);
    expect(read(BLOCKS)).toBe(TEXT);
  });

  it('never gets a second block from the setting for every prompt', () => {
    expect(applyInteractiveSteps(read(STEPPED), true)).toBe(read(STEPPED));
    expect(applyInteractiveSteps(TEXT, true)).toBe(`${INTERACTIVE_STEPS_BLOCK}\n\n${TEXT}`);
  });
});

describe('own steps elsewhere', () => {
  it('come back from an exported file', () => {
    const { valid } = promptsFromJson([{ name: 'Reply', blocks: STEPPED }]);
    expect(valid[0]?.blocks).toEqual(STEPPED);
    expect(valid[0]?.content).toContain('1. Suggest an opening line');
  });

  it('are joined in order, from the prompts that have them on', () => {
    const prompt = (blocks: PromptBlock[]) =>
      ({ name: 'P', content: '', blocks, ask_user_questions: false, temperature: null, folder_id: null, organization_id: null }) as unknown as Prompt;
    const one = (text: string, on: boolean) => prompt(withSteps(BLOCKS, { on, list: [{ text, then: 'wait' }] }));
    const joined = stepsOf(joinPrompts([one('A', true), one('B', false), one('C', true)]).blocks);
    expect(joined).toEqual({ on: true, list: [{ text: 'A', then: 'wait' }, { text: 'C', then: 'wait' }] });
    expect(stepsOf(joinPrompts([prompt(BLOCKS), prompt(BLOCKS)]).blocks).on).toBe(false);
  });
});

describe('the words in the editor', () => {
  it('says how often the AI stops', () => {
    expect(stepsSummary([{ text: ' ', then: 'wait' }])).toBe('Leave this empty and the AI plans the steps with you.');
    expect(stepsSummary([{ text: 'A', then: 'go' }])).toBe('The AI goes through every step without stopping.');
    expect(stepsSummary([{ text: 'A', then: 'wait' }])).toBe('The AI stops for you once, then gives you the final result.');
    expect(stepsSummary(LIST)).toBe('The AI stops for you 2 times, then gives you the final result.');
  });

  it('offers examples that are ready to save', () => {
    for (const { steps } of STEP_EXAMPLES) {
      expect(stepsOf([{ type: 'objective', steps: { on: true, list: steps } }]).list).toEqual(steps);
    }
  });
});
