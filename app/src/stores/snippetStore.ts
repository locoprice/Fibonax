import { create } from 'zustand';
import type { Folder, FolderShareInfo, Snippet, SnippetRevision, SnippetRow } from '@/types/database';
import type { FolderFormValues, SnippetFormValues } from '@/types/schemas';
import { snippetsApi } from '@/lib/api/snippetsApi';
import { permissionsApi } from '@/lib/api/permissionsApi';
import { revisionsApi } from '@/lib/api/revisionsApi';
import { useAuthStore } from '@/stores/authStore';
import { useLabelStore } from '@/stores/labelStore';
import { buildFolderShares } from '@/lib/folderShares';
import { matchesLabelFilter } from '@/lib/labelUtils';
import { subtreeIds } from '@/lib/folderTree';
import { snippetGroupKey } from '@/lib/snippetGrouping';
import { nextSort, type SortDir } from '@/lib/sortToggle';
import { expandWithDescendants } from '@/lib/labelTree';
import { reviewApi } from '@/lib/api/reviewApi';
import type { ImportBatchResult } from '@/lib/fileIo';
import type { NewItemOptions, ReviewStatus } from '@/lib/reviewStatus';
import { cleanUsageDescription } from '@/lib/usageDescription';

export type SortColumn = 'updated_at' | 'usage_count' | 'name';

interface SnippetStore {
  folders: Folder[];
  snippets: SnippetRow[];
  /** Per-folder sharing status (shared/team) for the folder-tree badges. Folders absent from the map are private. */
  folderShares: Map<string, FolderShareInfo>;
  loading: boolean;
  error: string | null;
  selectedFolderId: string | null; // null = "All"
  /** Set of snippet IDs currently awaiting a Notion push. */
  notionPushingIds: Set<string>;
  /** IDs of rows checked in the bulk-selection column. */
  selectedIds: Set<string>;
  sortBy: SortColumn;
  sortDir: SortDir;
  languageFilter: Snippet['language'] | null;
  /** Label ids narrowing the list; empty = no label filter. The catalog itself lives in labelStore. */
  labelFilter: string[];
  /** True while a bulk-move network request is in flight. */
  bulkMoving: boolean;
  /** True while a bulk-delete network request is in flight. */
  bulkDeleting: boolean;
  load: () => Promise<void>;
  setSelectedFolder: (id: string | null) => void;
  clearError: () => void;
  toggleSelectSnippet: (id: string) => void;
  /** Replace the current selection with the provided ids. */
  selectAllSnippets: (ids: string[]) => void;
  /** Add or remove a batch of ids from the selection in one update (group rows). */
  setSnippetsSelected: (ids: string[], selected: boolean) => void;
  clearSelection: () => void;
  /** Switch sort column; toggles direction when the same column is clicked twice. */
  setSortBy: (col: SortColumn) => void;
  setLanguageFilter: (lang: Snippet['language'] | null) => void;
  setLabelFilter: (labelIds: string[]) => void;
  /** Move selected snippets to a folder in one network request. Clears selection on success. */
  bulkMoveSnippets: (ids: string[], folderId: string | null) => Promise<void>;
  /**
   * Move snippets to a folder (null = no folder) without touching the
   * selection: a row's Move to folder passes its language variants. Optimistic;
   * rolls back and rethrows on failure.
   */
  moveSnippets: (ids: string[], folderId: string | null) => Promise<void>;
  /** Delete multiple snippets in one network request. Clears selection on success. */
  bulkDeleteSnippets: (ids: string[]) => Promise<void>;

  // Mutations — throw on failure so the calling dialog can keep the form open.
  addSnippet: (payload: SnippetFormValues, options?: NewItemOptions) => Promise<SnippetRow>;
  editSnippet: (id: string, patch: Partial<SnippetFormValues>) => Promise<SnippetRow>;
  removeSnippet: (id: string) => Promise<void>;
  /** Toggle the pinned flag on a snippet. Optimistic; rolls back on failure. */
  togglePin: (id: string) => Promise<void>;
  /**
   * Set the review status (AI-KNOWLEDGE P2) on the snippet and every language
   * variant in its group, like pinning: a translated snippet is one item to
   * approve. Rejects with the server's reason; nothing changes locally until
   * the server has accepted it.
   */
  setReviewStatus: (id: string, status: ReviewStatus) => Promise<void>;
  /** Toggle the is_active flag on a snippet. Optimistic; rolls back on failure. */
  toggleActive: (id: string) => Promise<void>;
  /** Duplicate a snippet. Returns the new row. */
  duplicateSnippet: (id: string) => Promise<SnippetRow>;
  addFolder: (payload: FolderFormValues) => Promise<Folder>;
  editFolder: (id: string, patch: Partial<FolderFormValues>) => Promise<Folder>;
  removeFolder: (id: string) => Promise<void>;
  /**
   * Push (or re-push) a snippet to the shared team Notion DB via Edge
   * Function. Idempotent: updates the existing Notion page when one is
   * already linked. Team visibility is folder-level — this only syndicates
   * content to Notion.
   */
  pushSnippetToNotion: (id: string) => Promise<void>;
  /**
   * Bulk-create snippets from an import payload. Creates each snippet
   * individually and appends all successful rows to the store in one
   * update. Does not set store.error — callers own result feedback.
   */
  importSnippets: (items: SnippetFormValues[]) => Promise<ImportBatchResult>;

  // ── Version history ────────────────────────────────────────────────────────
  revisions: SnippetRevision[];
  revisionsSnippetId: string | null;
  revisionsLoading: boolean;
  /** Fetch all revisions for a snippet and cache them in the store. */
  loadRevisions: (snippetId: string) => Promise<void>;
  /**
   * Save the snippet's full content via the atomic `save_snippet_with_revision`
   * RPC, then update the in-memory row. Replaces `editSnippet` in the edit
   * dialog so every "Save changes" click produces a revision entry.
   */
  editSnippetWithRevision: (
    id: string,
    patch: SnippetFormValues,
    editNote?: string,
  ) => Promise<SnippetRow>;
  /**
   * Restore an older revision by re-saving its content as a new version.
   * The restored snippet gets the revision's title + body + bodies; all other
   * metadata (shortcut, folder, pinned, etc.) is preserved from the current row.
   */
  restoreRevision: (snippetId: string, revision: SnippetRevision) => Promise<void>;
}

export const useSnippetStore = create<SnippetStore>((set, get) => ({
  folders: [],
  snippets: [],
  folderShares: new Map<string, FolderShareInfo>(),
  loading: false,
  error: null,
  revisions: [],
  revisionsSnippetId: null,
  revisionsLoading: false,
  selectedFolderId: null,
  notionPushingIds: new Set<string>(),
  selectedIds: new Set<string>(),
  sortBy: 'updated_at',
  sortDir: 'desc',
  languageFilter: null,
  labelFilter: [],
  bulkMoving: false,
  bulkDeleting: false,
  load: async () => {
    set({ loading: true, error: null });
    // Folder share-status powers the tree badges. Fetched in parallel but kept
    // strictly NON-FATAL: a grants failure must never block the folder list
    // (that fragility is exactly what produced the "Failed to load snippets"
    // regression). On any error we fall back to "no badges".
    const sharesPromise = permissionsApi
      .listAllGrants()
      .then(buildFolderShares)
      .catch(() => new Map<string, FolderShareInfo>());
    try {
      const [folders, snippets] = await Promise.all([
        snippetsApi.listFolders(),
        snippetsApi.listSnippets(),
      ]);
      set({ folders, snippets, loading: false });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to load snippets',
      });
    }
    set({ folderShares: await sharesPromise });
  },
  setSelectedFolder: (id) => set({ selectedFolderId: id }),
  clearError: () => set({ error: null }),

  toggleSelectSnippet: (id) =>
    set((s) => {
      const next = new Set(s.selectedIds);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return { selectedIds: next };
    }),

  selectAllSnippets: (ids) => set({ selectedIds: new Set(ids) }),

  setSnippetsSelected: (ids, selected) =>
    set((s) => {
      const next = new Set(s.selectedIds);
      if (selected) {
        for (const id of ids) next.add(id);
      } else {
        for (const id of ids) next.delete(id);
      }
      return { selectedIds: next };
    }),

  clearSelection: () => set({ selectedIds: new Set<string>() }),

  setSortBy: (col) => set((s) => nextSort(s, col)),

  setLanguageFilter: (lang) => set({ languageFilter: lang }),

  setLabelFilter: (labelIds) => set({ labelFilter: labelIds }),

  bulkMoveSnippets: async (ids, folderId) => {
    if (ids.length === 0) return;
    set({ bulkMoving: true });
    try {
      await get().moveSnippets(ids, folderId);
      set({ selectedIds: new Set<string>() });
    } finally {
      set({ bulkMoving: false });
    }
  },

  moveSnippets: async (ids, folderId) => {
    if (ids.length === 0) return;
    const preState = get().snippets;
    const folder = folderId ? get().folders.find((f) => f.id === folderId) : null;
    // Optimistic update.
    set((s) => ({
      snippets: s.snippets.map((sn) =>
        ids.includes(sn.id)
          ? { ...sn, folder_id: folderId, folder_name: folder?.name ?? null }
          : sn,
      ),
    }));
    try {
      await snippetsApi.bulkMoveSnippets(ids, folderId);
      set({ error: null });
    } catch (err) {
      // Rollback optimistic update on failure.
      set({
        snippets: preState,
        error: err instanceof Error ? err.message : 'Failed to move snippets',
      });
      throw err;
    }
  },

  bulkDeleteSnippets: async (ids) => {
    if (ids.length === 0) return;
    const preState = get().snippets;
    // Optimistic removal.
    set((s) => ({
      snippets: s.snippets.filter((sn) => !ids.includes(sn.id)),
      bulkDeleting: true,
    }));
    try {
      await snippetsApi.bulkDeleteSnippets(ids);
      set({ selectedIds: new Set<string>(), bulkDeleting: false, error: null });
    } catch (err) {
      // Rollback optimistic removal on failure.
      set({
        snippets: preState,
        bulkDeleting: false,
        error: err instanceof Error ? err.message : 'Failed to delete snippets',
      });
      throw err;
    }
  },

  addSnippet: async (payload, options) => {
    try {
      const row = await snippetsApi.createSnippet(payload, options);
      // Ensure the folder_name is populated (the join returns it on insert, but
      // fall back to our local folders list if needed).
      const folder = get().folders.find((f) => f.id === row.folder_id);
      const enriched: SnippetRow = {
        ...row,
        folder_name: row.folder_name ?? folder?.name ?? null,
      };
      set((s) => ({ snippets: [...s.snippets, enriched], error: null }));
      return enriched;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create snippet';
      set({ error: msg });
      throw err;
    }
  },

  editSnippet: async (id, patch) => {
    try {
      const row = await snippetsApi.updateSnippet(id, patch);
      const folder = get().folders.find((f) => f.id === row.folder_id);
      const enriched: SnippetRow = {
        ...row,
        folder_name: row.folder_name ?? folder?.name ?? null,
        // Usage comes from a separate aggregate that single-row writes don't
        // fetch, so carry the known count forward. Editing a snippet does not
        // change how often it has been expanded.
        usage_count: get().snippets.find((sn) => sn.id === id)?.usage_count ?? row.usage_count,
      };
      set((s) => ({
        snippets: s.snippets.map((sn) => (sn.id === id ? enriched : sn)),
        error: null,
      }));
      return enriched;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update snippet';
      set({ error: msg });
      throw err;
    }
  },

  removeSnippet: async (id) => {
    try {
      await snippetsApi.deleteSnippet(id);
      set((s) => {
        const selectedIds = new Set(s.selectedIds);
        selectedIds.delete(id);
        return {
          snippets: s.snippets.filter((sn) => sn.id !== id),
          selectedIds,
          error: null,
        };
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete snippet';
      set({ error: msg });
      throw err;
    }
  },

  setReviewStatus: async (id, status) => {
    const all = get().snippets;
    const target = all.find((s) => s.id === id);
    if (!target) return;
    const key = snippetGroupKey(target);
    const groupIds = all.filter((s) => snippetGroupKey(s) === key).map((s) => s.id);
    const stamps = await Promise.all(groupIds.map((gid) => reviewApi.setStatus('snippet', gid, status)));
    const byId = new Map(groupIds.map((gid, i) => [gid, stamps[i]]));
    set((s) => ({
      snippets: s.snippets.map((sn) => {
        const stamp = byId.get(sn.id);
        return stamp ? { ...sn, ...stamp } : sn;
      }),
    }));
  },

  togglePin: async (id) => {
    const all = get().snippets;
    const target = all.find((s) => s.id === id);
    if (!target) return;
    const next = !target.pinned;
    // Pin the whole language group, not just the acted-on row. Mobile does the
    // same, so "pinned" stays an all-or-nothing group property on every
    // surface. A single-row (bodies-model) snippet is a group of one. The
    // group key is owner-namespaced, so this never spans owners.
    const key = snippetGroupKey(target);
    const groupIds = all.filter((s) => snippetGroupKey(s) === key).map((s) => s.id);
    // Optimistic update.
    set((s) => ({
      snippets: s.snippets.map((sn) =>
        groupIds.includes(sn.id) ? { ...sn, pinned: next } : sn,
      ),
    }));
    try {
      const rows = await snippetsApi.setPinned(groupIds, next);
      const byId = new Map(rows.map((r) => [r.id, r]));
      set((s) => ({
        snippets: s.snippets.map((sn) => {
          const row = byId.get(sn.id);
          if (row === undefined) return sn;
          const folder = s.folders.find((f) => f.id === row.folder_id);
          return { ...row, folder_name: row.folder_name ?? folder?.name ?? null };
        }),
        error: null,
      }));
    } catch (err) {
      // Rollback on failure.
      set((s) => ({
        snippets: s.snippets.map((sn) =>
          groupIds.includes(sn.id) ? { ...sn, pinned: target.pinned } : sn,
        ),
        error: err instanceof Error ? err.message : 'Failed to toggle pin',
      }));
      throw err;
    }
  },

  toggleActive: async (id) => {
    const target = get().snippets.find((s) => s.id === id);
    if (!target) return;
    const next = !target.is_active;
    // Optimistic update so the row dims (or un-dims) immediately.
    set((s) => ({
      snippets: s.snippets.map((sn) => (sn.id === id ? { ...sn, is_active: next } : sn)),
    }));
    try {
      const row = await snippetsApi.setActive(id, next);
      const folder = get().folders.find((f) => f.id === row.folder_id);
      set((s) => ({
        snippets: s.snippets.map((sn) =>
          sn.id === id ? { ...row, folder_name: row.folder_name ?? folder?.name ?? null } : sn,
        ),
        error: null,
      }));
    } catch (err) {
      // Rollback optimistic update on failure.
      set((s) => ({
        snippets: s.snippets.map((sn) =>
          sn.id === id ? { ...sn, is_active: target.is_active } : sn,
        ),
        error: err instanceof Error ? err.message : 'Failed to toggle snippet status',
      }));
      throw err;
    }
  },

  duplicateSnippet: async (id) => {
    try {
      const row = await snippetsApi.duplicateSnippet(id);
      const folder = get().folders.find((f) => f.id === row.folder_id);
      const enriched: SnippetRow = {
        ...row,
        folder_name: row.folder_name ?? folder?.name ?? null,
      };
      set((s) => ({ snippets: [...s.snippets, enriched], error: null }));
      return enriched;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to duplicate snippet';
      set({ error: msg });
      throw err;
    }
  },

  addFolder: async (payload) => {
    try {
      const folder = await snippetsApi.createFolder(payload);
      set((s) => ({ folders: [...s.folders, folder], error: null }));
      return folder;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to create folder';
      set({ error: msg });
      throw err;
    }
  },

  editFolder: async (id, patch) => {
    try {
      const folder = await snippetsApi.updateFolder(id, patch);
      set((s) => ({
        folders: s.folders.map((f) => (f.id === id ? folder : f)),
        // Propagate any rename to cached snippet rows.
        snippets: s.snippets.map((sn) =>
          sn.folder_id === id ? { ...sn, folder_name: folder.name } : sn,
        ),
        error: null,
      }));
      return folder;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to update folder';
      set({ error: msg });
      throw err;
    }
  },

  removeFolder: async (id) => {
    try {
      await snippetsApi.deleteFolder(id);
      set((s) => ({
        // Mirror the parent_id FK (`on delete set null`): children are promoted
        // to root rather than disappearing with their parent.
        folders: s.folders
          .filter((f) => f.id !== id)
          .map((f) => (f.parent_id === id ? { ...f, parent_id: null } : f)),
        // Mirror the server-side reassignment: snippets in this folder drop
        // back to "no folder" in memory.
        snippets: s.snippets.map((sn) =>
          sn.folder_id === id ? { ...sn, folder_id: null, folder_name: null } : sn,
        ),
        // Clear the folder selection if it was the one we just removed.
        selectedFolderId: s.selectedFolderId === id ? null : s.selectedFolderId,
        error: null,
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to delete folder';
      set({ error: msg });
      throw err;
    }
  },

  pushSnippetToNotion: async (id) => {
    // The spinner (notionPushingIds) is the user feedback; nothing to update
    // optimistically because the push only links a Notion page.
    set((s) => ({ notionPushingIds: new Set([...s.notionPushingIds, id]) }));
    try {
      const { notion_page_id } = await snippetsApi.pushToNotion(id);
      // Persist the notion_page_id returned by the Edge Function.
      set((s) => ({
        snippets: s.snippets.map((sn) =>
          sn.id === id ? { ...sn, notion_page_id } : sn,
        ),
        notionPushingIds: new Set([...s.notionPushingIds].filter((x) => x !== id)),
        error: null,
      }));
    } catch (err) {
      set((s) => ({
        notionPushingIds: new Set([...s.notionPushingIds].filter((x) => x !== id)),
        error: err instanceof Error ? err.message : 'Failed to push snippet to Notion',
      }));
      throw err;
    }
  },

  importSnippets: async (items) => {
    if (items.length === 0) return { imported: 0, failed: 0 };

    const enrich = (row: SnippetRow): SnippetRow => {
      const folder = get().folders.find((f) => f.id === row.folder_id);
      return { ...row, folder_name: row.folder_name ?? folder?.name ?? null };
    };

    // Fast path: insert the whole batch in one round-trip.
    try {
      const created = (await snippetsApi.createSnippetsBatch(items)).map(enrich);
      if (created.length > 0) set((s) => ({ snippets: [...s.snippets, ...created] }));
      return { imported: created.length, failed: items.length - created.length };
    } catch {
      // The batch insert is all-or-nothing; fall back to per-row so a single bad
      // row doesn't sink an otherwise-valid import (partial success preserved).
      let imported = 0;
      let failed = 0;
      const created: SnippetRow[] = [];
      for (const item of items) {
        try {
          created.push(enrich(await snippetsApi.createSnippet(item)));
          imported++;
        } catch {
          failed++;
        }
      }
      if (created.length > 0) set((s) => ({ snippets: [...s.snippets, ...created] }));
      return { imported, failed };
    }
  },

  // ── Version history ──────────────────────────────────────────────────────

  loadRevisions: async (snippetId) => {
    set({ revisionsLoading: true, revisionsSnippetId: snippetId });
    try {
      const revisions = await revisionsApi.listRevisions(snippetId);
      set({ revisions, revisionsLoading: false });
    } catch (err) {
      set({
        revisionsLoading: false,
        error: err instanceof Error ? err.message : 'Failed to load version history',
      });
    }
  },

  editSnippetWithRevision: async (id, patch, editNote) => {
    const snippet = get().snippets.find((s) => s.id === id);
    if (!snippet) throw new Error('Snippet not found');
    try {
      await revisionsApi.saveWithRevision(
        id,
        {
          title: patch.name,
          shortcut: patch.trigger,
          body: patch.content,
          bodies: patch.bodies,
          bodies_html: patch.bodies_html,
          lang: patch.language,
          folder_id: patch.folder_id,
          pinned: patch.pinned ?? false,
          alternative_queries: patch.alternative_queries ?? [],
        },
        editNote,
      );
      // The revision function writes content and does not know this switch, so
      // it is saved beside it, and only when it changed: a save that leaves it
      // alone costs no second write.
      const checkUnfinished = patch.check_unfinished ?? snippet.check_unfinished;
      if (checkUnfinished !== snippet.check_unfinished) {
        await snippetsApi.setCheckUnfinished(id, checkUnfinished);
      }
      // The note is written the same way, and only when it changed.
      const usageDescription =
        patch.usage_description === undefined
          ? snippet.usage_description
          : cleanUsageDescription(patch.usage_description);
      if (usageDescription !== snippet.usage_description) {
        await snippetsApi.setUsageDescription(id, usageDescription);
      }
      const folder = patch.folder_id
        ? get().folders.find((f) => f.id === patch.folder_id)
        : null;
      // The row as it stands now: something else may have changed it (its
      // review status, a refresh) while the save was on its way.
      const current = get().snippets.find((s) => s.id === id) ?? snippet;
      const updatedRow: SnippetRow = {
        ...current,
        name: patch.name,
        content: patch.content,
        bodies: patch.bodies,
        bodies_html: patch.bodies_html ?? current.bodies_html,
        triggers: [patch.trigger],
        language: patch.language,
        folder_id: patch.folder_id,
        folder_name:
          patch.folder_id === current.folder_id
            ? current.folder_name
            : (folder?.name ?? null),
        pinned: patch.pinned ?? false,
        alternative_queries: patch.alternative_queries ?? [],
        usage_description: usageDescription,
        check_unfinished: checkUnfinished,
        updated_at: new Date().toISOString(),
        // The DB stamps updated_by = auth.uid() on this write; mirror it
        // locally so the attribution labels stay fresh without a refetch.
        updated_by: useAuthStore.getState().user?.id ?? current.updated_by,
      };
      set((s) => ({
        snippets: s.snippets.map((sn) => (sn.id === id ? updatedRow : sn)),
        // Invalidate the revision cache for this snippet so the next History
        // panel open always re-fetches rather than showing a stale list.
        revisions: s.revisionsSnippetId === id ? [] : s.revisions,
        revisionsSnippetId: s.revisionsSnippetId === id ? null : s.revisionsSnippetId,
        error: null,
      }));
      return updatedRow;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to save snippet';
      set({ error: msg });
      throw err;
    }
  },

  restoreRevision: async (snippetId, revision) => {
    const snippet = get().snippets.find((s) => s.id === snippetId);
    if (!snippet) throw new Error('Snippet not found');
    try {
      // Re-save the revision's content as a new version, preserving all current
      // metadata (shortcut, folder, pinned, etc.) unchanged.
      await revisionsApi.saveWithRevision(
        snippetId,
        {
          title: revision.title,
          shortcut: snippet.triggers[0] ?? '',
          body: revision.body,
          bodies: revision.bodies,
          bodies_html: revision.bodies_html ?? {},
          lang: snippet.language,
          folder_id: snippet.folder_id,
          pinned: snippet.pinned,
          alternative_queries: snippet.alternative_queries,
        },
        `Restored from v${revision.version_number}`,
      );
      const restoredRow: SnippetRow = {
        ...snippet,
        name: revision.title,
        content: revision.body,
        bodies: revision.bodies,
        bodies_html: revision.bodies_html ?? {},
        updated_at: new Date().toISOString(),
        updated_by: useAuthStore.getState().user?.id ?? snippet.updated_by,
      };
      set((s) => ({
        snippets: s.snippets.map((sn) => (sn.id === snippetId ? restoredRow : sn)),
        error: null,
      }));
      // Refresh the history list so the new "restored" version appears.
      if (get().revisionsSnippetId === snippetId) {
        await get().loadRevisions(snippetId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to restore revision';
      set({ error: msg });
      throw err;
    }
  },
}));

/** The list's sort, filters and folder as one string: a change re-sorts a held list (lib/frozenOrder.ts). */
export function useSnippetListView(): string {
  const folderId = useSnippetStore((s) => s.selectedFolderId);
  const languageFilter = useSnippetStore((s) => s.languageFilter);
  const labelFilter = useSnippetStore((s) => s.labelFilter);
  const sortBy = useSnippetStore((s) => s.sortBy);
  const sortDir = useSnippetStore((s) => s.sortDir);
  return JSON.stringify([sortBy, sortDir, folderId, languageFilter, labelFilter]);
}

// Selector: filtered + sorted snippet list derived from current store state.
export function useFilteredSnippets(): SnippetRow[] {
  const snippets = useSnippetStore((s) => s.snippets);
  const folders = useSnippetStore((s) => s.folders);
  const folderId = useSnippetStore((s) => s.selectedFolderId);
  const languageFilter = useSnippetStore((s) => s.languageFilter);
  const labelFilter = useSnippetStore((s) => s.labelFilter);
  // Assignments live in labelStore because the vocabulary is shared with
  // prompts; only the active selection above is per-surface.
  const labelAssignments = useLabelStore((s) => s.snippetLabels);
  const labelCatalog = useLabelStore((s) => s.labels);
  const sortBy = useSnippetStore((s) => s.sortBy);
  const sortDir = useSnippetStore((s) => s.sortDir);

  // Selecting a parent folder lists its whole subtree, so the row count agrees
  // with the rolled-up badge in the folder rail.
  const scope = folderId === null ? null : subtreeIds(folders, folderId);

  // Same contract for labels: picking "Booking" also lists what is tagged only
  // "Booking / Cancellation". Expanded ONCE here rather than inside the filter
  // below, which runs per snippet.
  const labelScope = expandWithDescendants(labelCatalog, labelFilter);

  const filtered = snippets.filter((s) => {
    if (scope !== null && (s.folder_id === null || !scope.has(s.folder_id))) return false;
    if (languageFilter !== null && s.language !== languageFilter) return false;
    return matchesLabelFilter(s.id, labelScope, labelAssignments);
  });

  return [...filtered].sort((a, b) => {
    // Pinned snippets always float to the top regardless of sort column.
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;

    let cmp = 0;
    if (sortBy === 'name') {
      cmp = a.name.localeCompare(b.name);
    } else if (sortBy === 'usage_count') {
      cmp = a.usage_count - b.usage_count;
    } else {
      cmp = a.updated_at.localeCompare(b.updated_at);
    }
    return sortDir === 'asc' ? cmp : -cmp;
  });
}
