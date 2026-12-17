import { useMemo } from 'react';
import { create } from 'zustand';
import type {
  Prompt,
  PromptVersion,
  Folder,
  FolderShareInfo,
  StrategyType,
  PreferredModel,
  ComplexityLevel,
  IntentCategory,
  OutputType,
} from '@/types/database';
import { promptsApi } from '@/lib/api/promptsApi';
import { foldersApi } from '@/lib/api/foldersApi';
import { permissionsApi } from '@/lib/api/permissionsApi';
import type { ImportBatchResult } from '@/lib/fileIo';
import { buildFolderShares } from '@/lib/folderShares';
import { matchesLabelFilter } from '@/lib/labelUtils';
import { expandWithDescendants } from '@/lib/labelTree';
import { useLabelStore } from '@/stores/labelStore';
import { useTeamLastUseStore } from '@/stores/teamLastUseStore';
import { sortPrompts, type PromptSortColumn } from '@/lib/promptSort';
import { nextSort, type SortDir } from '@/lib/sortToggle';
import { reviewApi } from '@/lib/api/reviewApi';
import type { NewItemOptions, ReviewStatus } from '@/lib/reviewStatus';
import type { PromptFormValues, FolderFormValues } from '@/types/schemas';

export interface PromptFilters {
  type: 'all' | 'one-shot' | 'few-shot';
  strategy: StrategyType | null;
  intent: IntentCategory | null;
  model: PreferredModel | null;
  complexity: ComplexityLevel | null;
  outputType: OutputType | null;
  /** Label ids narrowing the list; empty = no label filter. Catalog lives in labelStore. */
  labels: string[];
}

// Legacy alias kept for components that read a single `filter` value.
export type PromptFilter = 'all' | 'one-shot' | 'few-shot';

const DEFAULT_FILTERS: PromptFilters = {
  type: 'all',
  strategy: null,
  intent: null,
  model: null,
  complexity: null,
  outputType: null,
  labels: [],
};

interface PromptStore {
  prompts: Prompt[];
  loading: boolean;
  error: string | null;
  filters: PromptFilters;
  /** How the list is ordered; pinned prompts stay on top whichever column is chosen. */
  sortBy: PromptSortColumn;
  sortDir: SortDir;
  /** Set of prompt IDs currently awaiting a Notion push. */
  notionPushingIds: Set<string>;
  /** Folders (shared with snippets) for grouping prompts + team sharing. */
  folders: Folder[];
  /** Per-folder sharing status (shared/team) for the folder-tree badges. */
  folderShares: Map<string, FolderShareInfo>;
  /** Selected folder filter; null = "All prompts". */
  selectedFolderId: string | null;
  /** IDs of the cards ticked for a bulk action. */
  selectedIds: Set<string>;
  bulkMoving: boolean;
  bulkDeleting: boolean;
  toggleSelectPrompt: (id: string) => void;
  clearSelection: () => void;
  bulkMovePrompts: (ids: string[], folderId: string | null) => Promise<void>;
  bulkDeletePrompts: (ids: string[]) => Promise<void>;
  load: () => Promise<void>;
  setFilters: (patch: Partial<PromptFilters>) => void;
  setSortBy: (column: PromptSortColumn) => void;
  resetFilters: () => void;
  clearError: () => void;
  setSelectedFolder: (id: string | null) => void;
  addPrompt: (payload: PromptFormValues, options?: NewItemOptions) => Promise<Prompt>;
  /** Adds the prompts of an imported file, the twin of `importSnippets`. */
  importPrompts: (items: PromptFormValues[]) => Promise<ImportBatchResult>;
  editPrompt: (id: string, patch: Partial<PromptFormValues>) => Promise<Prompt>;
  /**
   * The editor's save: writes the prompt and records what it said, in one
   * transaction (HISTORY-001). `editPrompt` stays for small patches that are
   * not worth a version, such as pinning or a folder move.
   */
  editPromptWithVersion: (
    id: string,
    values: PromptFormValues,
    editNote?: string,
  ) => Promise<Prompt>;
  /** Saved versions of `versionsPromptId`, newest first. */
  versions: PromptVersion[];
  versionsPromptId: string | null;
  versionsLoading: boolean;
  loadPromptVersions: (promptId: string) => Promise<void>;
  /** Saves an older version's text back as the newest version. */
  restorePromptVersion: (promptId: string, version: PromptVersion) => Promise<void>;
  removePrompt: (id: string) => Promise<void>;
  /** Toggle the pinned flag on a prompt. Optimistic; rolls back on failure. */
  togglePin: (id: string) => Promise<void>;
  /** Set the review status (AI-KNOWLEDGE P2). Same contract as the snippet store's. */
  setReviewStatus: (id: string, status: ReviewStatus) => Promise<void>;
  markUsed: (id: string) => void;
  /** Create a folder and add it to the store. */
  addFolder: (payload: FolderFormValues) => Promise<Folder>;
  /** Rename / change icon of a folder. */
  editFolder: (id: string, patch: Partial<FolderFormValues>) => Promise<Folder>;
  /** Delete a folder; its prompts drop back to "no folder". */
  removeFolder: (id: string) => Promise<void>;
  /**
   * Push (or re-push) a prompt to the shared team Notion DB via Edge Function.
   * Idempotent: updates the existing Notion page when one is already linked.
   */
  pushPromptToNotion: (id: string) => Promise<void>;
  // Legacy compat — reads/writes filters.type
  filter: PromptFilter;
  setFilter: (f: PromptFilter) => void;
}

export const usePromptStore = create<PromptStore>((set, get) => ({
  prompts: [],
  loading: false,
  error: null,
  filters: DEFAULT_FILTERS,
  sortBy: 'updated_at',
  sortDir: 'desc',
  notionPushingIds: new Set<string>(),
  folders: [],
  folderShares: new Map<string, FolderShareInfo>(),
  selectedFolderId: null,
  selectedIds: new Set<string>(),
  bulkMoving: false,
  bulkDeleting: false,
  versions: [],
  versionsPromptId: null,
  versionsLoading: false,

  // Legacy shim
  get filter() {
    return get().filters.type;
  },
  setFilter: (f) => set((s) => ({ filters: { ...s.filters, type: f } })),

  load: async () => {
    set({ loading: true, error: null });
    // Folder share-status powers the tree badges. Fetched in parallel but kept
    // strictly NON-FATAL: a grants failure must never block the prompt list.
    // Mirrors snippetStore.load.
    const sharesPromise = permissionsApi
      .listAllGrants()
      .then(buildFolderShares)
      .catch(() => new Map<string, FolderShareInfo>());
    try {
      const [folders, prompts] = await Promise.all([
        foldersApi.listFolders(),
        promptsApi.listPrompts(),
      ]);
      set({ folders, prompts, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load prompts',
      });
    }
    set({ folderShares: await sharesPromise });
  },

  setFilters: (patch) =>
    set((s) => ({ filters: { ...s.filters, ...patch } })),

  setSortBy: (column) => set((s) => nextSort(s, column)),

  resetFilters: () => set({ filters: DEFAULT_FILTERS, selectedFolderId: null }),

  clearError: () => set({ error: null }),

  setSelectedFolder: (id) => set({ selectedFolderId: id }),

  addPrompt: async (payload, options) => {
    try {
      const row = await promptsApi.createPrompt(payload, options);
      set((s) => ({ prompts: [row, ...s.prompts], error: null }));
      return row;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create prompt' });
      throw err;
    }
  },

  importPrompts: async (items) => {
    const created: Prompt[] = [];
    let failed = 0;
    // One at a time: a prompt that cannot be saved is counted, the rest still go in.
    for (const item of items) {
      try {
        created.push(await promptsApi.createPrompt(item));
      } catch {
        failed++;
      }
    }
    if (created.length > 0) set((s) => ({ prompts: [...created.reverse(), ...s.prompts] }));
    return { imported: created.length, failed };
  },

  editPromptWithVersion: async (id, values, editNote) => {
    try {
      await promptsApi.saveWithVersion(id, values, editNote);
      // Refetched rather than patched in place: the RPC stamps updated_at and
      // updated_by, and rebuilding those here would be a second copy of rules
      // the database already owns.
      const rows = await promptsApi.listPrompts();
      set({ prompts: rows, error: null });
      const saved = rows.find((p) => p.id === id);
      if (!saved) throw new Error('Prompt not found after saving');
      return saved;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to update prompt' });
      throw err;
    }
  },

  loadPromptVersions: async (promptId) => {
    set({ versionsLoading: true, versionsPromptId: promptId });
    try {
      set({ versions: await promptsApi.listVersions(promptId) });
    } catch (err) {
      set({
        versions: [],
        error: err instanceof Error ? err.message : 'Failed to load version history',
      });
    } finally {
      set({ versionsLoading: false });
    }
  },

  restorePromptVersion: async (promptId, version) => {
    const current = get().prompts.find((p) => p.id === promptId);
    if (!current) throw new Error('Prompt not found');
    await promptsApi.restoreVersion(promptId, version, current);
    await get().loadPromptVersions(promptId);
    set({ prompts: await promptsApi.listPrompts() });
  },

  editPrompt: async (id, patch) => {
    try {
      const row = await promptsApi.updatePrompt(id, patch);
      set((s) => ({
        prompts: s.prompts
          .map((p) => (p.id === id ? row : p))
          .sort((a, b) => (a.updated_at < b.updated_at ? 1 : -1)),
        error: null,
      }));
      return row;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to update prompt' });
      throw err;
    }
  },

  toggleSelectPrompt: (id) =>
    set((s) => {
      const next = new Set(s.selectedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { selectedIds: next };
    }),

  clearSelection: () => set({ selectedIds: new Set<string>() }),

  bulkMovePrompts: async (ids, folderId) => {
    if (ids.length === 0) return;
    const preState = get().prompts;
    set((s) => ({
      prompts: s.prompts.map((p) => (ids.includes(p.id) ? { ...p, folder_id: folderId } : p)),
      bulkMoving: true,
    }));
    try {
      await promptsApi.bulkMovePrompts(ids, folderId);
      // Read back: moving into a team folder changes who owns the row.
      set({
        prompts: await promptsApi.listPrompts(),
        selectedIds: new Set<string>(),
        bulkMoving: false,
        error: null,
      });
    } catch (err) {
      set({
        prompts: preState,
        bulkMoving: false,
        error: err instanceof Error ? err.message : 'Failed to move prompts',
      });
      throw err;
    }
  },

  bulkDeletePrompts: async (ids) => {
    if (ids.length === 0) return;
    const preState = get().prompts;
    set((s) => ({
      prompts: s.prompts.filter((p) => !ids.includes(p.id)),
      bulkDeleting: true,
    }));
    try {
      await promptsApi.bulkDeletePrompts(ids);
      set({ selectedIds: new Set<string>(), bulkDeleting: false, error: null });
    } catch (err) {
      set({
        prompts: preState,
        bulkDeleting: false,
        error: err instanceof Error ? err.message : 'Failed to delete prompts',
      });
      throw err;
    }
  },

  removePrompt: async (id) => {
    try {
      await promptsApi.deletePrompt(id);
      set((s) => {
        const selectedIds = new Set(s.selectedIds);
        selectedIds.delete(id);
        return { prompts: s.prompts.filter((p) => p.id !== id), selectedIds, error: null };
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to delete prompt' });
      throw err;
    }
  },

  addFolder: async (payload) => {
    try {
      const folder = await foldersApi.createFolder(payload);
      set((s) => ({ folders: [...s.folders, folder], error: null }));
      return folder;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to create folder' });
      throw err;
    }
  },

  editFolder: async (id, patch) => {
    try {
      const folder = await foldersApi.updateFolder(id, patch);
      set((s) => ({
        folders: s.folders.map((f) => (f.id === id ? folder : f)),
        error: null,
      }));
      return folder;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to update folder' });
      throw err;
    }
  },

  removeFolder: async (id) => {
    try {
      await foldersApi.deleteFolder(id);
      set((s) => ({
        folders: s.folders.filter((f) => f.id !== id),
        // Mirror the server-side reassignment: prompts in this folder drop back
        // to "no folder" in memory.
        prompts: s.prompts.map((p) =>
          p.folder_id === id ? { ...p, folder_id: null } : p,
        ),
        // Clear the folder selection if it was the one we just removed.
        selectedFolderId: s.selectedFolderId === id ? null : s.selectedFolderId,
        error: null,
      }));
    } catch (err) {
      set({ error: err instanceof Error ? err.message : 'Failed to delete folder' });
      throw err;
    }
  },

  setReviewStatus: async (id, status) => {
    const stamp = await reviewApi.setStatus('prompt', id, status);
    set((s) => ({ prompts: s.prompts.map((p) => (p.id === id ? { ...p, ...stamp } : p)) }));
  },

  togglePin: async (id) => {
    const target = get().prompts.find((p) => p.id === id);
    if (!target) return;
    const next = !target.pinned;
    // Optimistic update.
    set((s) => ({
      prompts: s.prompts.map((p) => (p.id === id ? { ...p, pinned: next } : p)),
    }));
    try {
      const row = await promptsApi.setPinned(id, next);
      set((s) => ({
        prompts: s.prompts.map((p) => (p.id === id ? row : p)),
        error: null,
      }));
    } catch (err) {
      // Rollback on failure.
      set((s) => ({
        prompts: s.prompts.map((p) =>
          p.id === id ? { ...p, pinned: target.pinned } : p,
        ),
        error: err instanceof Error ? err.message : 'Failed to toggle pin',
      }));
      throw err;
    }
  },

  markUsed: (id) => {
    // Optimistic bump so the card updates on click, then reconciled against the
    // count the RPC actually committed — concurrent uses from another surface
    // make the local guess drift, and the server total is the truth.
    const now = new Date().toISOString();
    set((s) => ({
      prompts: s.prompts.map((p) =>
        p.id === id ? { ...p, last_used_at: now, usage_count: p.usage_count + 1 } : p,
      ),
    }));
    // A prompt in a team folder says who used it last: you, from now.
    const used = get().prompts.find((p) => p.id === id);
    if (used?.organization_id && used.folder_id) useTeamLastUseStore.getState().markUsed('prompt', id);
    void promptsApi
      .markUsed(id)
      .then(({ usage_count, last_used_at }) => {
        set((s) => ({
          prompts: s.prompts.map((p) =>
            p.id === id ? { ...p, usage_count, last_used_at } : p,
          ),
        }));
      })
      .catch((err: unknown) => {
        // Roll the optimistic bump back rather than leaving an inflated count.
        set((s) => ({
          prompts: s.prompts.map((p) =>
            p.id === id ? { ...p, usage_count: Math.max(0, p.usage_count - 1) } : p,
          ),
          error: err instanceof Error ? err.message : 'Failed to record prompt usage',
        }));
        // The "Last used by" line goes back to what the server holds.
        if (used?.organization_id && used.folder_id) void useTeamLastUseStore.getState().refresh();
      });
  },

  pushPromptToNotion: async (id) => {
    set((s) => ({ notionPushingIds: new Set([...s.notionPushingIds, id]) }));
    try {
      const { notion_page_id } = await promptsApi.pushToNotion(id);
      set((s) => ({
        prompts: s.prompts.map((p) => (p.id === id ? { ...p, notion_page_id } : p)),
        notionPushingIds: new Set([...s.notionPushingIds].filter((x) => x !== id)),
        error: null,
      }));
    } catch (err) {
      set((s) => ({
        notionPushingIds: new Set([...s.notionPushingIds].filter((x) => x !== id)),
        error: err instanceof Error ? err.message : 'Failed to push prompt to Notion',
      }));
      throw err;
    }
  },
}));

/** The list's sort, filters and folder as one string: a change re-sorts a held list (lib/frozenOrder.ts). */
export function usePromptListView(): string {
  const filters = usePromptStore((s) => s.filters);
  const selectedFolderId = usePromptStore((s) => s.selectedFolderId);
  const sortBy = usePromptStore((s) => s.sortBy);
  const sortDir = usePromptStore((s) => s.sortDir);
  return JSON.stringify([sortBy, sortDir, selectedFolderId, filters]);
}

export function useFilteredPrompts(): Prompt[] {
  const prompts = usePromptStore((s) => s.prompts);
  const filters = usePromptStore((s) => s.filters);
  const selectedFolderId = usePromptStore((s) => s.selectedFolderId);
  const sortBy = usePromptStore((s) => s.sortBy);
  const sortDir = usePromptStore((s) => s.sortDir);
  // Assignments live in labelStore because the vocabulary is shared with
  // snippets; only the active selection above is per-surface.
  const labelAssignments = useLabelStore((s) => s.promptLabels);
  const labelCatalog = useLabelStore((s) => s.labels);

  // Picking a parent label also lists what is tagged only with its sub-labels.
  // Expanded once per render, not inside the per-prompt filter below.
  const labelScope = useMemo(
    () => expandWithDescendants(labelCatalog, filters.labels),
    [labelCatalog, filters.labels],
  );

  return useMemo(() => {
    const list = prompts.filter((p) => {
      if (selectedFolderId !== null && p.folder_id !== selectedFolderId) return false;
      if (!matchesLabelFilter(p.id, labelScope, labelAssignments)) return false;
      if (filters.type !== 'all' && p.type !== filters.type) return false;
      if (filters.strategy && p.strategy_type !== filters.strategy) return false;
      if (filters.intent && p.intent_category !== filters.intent) return false;
      if (filters.model && p.preferred_model !== filters.model) return false;
      if (filters.complexity && p.complexity_level !== filters.complexity) return false;
      if (filters.outputType && p.output_type !== filters.outputType) return false;
      return true;
    });
    return sortPrompts(list, sortBy, sortDir);
  }, [
    prompts,
    filters,
    selectedFolderId,
    labelAssignments,
    labelScope,
    sortBy,
    sortDir,
  ]);
}

export function useActiveFilterCount(): number {
  const filters = usePromptStore((s) => s.filters);
  const selectedFolderId = usePromptStore((s) => s.selectedFolderId);
  let count = 0;
  if (selectedFolderId !== null) count++;
  if (filters.type !== 'all') count++;
  if (filters.strategy) count++;
  if (filters.intent) count++;
  if (filters.model) count++;
  if (filters.complexity) count++;
  if (filters.outputType) count++;
  if (filters.labels.length > 0) count++;
  return count;
}
