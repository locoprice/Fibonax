import { useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { EmptyState } from '@/components/layout/EmptyState';
import { LoadingBlock } from '@/components/layout/LoadingBlock';
import { PageBanner } from '@/components/layout/PageBanner';
import { PageHeader } from '@/components/layout/PageHeader';
import { InactiveAssetBanner } from '@/components/shared/InactiveAssetBanner';
import { useTeamLastUseRefresh } from '@/components/shared/TeamLastUseLine';
import { Button } from '@/components/ui/button';
import { LabelManagerDialog } from '@/features/labels/LabelManagerDialog';
import { LibraryButton, LibraryDialog, LibraryEmptyActions } from '@/features/library/LibraryDialog';
import { PromptBulkBar } from '@/features/prompts/PromptBulkBar';
import { PromptCard } from '@/features/prompts/PromptCard';
import { PromptBlockEditor } from '@/features/prompts/PromptBlockEditor';
import { PromptFilters } from '@/features/prompts/PromptFilters';
import { PromptPreviewModal } from '@/features/prompts/PromptPreviewModal';
import type { InactivityCandidate } from '@/lib/inactivity';
import { useFrozenOrder } from '@/lib/frozenOrder';
import { useInactivityMonths } from '@/lib/useInactivityMonths';
import { PromptIcon } from '@/components/shared/PromptIcon';
import { cn } from '@/lib/utils';
import { useFilteredPrompts, usePromptListView, usePromptStore } from '@/stores/promptStore';
import { useLabelStore } from '@/stores/labelStore';
import type { Prompt } from '@/types/database';
import { useUiStore } from '@/stores/uiStore';

const promptId = (prompt: Prompt): string => prompt.id;

export function PromptsPage() {
  const load = usePromptStore((s) => s.load);
  const loadLabels = useLabelStore((s) => s.load);
  const labelsLoaded = useLabelStore((s) => s.loaded);
  const prompts = usePromptStore((s) => s.prompts);
  const loading = usePromptStore((s) => s.loading);
  const error = usePromptStore((s) => s.error);
  const clearError = usePromptStore((s) => s.clearError);
  const resetFilters = usePromptStore((s) => s.resetFilters);
  const editorOpen = useUiStore(
    (s) => s.newPromptOpen || s.editPromptId !== null,
  );
  // Held in place once a prompt is opened, so a save does not move the card
  // the person is about to click (lib/frozenOrder.ts).
  const filtered = useFrozenOrder(useFilteredPrompts(), editorOpen, usePromptListView(), promptId);
  const openNewPrompt = useUiStore((s) => s.openNewPrompt);
  // Stable across renders (zustand action), so PromptFilters stays memoized.
  const openLabelManager = useUiStore((s) => s.openLabelManager);

  // ── Unused-prompt notice (INACTIVE-001) ───────────────────────────────────
  // Identical component, identical slot and identical wording pattern to the
  // snippets page; only the noun changes. Prompts carry their own last_used_at
  // column (increment_prompt_usage), so no event-log lookup is needed here.
  const openEditPrompt = useUiStore((s) => s.openEditPrompt);
  const removePrompt = usePromptStore((s) => s.removePrompt);
  const inactivityMonths = useInactivityMonths();
  const [params, setParams] = useSearchParams();

  const inactivityItems = useMemo<InactivityCandidate[]>(
    () =>
      prompts.map((p) => ({
        id: p.id,
        name: p.name,
        trigger: p.shortcut ?? '',
        lastUsedAt: p.last_used_at,
        createdAt: p.created_at,
      })),
    [prompts],
  );

  // Deep link from the extension popup's Review button (?prompt=<id>), the
  // twin of the snippets page's ?snippet=. Consumed once, then stripped.
  const deepLinkId = params.get('prompt');
  useEffect(() => {
    if (!deepLinkId || prompts.length === 0) return;
    if (prompts.some((p) => p.id === deepLinkId)) openEditPrompt(deepLinkId);
    const next = new URLSearchParams(params);
    next.delete('prompt');
    setParams(next, { replace: true });
  }, [deepLinkId, prompts, openEditPrompt, params, setParams]);

  useEffect(() => {
    if (prompts.length === 0) {
      void load();
    }
  }, [load, prompts.length]);

  useTeamLastUseRefresh(prompts.some((p) => p.organization_id && p.folder_id));

  // Labels load on their own: a failure here costs badges, never the list.
  useEffect(() => {
    if (!labelsLoaded) {
      void loadLabels();
    }
  }, [loadLabels, labelsLoaded]);

  return (
    // The editor is a fixed drawer over the right of the viewport, so the page
    // gives back exactly what it covers. Same two widths as PromptBlockEditor:
    // a flat 520px left a 1024px screen 165px of list to split between cards.
    <div className={cn(editorOpen && 'pr-[420px] 2xl:pr-[520px]')}>
      <PageHeader
        title="Prompts"
        keepTitle
        tag="reasoning assets"
        description="AI reasoning infrastructure. Structured, executable workflows."
        action={
          <>
            <LibraryButton section="prompts" />
            <Button onClick={openNewPrompt}>
              <Plus className="h-4 w-4" />
              New prompt
            </Button>
          </>
        }
      />
      <LibraryDialog section="prompts" />

      {error && (
        <PageBanner tone="error" onDismiss={clearError}>
          {error}
        </PageBanner>
      )}

      <InactiveAssetBanner
        items={inactivityItems}
        noun="prompt"
        months={inactivityMonths}
        onModify={openEditPrompt}
        onDelete={(id) => void removePrompt(id)}
      />

      <div className="flex min-w-0 flex-col gap-4">
        <PromptFilters onManageLabels={openLabelManager} />
        <PromptBulkBar />

        {loading && prompts.length === 0 ? (
          <LoadingBlock what="prompts" />
        ) : filtered.length === 0 ? (
          <EmptyState
            icon={PromptIcon}
            title={prompts.length === 0 ? 'No prompts yet' : 'Nothing matches'}
            description={
              prompts.length === 0
                ? 'A prompt holds a reusable instruction for your assistant. Create one, or start from the library.'
                : 'Try other filters, or clear them.'
            }
            action={
              prompts.length === 0 ? (
                <LibraryEmptyActions section="prompts" newLabel="New prompt" onNew={openNewPrompt} />
              ) : (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={resetFilters}
                >
                  Clear filters
                </Button>
              )
            }
          />
        ) : (
          <div
            className={cn(
              'grid gap-4',
              editorOpen
                ? 'grid-cols-1 2xl:grid-cols-2'
                : 'grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4',
            )}
          >
            {filtered.map((prompt) => (
              <PromptCard key={prompt.id} prompt={prompt} />
            ))}
          </div>
        )}
      </div>

      <PromptBlockEditor />
      <PromptPreviewModal />
      <LabelManagerDialog />
    </div>
  );
}
