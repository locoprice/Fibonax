import { memo, useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { ChevronRight, FolderInput, Loader2, Pin, PinOff, Send, Trash2, Zap } from 'lucide-react';
import { PromptIcon } from '@/components/shared/PromptIcon';
import { ActionMenu, ActionMenuItem, ActionMenuSeparator } from '@/components/ui/action-menu';
import { MoveToMenuView } from '@/components/shared/MoveToMenuView';
import { FolderIcon } from '@/lib/folderIcons';
import { buildFolderTree, flattenTree } from '@/lib/folderTree';
import { Badge } from '@/components/ui/badge';
import { SelectCheckbox } from '@/components/shared/SelectCheckbox';
import { Card, CardContent } from '@/components/ui/card';
import { SearchDetails } from '@/components/shared/SearchDetails';
import { StatusBadge } from '@/components/shared/StatusBadge';
import { TeamLastUseLine } from '@/components/shared/TeamLastUseLine';
import { ReviewStatusBadge } from '@/components/shared/ReviewStatusBadge';
import { cn } from '@/lib/utils';
import type { Prompt } from '@/types/database';
import { useUiStore } from '@/stores/uiStore';
import { useLabelStore } from '@/stores/labelStore';
import { usePromptStore } from '@/stores/promptStore';
import { resolveLabels } from '@/lib/labelUtils';
import { labelPrompt } from '@/lib/promptBlanks';
import { assembleBlocks } from '@/lib/promptUtils';
import { maxPromptUsage, promptStatus } from '@/lib/statusSignals';
import { evaluatePrompt, promptToEvaluatorInput } from '@/lib/usePromptEvaluator';
import { attributionTitle, useUserNameResolver } from '@/lib/useUserNames';
import { useCanPushToNotion } from '@/lib/useCanPushToNotion';
import { PROMPT_NOTION_PUSH_AVAILABLE } from '@/lib/notionTeam';
import { UsageDescription } from '@/components/shared/UsageDescription';

interface PromptCardProps {
  prompt: Prompt;
}

const STRATEGY_COLORS: Record<string, string> = {
  CoT: 'bg-[#EEF2FF] text-[#1B4FD8] border-[#BED0FF]',
  ToT: 'bg-[#F5F3FF] text-[#7C3AED] border-[#DDD6FE]',
  'Few-shot': 'bg-[#F0FDF4] text-[#15803D] border-[#BBF7D0]',
  'One-shot': 'bg-[#FFF7ED] text-[#C2410C] border-[#FED7AA]',
  RAG: 'bg-[#FFF1F2] text-[#BE123C] border-[#FECDD3]',
  Agentic: 'bg-[#0A0A0B] text-[#F5F5F5] border-[#2A2A2E]',
};

const MODEL_LABELS: Record<string, string> = {
  'claude-opus-4-7': 'Opus',
  'claude-sonnet-4-6': 'Sonnet',
  'claude-haiku-4-5': 'Haiku',
};

const COMPLEXITY_COLORS: Record<string, string> = {
  simple: 'text-success',
  medium: 'text-warning',
  complex: 'text-primary',
};

const PREVIEW_LIMIT = 130;

function getPreviewText(prompt: Prompt): string {
  if (prompt.blocks) {
    const assembled = assembleBlocks(prompt.blocks);
    if (assembled) {
      // Strip markdown headers for the card preview; a blank and a Brain read as their names.
      const stripped = labelPrompt(assembled.replace(/^##\s+\w+\n/gm, '')).trim();
      return stripped.length > PREVIEW_LIMIT
        ? `${stripped.slice(0, PREVIEW_LIMIT).trim()}…`
        : stripped;
    }
  }
  const content = labelPrompt(prompt.content);
  return content.length > PREVIEW_LIMIT ? `${content.slice(0, PREVIEW_LIMIT).trim()}…` : content;
}

export const PromptCard = memo(function PromptCard({ prompt }: PromptCardProps) {
  const openEditPrompt = useUiStore((s) => s.openEditPrompt);
  const openPromptPreview = useUiStore((s) => s.openPromptPreview);
  const markUsed = usePromptStore((s) => s.markUsed);
  const togglePin = usePromptStore((s) => s.togglePin);
  const removePrompt = usePromptStore((s) => s.removePrompt);
  const selected = usePromptStore((s) => s.selectedIds.has(prompt.id));
  const toggleSelectPrompt = usePromptStore((s) => s.toggleSelectPrompt);
  const editPrompt = usePromptStore((s) => s.editPrompt);
  const folders = usePromptStore((s) => s.folders);
  const showToast = useUiStore((s) => s.showToast);
  const pushPromptToNotion = usePromptStore((s) => s.pushPromptToNotion);
  const notionPushingIds = usePromptStore((s) => s.notionPushingIds);
  // The same team-only rule as the snippets' Notion column, and hidden for
  // everyone until the prompt push function exists (lib/notionTeam.ts).
  const showNotionPush = useCanPushToNotion() && PROMPT_NOTION_PUSH_AVAILABLE;
  const resolveUserName = useUserNameResolver();
  const labelCatalog = useLabelStore((s) => s.labels);
  const labelAssignments = useLabelStore((s) => s.promptLabels);
  const labels = useMemo(
    () => resolveLabels(prompt.id, labelAssignments, labelCatalog),
    [prompt.id, labelAssignments, labelCatalog],
  );
  const pushing = notionPushingIds.has(prompt.id);
  // Same two-step delete the snippets menu uses: one click arms, the next one
  // commits, and closing the menu disarms it again.
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Move to folder drills down inside the menu, as on a snippet row.
  const [view, setView] = useState<'actions' | 'folders'>('actions');
  const [moving, setMoving] = useState(false);
  const folderTargets = useMemo(
    () =>
      flattenTree(buildFolderTree(folders)).map(({ folder, depth }) => ({
        id: folder.id,
        name: folder.name,
        icon: <FolderIcon icon={folder.icon} className="h-3.5 w-3.5" />,
        depth,
      })),
    [folders],
  );

  const preview = getPreviewText(prompt);
  const strategyColor = prompt.strategy_type
    ? (STRATEGY_COLORS[prompt.strategy_type] ?? 'bg-bg-alt text-ink-muted border-line')
    : null;
  const modelLabel = prompt.preferred_model ? MODEL_LABELS[prompt.preferred_model] : null;
  const complexityColor = prompt.complexity_level
    ? (COMPLEXITY_COLORS[prompt.complexity_level] ?? 'text-ink-muted')
    : null;

  const lastUsed = prompt.last_used_at
    ? `Used ${formatDistanceToNow(new Date(prompt.last_used_at), { addSuffix: true })}`
    : 'Never used';

  // Usage decides the trophy; the efficiency score is the secondary signal and
  // can only raise "needs work". Selecting the scalar (not the array) keeps a
  // card from re-rendering every time an unrelated prompt changes.
  const libraryMax = usePromptStore((s) => maxPromptUsage(s.prompts));
  const evaluation = useMemo(() => evaluatePrompt(promptToEvaluatorInput(prompt)), [prompt]);
  const status = promptStatus(
    {
      usage_count: prompt.usage_count,
      is_malformed: prompt.is_malformed,
      score: evaluation.score,
    },
    libraryMax,
  );
  const statusDetail =
    status === 'top'
      ? `used ${prompt.usage_count.toLocaleString()} times`
      : status === 'weak'
        ? `scores ${evaluation.score.toFixed(1)}/10`
        : undefined;

  function handleUse(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    markUsed(prompt.id);
    openPromptPreview(prompt.id);
  }

  function handleNotionPush(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    void pushPromptToNotion(prompt.id);
  }

  function handlePin(e: React.MouseEvent<HTMLButtonElement>) {
    e.stopPropagation();
    void togglePin(prompt.id);
  }

  // Says where it went, with Undo putting it back where it was.
  async function handleMove(folderId: string | null, close: () => void) {
    const from = prompt.folder_id;
    const where = folderId ? (folders.find((f) => f.id === folderId)?.name ?? 'the folder') : null;
    setMoving(true);
    try {
      await editPrompt(prompt.id, { folder_id: folderId });
      close();
      showToast(
        where ? `"${prompt.name}" moved to ${where}.` : `"${prompt.name}" taken out of its folder.`,
        'success',
        {
          label: 'Undo',
          onClick: () => {
            editPrompt(prompt.id, { folder_id: from }).catch(() => {
              // Error surfaces via store.error → page-level banner.
            });
          },
        },
      );
    } catch {
      // Error surfaces via store.error → page-level banner.
    } finally {
      setMoving(false);
    }
  }

  async function handleDelete(close: () => void) {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    close();
    try {
      await removePrompt(prompt.id);
    } catch {
      // Error surfaces via store.error → page-level banner.
    }
  }

  return (
    <Card
      onClick={() => openEditPrompt(prompt.id)}
      className={cn(
        'flex h-full cursor-pointer flex-col p-5 transition-all hover:border-primary/30 hover:shadow-md',
        selected && 'border-primary/50 bg-primary-light/40',
        // Archived prompts dim, as archived snippets do: they are kept to be
        // restored, not to be used.
        prompt.review_status === 'archived' && 'opacity-50',
      )}
      title={
        prompt.review_status === 'archived'
          ? 'Archived — does not appear in the extension or on the phone'
          : undefined
      }
    >
      {/* Header row */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <SelectCheckbox
            checked={selected}
            label={`Select ${prompt.name}`}
            onChange={() => toggleSelectPrompt(prompt.id)}
          />
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-light text-primary">
            <PromptIcon className="h-4 w-4" />
          </div>
          <h3 className="truncate text-sm font-semibold text-ink" translate="no">{prompt.name}</h3>
          <ReviewStatusBadge status={prompt.review_status} />
          {status !== null && <StatusBadge status={status} detail={statusDetail} />}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {prompt.strategy_type && strategyColor && (
            <span
              translate="no"
              className={`inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 font-mono text-[11px] font-semibold ${strategyColor}`}
            >
              {prompt.strategy_type}
            </span>
          )}
          <ActionMenu
            label={`Actions for ${prompt.name}`}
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
                    icon={
                      prompt.pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />
                    }
                    label={prompt.pinned ? 'Unpin' : 'Pin to top'}
                    onClick={() => {
                      close();
                      void togglePin(prompt.id);
                    }}
                    disabled={moving}
                  />
                  <ActionMenuItem
                    icon={<FolderInput className="h-3.5 w-3.5" />}
                    label="Move to folder"
                    onClick={() => setView('folders')}
                    disabled={moving}
                    trailing={<ChevronRight className="h-3.5 w-3.5 text-ink-subtle" />}
                  />
                  <ActionMenuSeparator />
                  <ActionMenuItem
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    label={confirmDelete ? 'Click again to confirm' : 'Delete'}
                    danger
                    onClick={() => void handleDelete(close)}
                    disabled={moving}
                  />
                </>
              ) : (
                <MoveToMenuView
                  title="Move to folder"
                  targets={folderTargets}
                  currentId={prompt.folder_id}
                  noneLabel="No folder"
                  emptyHint="No folders yet. Create one with New folder, then it appears here."
                  busy={moving}
                  onBack={() => setView('actions')}
                  onPick={(id) => void handleMove(id, close)}
                />
              )
            }
          </ActionMenu>
        </div>
      </div>

      {/* Meta pills */}
      <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
        <SearchDetails
          name={prompt.name}
          labels={labels}
          labelCatalog={labelCatalog}
          onRemoveLabel={(labelId) => {
            const store = useLabelStore.getState();
            return store.setPromptLabels(prompt.id, (store.promptLabels.get(prompt.id) ?? []).filter((id) => id !== labelId));
          }}
        />
        {prompt.intent_category && (
          <Badge variant="neutral" className="text-[11px]">
            {prompt.intent_category}
          </Badge>
        )}
        {modelLabel && (
          <span className="text-[11px] font-medium text-ink-subtle">{modelLabel}</span>
        )}
        {prompt.complexity_level && complexityColor && (
          <span className={`text-[11px] font-medium ${complexityColor}`}>
            {prompt.complexity_level}
          </span>
        )}
        {prompt.output_type && (
          <Badge variant="outline" className="text-[11px]" translate="no">
            {prompt.output_type}
          </Badge>
        )}
      </div>

      <CardContent className="flex flex-1 flex-col px-0 pb-0 pt-3">
        {/* When to use it, in the author's words. Nothing is drawn without a note. */}
        <UsageDescription value={prompt.usage_description} className="mb-2" />

        {/* Content preview */}
        <p className="line-clamp-3 flex-1 text-sm leading-relaxed text-ink-muted" translate={preview ? 'no' : undefined}>
          {preview || (
            <span className="italic text-ink-subtle">No content yet — click to edit.</span>
          )}
        </p>

        {/* Footer: a prompt in a team folder says who used it last. */}
        <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-3">
          {prompt.organization_id && prompt.folder_id ? (
            <TeamLastUseLine kind="prompt" ids={[prompt.id]} />
          ) : (
            <span
              className="text-xs text-ink-subtle"
              title={attributionTitle(resolveUserName, prompt.user_id, prompt.updated_by, prompt.updated_at)}
            >
              {lastUsed}
            </span>
          )}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={handlePin}
              title={prompt.pinned ? 'Unpin' : 'Pin to top'}
              aria-pressed={prompt.pinned}
              className={
                'inline-flex h-7 w-7 items-center justify-center rounded-[8px] border transition-colors ' +
                (prompt.pinned
                  ? 'border-primary-light bg-primary-light text-primary hover:bg-primary-light/70'
                  : 'border-line bg-card text-ink-muted hover:border-primary/40 hover:text-primary')
              }
            >
              <Pin className={'h-3 w-3' + (prompt.pinned ? ' fill-current' : '')} />
            </button>
            {showNotionPush && (
              <button
                type="button"
                onClick={handleNotionPush}
                disabled={pushing}
                title={
                  prompt.notion_page_id
                    ? "Mirrored to your team's Notion database. Click to update (not team sharing)"
                    : "Mirror to your team's Notion database (not team sharing)"
                }
                className={
                  'inline-flex h-7 items-center gap-1.5 rounded-[8px] border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ' +
                  (prompt.notion_page_id
                    ? 'border-primary-light bg-primary-light text-primary hover:bg-primary-light/70'
                    : 'border-line bg-card text-ink-muted hover:border-primary/40 hover:text-primary')
                }
              >
                {pushing ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <Send className="h-3 w-3" />
                )}
                {prompt.notion_page_id ? 'Synced' : 'Sync'}
              </button>
            )}
            <button
              type="button"
              onClick={handleUse}
              className="inline-flex h-7 items-center gap-1.5 rounded-[8px] bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-dark"
            >
              <Zap className="h-3 w-3" />
              Use
            </button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
});
