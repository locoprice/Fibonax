import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { joinPrompts } from '@/lib/joinItems';
import { promptsFromJson } from '@/lib/promptIo';
import { cleanQuestions, questionsOf, withQuestions } from '@/lib/promptQuestions';
import { ASK_USER_QUESTIONS_SECTION, assembleBlocks, foldReasoningIntoConstraints } from '@/lib/promptUtils';
import { promptFormSchema } from '@/types/schemas';
import { loadStepsModule } from './phoneSteps';
import type { Prompt, PromptBlock } from '@/types/database';

// "Your own questions" under Ask me questions first. They live on the
// Objective block and reach the AI as the first thing it asks.

const BLOCKS: PromptBlock[] = [
  { type: 'role', content: 'You are an editor.', enabled: true },
  { type: 'objective', content: 'Write a reply.', enabled: true },
];
const ASKED = withQuestions(BLOCKS, ['Who will read this?', '  ', ' How long\nshould it be? ']);
const TEXT = '## Role\nYou are an editor.\n\n## Objective\nWrite a reply.';

describe('own questions on the blocks', () => {
  it('keeps each on one line and drops the blank ones', () => {
    expect(cleanQuestions(['', ' a\n b ', '\t'])).toEqual(['a b']);
    expect(questionsOf(ASKED)).toEqual(['Who will read this?', 'How long should it be?']);
  });

  it('leaves no key behind when the last question is removed', () => {
    expect(withQuestions(ASKED, [])).toEqual(BLOCKS);
  });

  it('reads nothing from a prompt without blocks or with a stray value', () => {
    expect(questionsOf(null)).toEqual([]);
    expect(questionsOf([{ type: 'objective', questions: 'What?' }])).toEqual([]);
    expect(questionsOf([{ type: 'objective', questions: [1, 'What?', null] }])).toEqual(['What?']);
  });

  it('survives the form check and the retired Reasoning block', () => {
    expect(promptFormSchema.shape.blocks.parse(ASKED)).toEqual(ASKED);
    const folded = foldReasoningIntoConstraints([...ASKED, { type: 'reasoning', content: 'Think.', enabled: true }]);
    expect(questionsOf(folded)).toEqual(questionsOf(ASKED));
  });
});

describe('own questions in the prompt text', () => {
  it('asks them first, in order, before the questions of the AI', () => {
    expect(assembleBlocks(ASKED, { askUserQuestions: true })).toBe(
      `${TEXT}\n\n## Questions\nBefore you start, ask me these questions first, in this order:\n` +
        '1. Who will read this?\n2. How long should it be?\n' +
        'Then ask me clarifying questions about anything else you need to know to do this task well.\n' +
        'Ask one question at a time and wait for my answer, so I can respond easily.\n' +
        'Ask no more than 5 questions of your own.\n' +
        'Once you have enough information, ask me to confirm before you give the final result.',
    );
  });

  it('stays out of the text while the switch is off', () => {
    expect(assembleBlocks(ASKED)).toBe(TEXT);
  });

  it('changes nothing for a prompt without any', () => {
    expect(assembleBlocks(BLOCKS, { askUserQuestions: true })).toBe(`${TEXT}\n\n${ASK_USER_QUESTIONS_SECTION}`);
  });

  it('is written the same way by the phone', () => {
    const html = readFileSync(resolve(process.cwd(), 'public/mobile/index.html'), 'utf8');
    const source = html.slice(html.indexOf('var EDIT_ASK_SECTION='), html.indexOf('/* The parts of a prompt the phone can show'));
    const phone = runInNewContext(`${source};editAssembleBlocks`, { SBInteractiveSteps: loadStepsModule() }) as (b: PromptBlock[], ask: boolean) => string;
    const untidy = BLOCKS.map((b) => (b.type === 'objective' ? { ...b, questions: [' a\n b ', '', 'c'] } : b));
    for (const blocks of [BLOCKS, ASKED, untidy]) {
      expect(phone(blocks, true)).toBe(assembleBlocks(blocks, { askUserQuestions: true }));
      expect(phone(blocks, false)).toBe(assembleBlocks(blocks));
    }
  });
});

describe('own questions elsewhere', () => {
  it('come back from an exported file', () => {
    const { valid } = promptsFromJson([{ name: 'Reply', blocks: ASKED, ask_user_questions: true }]);
    expect(valid[0]?.blocks).toEqual(ASKED);
    expect(valid[0]?.content).toContain('1. Who will read this?');
  });

  it('are joined once each, from the prompts that ask', () => {
    const prompt = (blocks: PromptBlock[], ask: boolean) =>
      ({ name: 'P', content: '', blocks, ask_user_questions: ask, temperature: null, folder_id: null, organization_id: null }) as unknown as Prompt;
    const seed = joinPrompts([
      prompt(ASKED, true),
      prompt(withQuestions(BLOCKS, ['Who will read this?', 'By when?']), true),
      prompt(withQuestions(BLOCKS, ['Switched off?']), false),
    ]);
    expect(questionsOf(seed.blocks)).toEqual(['Who will read this?', 'How long should it be?', 'By when?']);
  });
});
