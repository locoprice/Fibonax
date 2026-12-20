import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, Download } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { loadMemoryChunk, type SbMemoryChunkApi } from '@/lib/memoryChunk';
import { useMemoryStore } from '@/stores/memoryStore';
import { useUiStore } from '@/stores/uiStore';
import { cn } from '@/lib/utils';

/** "About me · 2026-12-20 09:00:00 (1/2)" read back as "About me". */
function headingOf(name: string): string {
  const cut = name.lastIndexOf(' · ');
  return cut === -1 ? name : name.slice(0, cut);
}

function describeCount(count: number): string {
  return `${count} item${count === 1 ? '' : 's'}`;
}

/**
 * Import what your AI knows, under the Brains grid beside the clean-up tip.
 * Opened, it hands out the prompt that makes ChatGPT, Claude or Gemini write
 * down what it remembers about the person, takes the answer back and saves it
 * into a Brain, one item per heading. The prompt and the cut come from
 * extension/shared/memory-chunk.js, which the phone's import sheet reads too.
 */
export function MemoryImportTip() {
  const spaces = useMemoryStore((s) => s.spaces);
  const importAiAnswer = useMemoryStore((s) => s.importAiAnswer);
  const trashImported = useMemoryStore((s) => s.trashImported);
  const showToast = useUiStore((s) => s.showToast);

  const [open, setOpen] = useState(false);
  const [chunker, setChunker] = useState<SbMemoryChunkApi | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const [answer, setAnswer] = useState('');
  const [spaceId, setSpaceId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    },
    [],
  );

  useEffect(() => {
    if (!open || chunker) return;
    let live = true;
    loadMemoryChunk()
      .then((api) => {
        if (live) setChunker(api);
      })
      .catch(() => {
        if (live) setLoadFailed(true);
      });
    return () => {
      live = false;
    };
  }, [open, chunker]);

  // The default Brain is selected until the person picks another one, and a
  // Brain trashed meanwhile is never left selected.
  const target = spaces.find((s) => s.id === spaceId) ?? spaces.find((s) => s.is_default) ?? spaces[0] ?? null;

  const items = useMemo(() => (chunker && answer.trim() ? chunker.aiImportItems(answer) : []), [chunker, answer]);
  const headings = useMemo(() => [...new Set(items.map((item) => headingOf(item.name)))], [items]);

  async function copyPrompt() {
    if (!chunker) return;
    try {
      await navigator.clipboard.writeText(chunker.AI_IMPORT_PROMPT);
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      showToast('Could not copy. Select the text and copy it yourself.', 'error');
    }
  }

  async function save() {
    if (!chunker || !target || saving) return;
    // Cut again at the moment of saving, so the names carry the moment of the save.
    const toSave = chunker.aiImportItems(answer);
    if (toSave.length === 0) {
      setError('Nothing to save yet. Paste the AI’s answer first.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const ids = await importAiAnswer(target.id, toSave);
      setAnswer('');
      showToast(`Saved ${describeCount(ids.length)} to "${target.name}". Check them, then approve.`, 'success', {
        label: 'Undo',
        onClick: () => {
          trashImported(ids).then(
            () => showToast('Import undone. The items are in the Brain’s trash.'),
            (err: unknown) =>
              showToast(err instanceof Error ? err.message : 'Could not undo the import.', 'error'),
          );
        },
      });
    } catch (err) {
      setError(
        `Nothing was saved. ${err instanceof Error ? err.message : 'Could not save the answer.'} Try again.`,
      );
    } finally {
      setSaving(false);
    }
  }

  const fieldClass =
    'w-full rounded-[12px] border border-line bg-card px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';

  return (
    <Card className="p-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="memory-import-tip"
        className="flex w-full items-center gap-3 rounded-[16px] px-5 py-3 text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
      >
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] bg-primary-light text-primary">
          <Download className="h-4 w-4" aria-hidden="true" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-semibold text-ink">Import what your AI knows</span>
          <span className="text-xs text-ink-muted">
            Bring what ChatGPT, Claude or Gemini remembers about you into a Brain.
          </span>
        </span>
        <ChevronDown
          className={cn('h-4 w-4 shrink-0 text-ink-subtle transition-transform', open && 'rotate-180')}
          aria-hidden="true"
        />
      </button>

      {open ? (
        <div id="memory-import-tip" className="flex flex-col gap-4 border-t border-line px-5 pb-5 pt-4">
          {loadFailed ? (
            <p className="text-sm text-danger" role="alert">
              This part of the page did not load. Reload the page and try again.
            </p>
          ) : !chunker ? (
            <p className="text-sm text-ink-muted">Loading…</p>
          ) : (
            <>
              <div className="flex flex-col gap-3">
                <p className="text-sm text-ink-muted">
                  <span className="font-semibold text-ink">1.</span> Copy this prompt and paste it into the AI
                  you use. It writes down what it knows about you, under short headings.
                </p>
                <pre className="whitespace-pre-wrap rounded-[10px] border border-line bg-bg-alt p-4 font-sans text-xs leading-relaxed text-ink">
                  {chunker.AI_IMPORT_PROMPT}
                </pre>
                <div>
                  <Button size="sm" variant="ghost" onClick={() => void copyPrompt()}>
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copied ? 'Copied' : 'Copy prompt'}
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="memory-import-answer" className="text-sm text-ink-muted">
                  <span className="font-semibold text-ink">2.</span> Copy the AI&apos;s answer and paste it here.
                </label>
                <textarea
                  id="memory-import-answer"
                  translate="no"
                  value={answer}
                  rows={8}
                  placeholder="Use the copy button on the AI's answer, then paste here."
                  onChange={(event) => {
                    setAnswer(event.target.value);
                    if (error) setError('');
                  }}
                  className={cn(fieldClass, 'resize-y py-2 font-mono leading-relaxed')}
                />
                <p className="text-xs text-ink-muted" aria-live="polite">
                  {items.length > 0 ? (
                    <>
                      Saves {describeCount(items.length)}:{' '}
                      <span translate="no">{headings.join(', ')}</span>
                    </>
                  ) : (
                    'Each heading in the answer becomes one item.'
                  )}
                </p>
              </div>

              <div className="flex flex-col gap-1.5">
                <label htmlFor="memory-import-brain" className="text-sm text-ink-muted">
                  <span className="font-semibold text-ink">3.</span> Pick the Brain to save it in.
                </label>
                <select
                  id="memory-import-brain"
                  value={target?.id ?? ''}
                  onChange={(event) => setSpaceId(event.target.value)}
                  disabled={spaces.length === 0}
                  className={cn(fieldClass, 'h-10 sm:max-w-xs')}
                >
                  {spaces.map((space) => (
                    <option key={space.id} value={space.id} translate="no">
                      {space.name}
                    </option>
                  ))}
                </select>
              </div>

              {error ? (
                <p className="text-sm text-danger" role="alert">
                  {error}
                </p>
              ) : null}

              <div className="flex flex-wrap items-center gap-3">
                <Button size="sm" onClick={() => void save()} disabled={saving || !target || items.length === 0}>
                  {saving ? 'Saving…' : items.length > 1 ? `Save ${items.length} items` : 'Save to Brain'}
                </Button>
                <span className="text-xs text-ink-muted">
                  Saved items are marked AI generated until you approve them.
                </span>
              </div>
            </>
          )}
        </div>
      ) : null}
    </Card>
  );
}
