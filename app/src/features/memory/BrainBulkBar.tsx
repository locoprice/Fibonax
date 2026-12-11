import { BulkActionsBar } from '@/components/shared/BulkActionsBar';
import { useMemoryStore } from '@/stores/memoryStore';
import { useUiStore } from '@/stores/uiStore';

// Brains have no folders, so the bar offers only the trash. A Brain in the
// trash can be brought back, so the toast carries Undo as a single trash does.
export function BrainBulkBar() {
  const selectedIds = useMemoryStore((s) => s.selectedSpaceIds);
  const clearSelection = useMemoryStore((s) => s.clearSpaceSelection);
  const bulkTrashSpaces = useMemoryStore((s) => s.bulkTrashSpaces);
  const restoreSpace = useMemoryStore((s) => s.restoreSpace);
  const bulkTrashing = useMemoryStore((s) => s.bulkTrashing);
  const showToast = useUiStore((s) => s.showToast);

  async function handleTrash() {
    const ids = [...selectedIds];
    try {
      const moved = await bulkTrashSpaces(ids);
      showToast(`${moved.length} Brain${moved.length === 1 ? '' : 's'} moved to trash.`, 'success', {
        label: 'Undo',
        onClick: () => {
          void Promise.all(moved.map((id) => restoreSpace(id))).catch((err: unknown) =>
            showToast(err instanceof Error ? err.message : 'Could not restore those Brains.', 'error'),
          );
        },
      });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not trash those Brains.', 'error');
      throw err;
    }
  }

  return (
    <BulkActionsBar
      noun="Brain"
      count={selectedIds.size}
      busy={bulkTrashing}
      onDelete={handleTrash}
      onClear={clearSelection}
      toTrash
    />
  );
}
