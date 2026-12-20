import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SbMemoryChunkApi } from '@/lib/memoryChunk';

// Import what your AI knows: the answer an AI wrote is saved into one Brain,
// all of it or none of it, marked AI generated, and Undo puts it in the trash.

const api = vi.hoisted(() => ({
  saveItem: vi.fn<(input: { name: string }) => Promise<string>>(),
  trashItem: vi.fn<(id: string) => Promise<void>>(),
  spaceTotals: vi.fn(() => Promise.resolve(new Map())),
  listItems: vi.fn(() => Promise.resolve([])),
}));

vi.mock('@/lib/api/memoryApi', () => ({ memoryApi: api }));

const { useMemoryStore } = await import('@/stores/memoryStore');

const chunker = createRequire(import.meta.url)(
  resolve(process.cwd(), '..', 'extension', 'shared', 'memory-chunk.js'),
) as SbMemoryChunkApi;

const ANSWER = 'Here you go:\n```\n## About me\n- Works from home\n\n## Goals\n- Ship v2\n```';

describe('Import what your AI knows', () => {
  beforeEach(() => {
    api.saveItem.mockReset();
    api.trashItem.mockReset();
    api.trashItem.mockResolvedValue(undefined);
  });

  it('saves one item per heading into the Brain, marked AI generated', async () => {
    let n = 0;
    api.saveItem.mockImplementation(() => Promise.resolve(`id-${++n}`));
    const items = chunker.aiImportItems(ANSWER, new Date(2026, 11, 20, 9, 0, 0));
    const ids = await useMemoryStore.getState().importAiAnswer('brain-1', items);

    expect(ids).toEqual(['id-1', 'id-2']);
    expect(api.saveItem).toHaveBeenCalledTimes(2);
    expect(api.saveItem.mock.calls[0]?.[0]).toMatchObject({
      space_id: 'brain-1',
      name: 'About me · 2026-12-20 09:00:00',
      body: '- Works from home',
      kind: 'fact',
      reviewStatus: 'ai_generated',
    });
    expect(api.trashItem).not.toHaveBeenCalled();
  });

  it('leaves nothing behind when one item is refused', async () => {
    api.saveItem.mockResolvedValueOnce('id-1').mockRejectedValueOnce(new Error('"Goals" already exists.'));
    const items = chunker.aiImportItems(ANSWER);

    await expect(useMemoryStore.getState().importAiAnswer('brain-1', items)).rejects.toThrow('already exists');
    expect(api.trashItem).toHaveBeenCalledWith('id-1');
  });

  it('Undo moves every imported item to the trash', async () => {
    await useMemoryStore.getState().trashImported(['id-1', 'id-2']);
    expect(api.trashItem.mock.calls.map((call) => call[0])).toEqual(['id-1', 'id-2']);
  });
});
