import { useState } from 'react';
import { ChevronRight, FolderInput, Pencil, Trash2 } from 'lucide-react';
import { ActionMenu, ActionMenuItem, ActionMenuSeparator } from '@/components/ui/action-menu';
import { MoveToMenuView } from '@/components/shared/MoveToMenuView';
import { SpaceIcon } from '@/features/memory/spaceIcon';
import type { MemoryItem, MemorySpace } from '@/types/database';

interface BrainItemActionsProps {
  item: MemoryItem;
  /** Every live Brain; the item's own is shown ticked. */
  targets: MemorySpace[];
  onEdit: () => void;
  onMove: (target: MemorySpace) => Promise<void>;
  onDelete: () => Promise<void>;
}

/**
 * Per-item action icons for a Brain's contents: the pencil and the shared
 * <ActionMenu>, as on a snippet row and a prompt card.
 *
 * Move to Brain drills down inside the menu, the way Label as does on a
 * snippet, rather than opening a dialog: one tap on a Brain files the item
 * there. Delete asks once more inside the menu ("Click again to confirm"),
 * like snippets and prompts, and sends the item to this Brain's trash.
 */
export function BrainItemActions({ item, targets, onEdit, onMove, onDelete }: BrainItemActionsProps) {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [working, setWorking] = useState(false);
  const [view, setView] = useState<'actions' | 'brains'>('actions');

  async function handleMove(target: MemorySpace, close: () => void) {
    setWorking(true);
    try {
      await onMove(target);
      close();
    } catch {
      // The page reports the failure in a toast; the menu stays open to retry.
    } finally {
      setWorking(false);
    }
  }

  async function handleDelete(close: () => void) {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setWorking(true);
    try {
      await onDelete();
      close();
    } catch {
      setConfirmDelete(false);
    } finally {
      setWorking(false);
    }
  }

  return (
    <div className="flex shrink-0 items-center gap-1">
      <button
        type="button"
        onClick={onEdit}
        aria-label={`Edit ${item.name}`}
        title={`Edit ${item.name}`}
        className="inline-flex h-8 w-8 items-center justify-center rounded-[8px] text-ink-subtle transition-colors hover:bg-primary-light hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <Pencil className="h-4 w-4" />
      </button>

      <ActionMenu
        label={`Actions for ${item.name}`}
        onOpenChange={(open) => {
          // Every open starts from a clean state.
          if (!open) {
            setConfirmDelete(false);
            setView('actions');
          }
        }}
      >
        {(close) =>
          view === 'actions' ? (
            <>
              <ActionMenuItem
                icon={<FolderInput className="h-3.5 w-3.5" />}
                label="Move to Brain"
                onClick={() => setView('brains')}
                disabled={working}
                trailing={<ChevronRight className="h-3.5 w-3.5 text-ink-subtle" />}
              />
              <ActionMenuSeparator />
              <ActionMenuItem
                icon={<Trash2 className="h-3.5 w-3.5" />}
                label={confirmDelete ? 'Click again to confirm' : 'Delete'}
                onClick={() => void handleDelete(close)}
                disabled={working}
                danger
              />
            </>
          ) : (
            <MoveToMenuView
              title="Move to Brain"
              targets={targets.map((target) => ({
                id: target.id,
                name: target.name,
                icon: <SpaceIcon icon={target.ico} className="h-3.5 w-3.5" />,
              }))}
              currentId={item.space_id}
              emptyHint="No other Brain yet. Create one with New Brain on the Brains page, then it appears here."
              busy={working}
              onBack={() => setView('actions')}
              onPick={(id) => {
                const target = targets.find((candidate) => candidate.id === id);
                if (target) void handleMove(target, close);
              }}
            />
          )
        }
      </ActionMenu>
    </div>
  );
}
