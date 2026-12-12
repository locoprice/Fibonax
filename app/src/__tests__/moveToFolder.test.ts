import { beforeEach, describe, expect, it, vi } from 'vitest';

// Move to folder in the item menu of a snippet row and a prompt card.
//
// A snippet row stands for every language variant, so the row's move takes
// them all to the folder together and leaves the bulk selection alone. The
// bulk bar's move keeps clearing it. A refused move puts the rows back.

// Mocks are hoisted above the store imports by vitest.
vi.mock('@/lib/api/promptsApi', () => ({
  promptsApi: {
    listPrompts: vi.fn().mockResolvedValue([]),
    createPrompt: vi.fn(),
    updatePrompt: vi.fn(),
    deletePrompt: vi.fn(),
    setPinned: vi.fn(),
    markUsed: vi.fn(),
    pushToNotion: vi.fn(),
  },
}));

vi.mock('@/lib/api/revisionsApi', () => ({
  revisionsApi: { listRevisions: vi.fn(), saveWithRevision: vi.fn() },
}));

vi.mock('@/lib/api/snippetsApi', () => ({
  snippetsApi: {
    listFolders: vi.fn().mockResolvedValue([]),
    listSnippets: vi.fn().mockResolvedValue([]),
    createSnippet: vi.fn(),
    updateSnippet: vi.fn(),
    deleteSnippet: vi.fn(),
    setPinned: vi.fn(),
    setActive: vi.fn(),
    setCheckUnfinished: vi.fn(),
    duplicateSnippet: vi.fn(),
    createFolder: vi.fn(),
    updateFolder: vi.fn(),
    deleteFolder: vi.fn(),
    pushToNotion: vi.fn(),
    bulkMoveSnippets: vi.fn(),
    bulkDeleteSnippets: vi.fn(),
  },
}));

import { usePromptStore } from '@/stores/promptStore';
import { useSnippetStore } from '@/stores/snippetStore';
import { promptsApi } from '@/lib/api/promptsApi';
import { snippetsApi } from '@/lib/api/snippetsApi';
import type { Prompt, SnippetRow } from '@/types/database';

const PROMPT: Prompt = {
  organization_id: null,
  review_status: 'approved',
  reviewed_by: null,
  reviewed_at: null,
  id: 'p1',
  user_id: 'u1',
  name: 'Reply draft',
  content: 'hello',
  shortcut: null,
  type: 'one-shot',
  strategy_type: null,
  thinking_mode: null,
  preferred_model: null,
  complexity_level: null,
  intent_category: null,
  output_type: null,
  blocks: null,
  ask_user_questions: false,
  temperature: null,
  folder_id: null,
  notion_page_id: null,
  pinned: false,
  updated_at: '2026-01-01T00:00:00Z',
  updated_by: 'u1',
  last_used_at: null,
  created_at: '2026-01-01T00:00:00Z',
  usage_count: 0,
  is_malformed: false,
  usage_description: null,
};

function snippetRow(id: string, lang: SnippetRow['language']): SnippetRow {
  return {
    organization_id: null,
    review_status: 'approved',
    reviewed_by: null,
    reviewed_at: null,
    id,
    user_id: 'u1',
    name: `Greeting ${lang}`,
    content: 'hi',
    bodies: { [lang]: 'hi' },
    triggers: ['greet'],
    is_formula: false,
    formula: null,
    variables: {},
    folder_id: null,
    language: lang,
    lang_group_id: 'grp1',
    notion_page_id: null,
    pinned: false,
    is_active: true,
    check_unfinished: true,
    alternative_queries: [],
    updated_at: '2026-01-01T00:00:00Z',
    updated_by: 'u1',
    folder_name: null,
    usage_count: 0,
    created_at: '2026-01-01T00:00:00Z',
    last_used_at: null,
    is_malformed: false,
    usage_description: null,
  };
}


const FOLDER = {
  id: 'f1',
  user_id: 'u1',
  name: 'Contracts',
  icon: 'folder',
  sort_order: 0,
  updated_at: '2026-01-01T00:00:00Z',
  parent_id: null,
  description: null,
  organization_id: null,
};

const mockBulkMove = vi.mocked(snippetsApi.bulkMoveSnippets);
const mockUpdatePrompt = vi.mocked(promptsApi.updatePrompt);

describe('snippet Move to folder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useSnippetStore.setState({
      snippets: [snippetRow('s-en', 'EN'), snippetRow('s-it', 'IT'), snippetRow('other', 'EN')],
      folders: [FOLDER],
      selectedIds: new Set(['other']),
      bulkMoving: false,
      error: null,
    });
  });

  it('moves every language variant of the row and keeps the selection', async () => {
    mockBulkMove.mockResolvedValue(undefined);

    await useSnippetStore.getState().moveSnippets(['s-en', 's-it'], 'f1');

    expect(mockBulkMove).toHaveBeenCalledWith(['s-en', 's-it'], 'f1');
    const rows = useSnippetStore.getState().snippets;
    expect(rows.filter((r) => r.folder_id === 'f1').map((r) => r.id)).toEqual(['s-en', 's-it']);
    expect(rows.find((r) => r.id === 's-en')?.folder_name).toBe('Contracts');
    expect(rows.find((r) => r.id === 'other')?.folder_id).toBeNull();
    expect([...useSnippetStore.getState().selectedIds]).toEqual(['other']);
  });

  it('takes a snippet out of its folder with null', async () => {
    mockBulkMove.mockResolvedValue(undefined);
    useSnippetStore.setState({
      snippets: [{ ...snippetRow('s-en', 'EN'), folder_id: 'f1', folder_name: 'Contracts' }],
    });

    await useSnippetStore.getState().moveSnippets(['s-en'], null);

    expect(useSnippetStore.getState().snippets[0]).toMatchObject({ folder_id: null, folder_name: null });
  });

  it('puts the rows back when the server refuses', async () => {
    mockBulkMove.mockRejectedValue(new Error('no permission'));

    await expect(useSnippetStore.getState().moveSnippets(['s-en'], 'f1')).rejects.toThrow('no permission');

    expect(useSnippetStore.getState().snippets.every((r) => r.folder_id === null)).toBe(true);
    expect(useSnippetStore.getState().error).toBe('no permission');
  });

  it('still clears the selection after a bulk move', async () => {
    mockBulkMove.mockResolvedValue(undefined);

    await useSnippetStore.getState().bulkMoveSnippets(['other'], 'f1');

    expect(useSnippetStore.getState().selectedIds.size).toBe(0);
    expect(useSnippetStore.getState().bulkMoving).toBe(false);
  });
});

describe('prompt Move to folder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    usePromptStore.setState({ prompts: [{ ...PROMPT }], folders: [FOLDER], error: null });
  });

  it('writes only the folder and shows the saved row', async () => {
    mockUpdatePrompt.mockResolvedValue({ ...PROMPT, folder_id: 'f1' });

    await usePromptStore.getState().editPrompt('p1', { folder_id: 'f1' });

    expect(mockUpdatePrompt).toHaveBeenCalledWith('p1', { folder_id: 'f1' });
    expect(usePromptStore.getState().prompts[0]!.folder_id).toBe('f1');
  });
});
