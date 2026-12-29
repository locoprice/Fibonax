import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Check, Copy, Loader2 } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { useUiStore } from '@/stores/uiStore';
import { usePromptStore } from '@/stores/promptStore';
import { assembleBlocks } from '@/lib/promptUtils';
import {
  promptBrainRefs,
  putBrains,
  resolvePromptBrains,
  type ResolvedPrompt,
} from '@/lib/promptBrain';
import { labelBlanks, labelPrompt } from '@/lib/promptBlanks';
import { applyInteractiveSteps, loadInteractiveSteps } from '@/lib/interactiveSteps';
import { ifUsesAllowed, recordUses, startTokenUse, type UseKind, type UsesNotice } from '@/lib/tokenUse';
import { UsageDescription } from '@/components/shared/UsageDescription';
import { PromptFillForm, PromptFillWarning, usePromptFill } from '@/features/prompts/PromptFillForm';
import { cn } from '@/lib/utils';

/** Why a Brain the prompt names is not in the text, in plain words. */
function brainNote(brain: ResolvedPrompt['unavailable'][number]): string {
  const name = brain.name || 'The Brain';
  if (brain.reason === 'empty') return `The Brain “${name}” is empty, so there is nothing to add.`;
  if (brain.reason === 'failed') return `The Brain “${name}” could not be loaded. Check your connection.`;
  return `The Brain “${name}” is not available here: it may be in the trash, or it belongs to the prompt's author.`;
}

const MODEL_LABELS: Record<string, string> = {
  'claude-opus-4-7': 'Opus 4',
  'claude-sonnet-4-6': 'Sonnet 4',
  'claude-haiku-4-5': 'Haiku 4',
};

export function PromptPreviewModal() {
  const promptPreviewId = useUiStore((s) => s.promptPreviewId);
  const closePromptPreview = useUiStore((s) => s.closePromptPreview);
  const promptDraftContent = useUiStore((s) => s.promptDraftContent);
  const closePromptDraftPreview = useUiStore((s) => s.closePromptDraftPreview);
  const prompts = usePromptStore((s) => s.prompts);

  const [copied, setCopied] = useState(false);
  // Interactive Steps for every prompt is switched in the prompt editor and kept
  // by the browser (lib/interactiveSteps). Read again on every open so the latest choice shows.
  const [stepsOn, setStepsOn] = useState(false);
  const timerRef = useRef<number | null>(null);
  // One opening of the Use window is one use, however often Copy is clicked.
  const countedRef = useRef(false);
  const [usesNotice, setUsesNotice] = useState<UsesNotice | null>(null);

  const prompt = promptPreviewId
    ? (prompts.find((p) => p.id === promptPreviewId) ?? null)
    : null;

  const isDraftMode = promptPreviewId === null && promptDraftContent !== null;
  const isOpen = !!prompt || isDraftMode;

  const built: string = isDraftMode
    ? (promptDraftContent ?? '')
    : prompt
      ? (prompt.blocks && prompt.blocks.length > 0
          ? assembleBlocks(prompt.blocks, {
              askUserQuestions: prompt.ask_user_questions,
              temperature: prompt.temperature,
              interactiveSteps: true,
            })
          : prompt.content)
      : '';

  // A Brain the prompt carries is read when the preview opens (lib/promptBrain),
  // so what is shown, and copied, holds the Brain as it is now. Until it has
  // arrived the text names the Brain in its place and Copy waits.
  const refs = useMemo(() => promptBrainRefs(built), [built]);
  const [brains, setBrains] = useState<(ResolvedPrompt & { built: string }) | null>(null);
  const [brainError, setBrainError] = useState(false);
  const [brainAttempt, setBrainAttempt] = useState(0);

  // Nothing is carried from one open to the next: a reopened window reads the
  // Brain again before Copy is offered, and an error belongs to the open it
  // happened in.
  useEffect(() => {
    if (isOpen) return;
    setBrains(null);
    setBrainError(false);
  }, [isOpen]);

  useEffect(() => {
    setBrainError(false);
    if (!isOpen || refs.length === 0) return;
    let live = true;
    resolvePromptBrains(built).then(
      (resolved) => {
        if (live) setBrains({ built, ...resolved });
      },
      () => {
        if (live) setBrainError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [isOpen, built, refs, brainAttempt]);

  // Only a read of this very text counts: the last prompt's Brain is not this one's.
  const read = brains?.built === built ? brains : null;
  const brainsReady = refs.length === 0 || read !== null;
  const brainsPending = !brainsReady && !brainError;
  const unavailable = read ? read.unavailable : [];
  // A read that failed, of the module or of a Brain, can be tried again.
  const canRetry = brainError || unavailable.some((brain) => brain.reason === 'failed');

  function retryBrains() {
    setBrains(null);
    setBrainError(false);
    setBrainAttempt((n) => n + 1);
  }

  // A prompt with blanks is filled in here, and its Brains go in after the
  // answers, so nothing in a Brain is ever taken for a blank. Until the form
  // is on screen its blanks show by name.
  const fill = usePromptFill(built, isOpen);
  const filled = fill.view ? fill.view.preview : fill.asks ? labelBlanks(built) : built;
  const assembled = !brainsReady
    ? labelPrompt(filled)
    : !read
      ? filled
      : fill.asks
        ? putBrains(filled, read.byToken)
        : read.text;

  // What Copy puts on the clipboard, so the preview never differs from the paste.
  const output = applyInteractiveSteps(assembled, stepsOn);
  const canCopy = output.length > 0 && brainsReady && (!fill.asks || fill.view !== null);

  useEffect(() => {
    if (isOpen) setStepsOn(loadInteractiveSteps());
  }, [isOpen]);

  useEffect(() => {
    void startTokenUse();
  }, []);

  useEffect(() => {
    countedRef.current = false;
    setUsesNotice(null);
  }, [promptPreviewId]);

  useEffect(() => {
    setCopied(false);
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, [prompt, promptDraftContent]);

  function handleOpenChange(open: boolean) {
    if (!open) {
      if (isDraftMode) closePromptDraftPreview();
      else closePromptPreview();
    }
  }

  function handleCopy() {
    if (!canCopy) return;
    if (fill.check()) copyNow();
  }

  // A draft is still being written, so copying it is not a use.
  function copyNow() {
    if (isDraftMode || countedRef.current) {
      void copyOutput([]);
      return;
    }
    const kinds: UseKind[] = refs.length > unavailable.length ? ['prompt', 'brain'] : ['prompt'];
    ifUsesAllowed(kinds, () => void copyOutput(kinds), setUsesNotice);
  }

  async function copyOutput(kinds: UseKind[]) {
    try {
      await navigator.clipboard.writeText(output);
      setUsesNotice(null);
      if (kinds.length > 0) {
        countedRef.current = true;
        void recordUses(kinds);
      }
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard denied — silent.
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleOpenChange}>
      {/* pr-10 makes room for the built-in DialogContent close button (absolute right-4 top-4) */}
      <DialogContent
        className={cn('overflow-hidden p-0', fill.asks ? 'max-w-[960px]' : 'max-w-2xl')}
        // The form puts the caret in its first box, once it is there.
        onOpenAutoFocus={fill.asks ? (e) => e.preventDefault() : undefined}
      >
        {/* Header */}
        <DialogHeader className="border-b border-line px-6 pb-4 pt-6 pr-10">
          <DialogTitle className="text-base font-semibold text-ink">
            {isDraftMode ? 'Draft preview' : (prompt?.name ?? '')}
          </DialogTitle>
          {!isDraftMode && prompt && (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {prompt.strategy_type && (
                <Badge variant="primary">{prompt.strategy_type}</Badge>
              )}
              {prompt.intent_category && (
                <Badge variant="neutral">{prompt.intent_category}</Badge>
              )}
              {prompt.preferred_model && (
                <Badge variant="outline">
                  {MODEL_LABELS[prompt.preferred_model] ?? prompt.preferred_model}
                </Badge>
              )}
              {prompt.thinking_mode && (
                <Badge variant="outline">{prompt.thinking_mode}</Badge>
              )}
            </div>
          )}
          {!isDraftMode && prompt && (
            <UsageDescription value={prompt.usage_description} clamp={false} className="mt-3" />
          )}
        </DialogHeader>

        {/* What the prompt asks for on the left, the finished text on the right.
            A prompt with no blanks is its text alone. */}
        <div className={cn(fill.asks && 'max-h-[60vh] overflow-y-auto sm:grid sm:h-[min(480px,60vh)] sm:max-h-none sm:grid-cols-[5fr_8fr] sm:overflow-hidden')}>
          {fill.asks && <PromptFillForm fill={fill} />}
          <div className={cn('px-6 py-5', fill.asks ? 'min-h-0 min-w-0 sm:overflow-y-auto' : 'max-h-[420px] overflow-y-auto')}>
            {fill.asks && <h3 className="mb-3 text-[13px] font-semibold text-ink">Your prompt</h3>}
            {output ? (
              <pre className="whitespace-pre-wrap break-words font-mono text-sm leading-relaxed text-ink" translate="no">
                {output}
              </pre>
            ) : (
              <p className="text-sm italic text-ink-subtle">
                {isDraftMode
                  ? 'No content yet — enable at least one block and add text.'
                  : 'This prompt has no content yet. Open the editor to add blocks.'}
              </p>
            )}
          </div>
        </div>

        <PromptFillWarning fill={fill} onCopyAnyway={copyNow} />

        {usesNotice && (
          <div role="alert" className="-mb-4 border-t border-line bg-primary-light px-6 py-4">
            <p className="text-sm font-semibold text-ink">{usesNotice.title}</p>
            <p className="mt-1 text-sm text-ink-muted">{usesNotice.text}</p>
            <Link
              to="/settings?tab=billing"
              onClick={() => handleOpenChange(false)}
              className="mt-3 inline-flex min-h-11 items-center rounded-[10px] bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              {usesNotice.buy}
            </Link>
            <Link
              to="/settings?tab=billing"
              onClick={() => handleOpenChange(false)}
              className="ml-2 inline-flex min-h-11 items-center rounded-[10px] px-4 text-sm font-semibold text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {usesNotice.pro}
            </Link>
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-between gap-4 border-t border-line px-6 py-4">
          <div className="flex min-w-0 flex-col gap-1 text-xs text-ink-subtle">
            <p>
              {output.length > 0
                ? `${output.length.toLocaleString()} characters`
                : isDraftMode ? 'Empty draft' : 'Empty prompt'}
            </p>
            {brainsPending && (
              <p className="flex items-center gap-1.5" role="status">
                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                Loading the Brain…
              </p>
            )}
            {brainError && (
              <p className="text-danger" role="alert">
                The Brain could not be loaded. Check your connection.
              </p>
            )}
            {unavailable.map((brain) => (
              <p key={brain.id}>{brainNote(brain)}</p>
            ))}
            {canRetry && (
              <button
                type="button"
                onClick={retryBrains}
                className="self-start font-medium text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
              >
                Try again
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            disabled={!canCopy}
            className="inline-flex h-9 items-center gap-2 rounded-[10px] bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-40"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy to clipboard
              </>
            )}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
