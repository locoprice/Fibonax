import { useState } from 'react';
import { FolderInput, ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { ActionMenu, ActionMenuItem, ActionMenuSeparator } from '@/components/ui/action-menu';
import { SpaceIcon } from '@/features/memory/spaceIcon';
import type { MemoryItem, MemorySpace } from '@/types/database';

interface BrainItemActionsProps {
  item: MemoryItem;
  /** The Brains the item can go to: live ones, the item's own left out. */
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
            <>
              <button
                type="button"
                onClick={() => setView('actions')}
                className="flex w-full items-center gap-2 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] font-medium text-ink transition-colors hover:bg-bg-alt"
              >
                <ChevronLeft className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                <span className="flex-1 truncate">Move to Brain</span>
              </button>
              <ActionMenuSeparator />

              {targets.length === 0 ? (
                <p className="px-2.5 py-2 text-[12px] leading-snug text-ink-subtle">
                  You have no other Brain yet. Create one on the Brains page, then it appears here.
                </p>
              ) : (
                <div className="max-h-[240px] overflow-y-auto">
                  {targets.map((target) => (
                    <button
                      key={target.id}
                      type="button"
                      role="menuitem"
                      disabled={working}
                      onClick={() => void handleMove(target, close)}
                      className="flex w-full items-center gap-2.5 rounded-[8px] px-2.5 py-1.5 text-left text-[13px] text-ink transition-colors hover:bg-bg-alt disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <SpaceIcon icon={target.ico} className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />
                      <span className="min-w-0 flex-1 truncate" translate="no">
                        {target.name}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )
        }
      </ActionMenu>
    </div>
  );
}
