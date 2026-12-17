import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { cleanUsageDescription, USAGE_DESCRIPTION_MAX } from '@/lib/usageDescription';
import { buildPaletteItems } from '@/lib/commandPalette';
import { buildPromptFile, promptsFromJson, type PromptExportSource } from '@/lib/promptIo';
import type { Prompt, SnippetRow } from '@/types/database';

// Usage description: one short note on when to use a snippet or a prompt.
// Null is "no note", the note is searchable, and it survives export/import.

const require = createRequire(import.meta.url);
const search = require(resolve(__dirname, '../../../extension/shared/asset-search.js')) as {
  look: (q: string, a: Record<string, unknown>) => { rank: number; why: { kind: string } | null } | null;
};

function snippet(over: Partial<SnippetRow> = {}): SnippetRow {
  return {
    organization_id: null, review_status: 'approved', reviewed_by: null, reviewed_at: null,
    id: 's1', user_id: 'u1', name: 'FIRST REPLY', content: 'Thanks for writing, I will be back shortly.',
    bodies: { EN: 'Thanks for writing, I will be back shortly.' }, triggers: ['first'],
    is_formula: false, formula: null, variables: {}, folder_id: null, language: 'EN',
    lang_group_id: null, notion_page_id: null, pinned: false, is_active: true, check_unfinished: true,
    alternative_queries: [], usage_description: 'Use as a first reply when a new lead arrives',
    updated_at: '2026-12-12T00:00:00Z', updated_by: 'u1', folder_name: null, usage_count: 0,
    is_malformed: false, created_at: '2026-12-12T00:00:00Z', last_used_at: null,
    ...over,
  };
}

function prompt(over: Partial<Prompt> = {}): Prompt {
  return {
    organization_id: null, review_status: 'approved', reviewed_by: null, reviewed_at: null,
    id: 'p1', user_id: 'u1', name: 'CALM REPLY', content: 'Write a calm reply.', shortcut: null,
    type: 'one-shot', strategy_type: null, thinking_mode: null, preferred_model: null,
    complexity_level: null, intent_category: null, output_type: null, blocks: null,
    ask_user_questions: false, temperature: null, usage_description: 'Use when a customer is upset',
    folder_id: null, notion_page_id: null, pinned: false, updated_at: '2026-12-12T00:00:00Z',
    updated_by: 'u1', last_used_at: null, created_at: null, usage_count: 0, is_malformed: false,
    ...over,
  };
}

describe('cleanUsageDescription', () => {
  it('stores nothing as null, never as an empty string', () => {
    expect(cleanUsageDescription(null)).toBeNull();
    expect(cleanUsageDescription(undefined)).toBeNull();
    expect(cleanUsageDescription('')).toBeNull();
    expect(cleanUsageDescription('   \n  ')).toBeNull();
  });

  it('keeps one line, trimmed, capped at the limit', () => {
    expect(cleanUsageDescription('  Use  when\na lead\r\narrives  ')).toBe('Use when a lead arrives');
    const long = cleanUsageDescription('word '.repeat(100));
    expect(long).not.toBeNull();
    expect(long!.length).toBeLessThanOrEqual(USAGE_DESCRIPTION_MAX);
    expect(long!.endsWith(' ')).toBe(false);
  });
});

describe('search reads the note', () => {
  const library = {
    folders: [], spaces: [], items: [],
    snippetLabels: () => [], promptLabels: () => [], personName: () => 'You',
  };

  it('finds a snippet and a prompt by words only their note holds, and says so', () => {
    const items = buildPaletteItems({ ...library, snippets: [snippet()], prompts: [prompt()] });
    const s = items.find((i) => i.kind === 'snippet')!;
    const p = items.find((i) => i.kind === 'prompt')!;
    const foundS = search.look('lead', { shown: [s.title, s.shortcut], text: s.text });
    const foundP = search.look('upset', { shown: [p.title, p.shortcut], text: p.text });
    expect(foundS?.why?.kind).toBe('Text');
    expect(foundP?.why?.kind).toBe('Text');
    expect(s.text[0]).toBe('Use as a first reply when a new lead arrives');
    expect(p.text[0]).toBe('Use when a customer is upset');
  });

  it('adds nothing for an item with no note', () => {
    const items = buildPaletteItems({
      ...library,
      snippets: [snippet({ usage_description: null })],
      prompts: [prompt({ usage_description: null })],
    });
    expect(items.find((i) => i.kind === 'prompt')!.text).toEqual(['Write a calm reply.']);
    expect(search.look('lead', { shown: ['FIRST REPLY'], text: items[0]!.text })).toBeNull();
  });
});

describe('prompt files keep the note', () => {
  it('round-trips through export and import', () => {
    const source: PromptExportSource = prompt();
    const file = JSON.parse(JSON.stringify(buildPromptFile([source]))) as unknown;
    const back = promptsFromJson(file);
    expect(back.valid[0]?.usage_description).toBe('Use when a customer is upset');
  });

  it('imports an older file with no note as no note', () => {
    const back = promptsFromJson({ prompts: [{ name: 'X', content: 'Do it.' }] });
    expect(back.valid[0]?.usage_description).toBeNull();
  });
});
