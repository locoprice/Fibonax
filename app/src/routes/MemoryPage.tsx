import { BrainIcon } from '@/components/shared/BrainIcon';
import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { formatDistanceToNow } from 'date-fns';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingBlock } from '@/components/layout/LoadingBlock';
import { PageBanner } from '@/components/layout/PageBanner';
import { PageHeader } from '@/components/layout/PageHeader';
import { ActionMenu, ActionMenuItem, ActionMenuSeparator } from '@/components/ui/action-menu';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { SelectCheckbox } from '@/components/shared/SelectCheckbox';
import { BrainBulkBar } from '@/features/memory/BrainBulkBar';
import { LibraryButton, LibraryDialog, LibraryEmptyActions } from '@/features/library/LibraryDialog';
import { toAtlasBrains } from '@/features/memory/atlas/atlasData';
import { BrainFilters } from '@/features/memory/BrainFilters';
import { MemoryCleanupTip } from '@/features/memory/MemoryCleanupTip';
import { MemoryImportTip } from '@/features/memory/MemoryImportTip';
import { SpaceDialog } from '@/features/memory/SpaceDialog';
import { SpaceIcon } from '@/features/memory/spaceIcon';
import { TrashPanel, type TrashPanelRow } from '@/features/memory/TrashPanel';
import { useMemoryStore } from '@/stores/memoryStore';
import { filterSpaces } from '@/lib/spaceFilter';
import { useFrozenOrder } from '@/lib/frozenOrder';
import { sortSpaces } from '@/lib/spaceSort';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/lib/utils';
import type { MemorySpace } from '@/types/database';

// The spaces index.
//
// No All / Mine / Shared tabs. Sharing does not exist yet, so a "Shared with me"
// tab would be a permanently empty promise. It arrives with the feature.
//
// Trashed Brains leave the grid and wait in the trash panel, the same panel a
// Brain uses for its own trash, where they can be restored or deleted for good.
//
// The Atlas button in the bar swaps the cards for the Brain Atlas: the same
// Brains, filtered the same way, circling the Fibonax hub. It is drawn on a
// canvas by a fair amount of code, so it is fetched only when asked for.

const BrainAtlas = lazy(() =>
  import('@/features/memory/atlas/BrainAtlas').then((module) => ({ default: module.BrainAtlas })),
);

function describeItems(count: number): string {
  return count === 0 ? 'Empty' : `${count} item${count === 1 ? '' : 's'}`;
}

function describeBrains(count: number): string {
  return `${count} Brain${count === 1 ? '' : 's'}`;
}

function SpaceCard({
  space,
  items,
  tokens,
  onRename,
  onTrash,
  selected,
  onToggleSelect,
}: {
  space: MemorySpace;
  items: number;
  tokens: number;
  onRename: () => void;
  onTrash: () => void;
  selected: boolean;
  onToggleSelect: () => void;
}) {
  return (
    <Card
      className={cn(
        'relative flex flex-col gap-3 p-5 transition-colors hover:border-primary/40',
        selected && 'border-primary/50 bg-primary-light/40',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <SelectCheckbox
            checked={selected}
            label={`Select ${space.name}`}
            onChange={onToggleSelect}
            disabled={space.is_default}
            title={space.is_default ? 'The default Brain cannot be trashed' : undefined}
          />
          <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-primary-light text-primary">
            <SpaceIcon icon={space.ico} />
          </div>
        </div>

        <ActionMenu label={`Actions for ${space.name}`}>
          {(close) => (
            <>
              <ActionMenuItem
                icon={<Pencil className="h-3.5 w-3.5" />}
                label="Rename"
                onClick={() => {
                  close();
                  onRename();
                }}
              />
              <ActionMenuSeparator />
              <ActionMenuItem
                icon={<Trash2 className="h-3.5 w-3.5" />}
                label="Move to trash"
                disabled={space.is_default}
                title={space.is_default ? 'The default Brain cannot be trashed' : undefined}
                danger
                onClick={() => {
                  close();
                  onTrash();
                }}
              />
            </>
          )}
        </ActionMenu>
      </div>

      <Link to={`/memory/${space.id}`} className="flex flex-col gap-1">
        <span className="flex items-center gap-2 text-sm font-semibold text-ink">
          <span translate="no">{space.name}</span>
          {space.is_default ? (
            <span className="rounded-full bg-bg-alt px-2 py-0.5 text-[10px] font-medium text-ink-subtle">
              default
            </span>
          ) : null}
        </span>
        <span className="text-xs text-ink-muted">
          {describeItems(items)}
          {tokens > 0 ? ` · ${tokens.toLocaleString()} tokens` : ''}
        </span>
        {space.description ? (
          <span className="mt-1 line-clamp-2 text-xs text-ink-subtle" translate="no">{space.description}</span>
        ) : null}
        <span className="mt-1 text-[11px] text-ink-subtle">
          Updated {formatDistanceToNow(new Date(space.updated_at), { addSuffix: true })}
        </span>
      </Link>
    </Card>
  );
}

const spaceId = (space: MemorySpace): string => space.id;

export function MemoryPage() {
  const spaces = useMemoryStore((s) => s.spaces);
  const totals = useMemoryStore((s) => s.totals);
  const loading = useMemoryStore((s) => s.loadingSpaces);
  const loaded = useMemoryStore((s) => s.loaded);
  const error = useMemoryStore((s) => s.error);
  const clearError = useMemoryStore((s) => s.clearError);
  const loadSpaces = useMemoryStore((s) => s.loadSpaces);
  const createSpace = useMemoryStore((s) => s.createSpace);
  const renameSpace = useMemoryStore((s) => s.renameSpace);
  const trashSpace = useMemoryStore((s) => s.trashSpace);
  const selectedSpaceIds = useMemoryStore((s) => s.selectedSpaceIds);
  const toggleSelectSpace = useMemoryStore((s) => s.toggleSelectSpace);
  const trashedSpaces = useMemoryStore((s) => s.trashedSpaces);
  const restoreSpace = useMemoryStore((s) => s.restoreSpace);
  const deleteSpaceForever = useMemoryStore((s) => s.deleteSpaceForever);
  const filters = useMemoryStore((s) => s.spaceFilters);
  const resetSpaceFilters = useMemoryStore((s) => s.resetSpaceFilters);
  const sortBy = useMemoryStore((s) => s.spaceSortBy);
  const sortDir = useMemoryStore((s) => s.spaceSortDir);
  const showToast = useUiStore((s) => s.showToast);
  const atlasOn = useUiStore((s) => s.brainAtlasOn);
  const setAtlasOn = useUiStore((s) => s.setBrainAtlasOn);
  const allItems = useMemoryStore((s) => s.allItems);
  const allItemsLoaded = useMemoryStore((s) => s.allItemsLoaded);
  const loadAllItems = useMemoryStore((s) => s.loadAllItems);

  const [dialogTarget, setDialogTarget] = useState<'new' | MemorySpace | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);

  useEffect(() => {
    if (!loaded) void loadSpaces();
  }, [loaded, loadSpaces]);

  // The atlas names every item as a moon, so it needs the items of every Brain.
  // A write clears that list, and this reads it again.
  useEffect(() => {
    if (atlasOn && !allItemsLoaded) void loadAllItems();
  }, [atlasOn, allItemsLoaded, loadAllItems]);

  const sorted = useMemo(
    () => sortSpaces(filterSpaces(spaces, totals, filters), totals, sortBy, sortDir),
    [spaces, totals, filters, sortBy, sortDir],
  );
  // Held in place once a Brain's window opens, so a rename does not move the
  // card the person is about to click (lib/frozenOrder.ts).
  const listView = JSON.stringify([sortBy, sortDir, filters]);
  const filtered = useFrozenOrder(sorted, dialogTarget !== null, listView, spaceId);

  const atlasBrains = useMemo(
    () => (atlasOn ? toAtlasBrains(filtered, totals, allItemsLoaded ? allItems : null) : []),
    [atlasOn, filtered, totals, allItems, allItemsLoaded],
  );

  const trashPanelRows = useMemo<TrashPanelRow[]>(
    () =>
      trashedSpaces.map((space) => ({
        id: space.id,
        name: space.name,
        icon: <SpaceIcon icon={space.ico} className="h-4 w-4" />,
        tag: 'Brain',
        detail: describeItems(totals.get(space.id)?.items ?? 0),
        deletedAt: space.deleted_at ?? space.updated_at,
      })),
    [trashedSpaces, totals],
  );

  function reportFailure(err: unknown, fallback: string) {
    showToast(err instanceof Error ? err.message : fallback, 'error');
  }

  function restoreBrain(space: MemorySpace) {
    restoreSpace(space.id).then(
      () => showToast(`"${space.name}" restored.`),
      (err: unknown) => reportFailure(err, 'Could not restore that Brain.'),
    );
  }

  /** The card leaves the grid at once; the toast offers the way back. */
  function trashBrain(space: MemorySpace) {
    trashSpace(space.id).then(
      () =>
        showToast(`"${space.name}" moved to trash.`, 'success', {
          label: 'Undo',
          onClick: () => restoreBrain(space),
        }),
      (err: unknown) => reportFailure(err, 'Could not trash that Brain.'),
    );
  }

  function restoreTrashed(id: string) {
    const space = trashedSpaces.find((candidate) => candidate.id === id);
    if (space) restoreBrain(space);
  }

  async function deleteTrashed(id: string) {
    const space = trashedSpaces.find((candidate) => candidate.id === id);
    if (!space) return;
    try {
      await deleteSpaceForever(id);
      showToast(`"${space.name}" deleted permanently.`);
    } catch (err) {
      reportFailure(err, 'Could not delete that Brain permanently.');
    }
  }

  // One Brain at a time: each is its own files-first delete. The first failure
  // stops the run, so what is left in the trash is exactly what was not deleted.
  async function emptyTrash() {
    for (const space of [...trashedSpaces]) {
      try {
        await deleteSpaceForever(space.id);
      } catch (err) {
        const reason = err instanceof Error ? err.message : 'it could not be deleted.';
        showToast(`Emptying stopped at "${space.name}": ${reason}`, 'error');
        return;
      }
    }
    showToast('Trash emptied.');
    setTrashOpen(false);
  }

  return (
    <div>
      <PageHeader
        title="Brains"
        keepTitle
        tag="context assets"
        description="Facts, notes and documents your assistant can read."
        action={
          <>
            <LibraryButton section="brains" />
            <Button onClick={() => setDialogTarget('new')}>
              <Plus className="h-4 w-4" />
              New Brain
            </Button>
          </>
        }
      />
      <LibraryDialog section="brains" />

      {error ? (
        <PageBanner tone="error" onDismiss={clearError}>
          {error}
        </PageBanner>
      ) : null}

      <div className="flex min-w-0 flex-col gap-4">
        <BrainFilters
          count={loaded ? spaces.length : undefined}
          trashCount={trashedSpaces.length}
          onOpenTrash={() => setTrashOpen(true)}
          atlasOn={atlasOn}
          onToggleAtlas={() => setAtlasOn(!atlasOn)}
        />
        <BrainBulkBar />

        {loading && spaces.length === 0 ? (
          <LoadingBlock what="your Brains" />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={BrainIcon}
            title={spaces.length === 0 ? 'No Brains yet' : 'Nothing matches'}
            description={
              spaces.length === 0
                ? 'A Brain holds the facts one kind of work needs. Create one, or start from the library.'
                : 'Try other filters, or clear them.'
            }
            action={
              spaces.length === 0 ? (
                <LibraryEmptyActions section="brains" newLabel="New Brain" onNew={() => setDialogTarget('new')} />
              ) : (
                <Button variant="ghost" size="sm" onClick={resetSpaceFilters}>
                  Clear filters
                </Button>
              )
            }
          />
        ) : atlasOn ? (
          <Suspense fallback={<LoadingBlock what="the atlas" />}>
            <BrainAtlas brains={atlasBrains} itemsLoading={!allItemsLoaded} />
          </Suspense>
        ) : (
          <div className="grid gap-4 grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {filtered.map((space) => {
              const total = totals.get(space.id);
              return (
                <SpaceCard
                  key={space.id}
                  space={space}
                  items={total?.items ?? 0}
                  tokens={total?.tokens ?? 0}
                  onRename={() => setDialogTarget(space)}
                  onTrash={() => trashBrain(space)}
                  selected={selectedSpaceIds.has(space.id)}
                  onToggleSelect={() => toggleSelectSpace(space.id)}
                />
              );
            })}
          </div>
        )}

        {loaded ? <MemoryImportTip /> : null}
        {loaded ? <MemoryCleanupTip /> : null}
      </div>

      <SpaceDialog
        target={dialogTarget}
        onClose={() => setDialogTarget(null)}
        onCreate={createSpace}
        onRename={renameSpace}
      />

      <TrashPanel
        open={trashOpen}
        subject="Brains"
        description="Restore a Brain to bring it back with everything in it. Deleting one removes its items and files for good."
        emptyHint="Brains you delete wait here, with everything in them, until you empty the trash."
        rows={trashPanelRows}
        summary={`${describeBrains(trashedSpaces.length)} and everything in them`}
        onClose={() => setTrashOpen(false)}
        onRestore={restoreTrashed}
        onDelete={deleteTrashed}
        onEmpty={emptyTrash}
      />
    </div>
  );
}
