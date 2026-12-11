import { BulkActionsBar } from '@/components/shared/BulkActionsBar';
import { useSnippetStore } from '@/stores/snippetStore';

export function SnippetBulkBar() {
  const selectedIds = useSnippetStore((s) => s.selectedIds);
  const clearSelection = useSnippetStore((s) => s.clearSelection);
  const bulkMoveSnippets = useSnippetStore((s) => s.bulkMoveSnippets);
  const bulkDeleteSnippets = useSnippetStore((s) => s.bulkDeleteSnippets);
  const bulkMoving = useSnippetStore((s) => s.bulkMoving);
  const bulkDeleting = useSnippetStore((s) => s.bulkDeleting);
  const folders = useSnippetStore((s) => s.folders);

  return (
    <BulkActionsBar
      noun="snippet"
      count={selectedIds.size}
      busy={bulkMoving || bulkDeleting}
      folders={folders}
      onMove={(folderId) => bulkMoveSnippets([...selectedIds], folderId)}
      onDelete={() => bulkDeleteSnippets([...selectedIds])}
      onClear={clearSelection}
    />
  );
}
