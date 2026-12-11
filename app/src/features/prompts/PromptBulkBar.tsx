import { BulkActionsBar } from '@/components/shared/BulkActionsBar';
import { usePromptStore } from '@/stores/promptStore';

export function PromptBulkBar() {
  const selectedIds = usePromptStore((s) => s.selectedIds);
  const clearSelection = usePromptStore((s) => s.clearSelection);
  const bulkMovePrompts = usePromptStore((s) => s.bulkMovePrompts);
  const bulkDeletePrompts = usePromptStore((s) => s.bulkDeletePrompts);
  const bulkMoving = usePromptStore((s) => s.bulkMoving);
  const bulkDeleting = usePromptStore((s) => s.bulkDeleting);
  const folders = usePromptStore((s) => s.folders);

  return (
    <BulkActionsBar
      noun="prompt"
      count={selectedIds.size}
      busy={bulkMoving || bulkDeleting}
      folders={folders}
      onMove={(folderId) => bulkMovePrompts([...selectedIds], folderId)}
      onDelete={() => bulkDeletePrompts([...selectedIds])}
      onClear={clearSelection}
    />
  );
}
