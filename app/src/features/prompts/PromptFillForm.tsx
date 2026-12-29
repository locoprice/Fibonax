import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import { FillProgress } from '@/features/snippets/FillProgress';
import { PreviewField, UnfinishedList, flagText } from '@/features/snippets/fillFields';
import { useFillAnswers, withoutKeys, type FillAnswers } from '@/features/snippets/useFillAnswers';
import {
  fillFormApi,
  formulaEngine,
  loadFillFormEngine,
  promptForm,
  unfinishedItems,
  unfinishedWords,
  type SbFillFormViewModel,
  type SbUnfinishedItem,
} from '@/lib/fillFormEngine';
import { promptBlanks } from '@/lib/promptBlanks';

export interface PromptFill {
  /** The prompt asks for something, so the window carries its form. */
  asks: boolean;
  /** The form as it stands, or null while it is not on screen. */
  view: SbFillFormViewModel | null;
  failed: boolean;
  answers: FillAnswers;
  /** Boxes Copy found empty, while the person decides; null for no question open. */
  warning: SbUnfinishedItem[] | null;
  /** The note under each box Fix it marked. */
  flagged: Record<string, string>;
  /** True when the prompt may go out. False when an empty box is asked about first. */
  check: () => boolean;
  /** Closes the question: `fix` marks the empty boxes and goes to the first. */
  answer: (fix: boolean) => void;
  formRef: React.RefObject<HTMLDivElement>;
}

/**
 * The form of a prompt with blanks: what it asks for, what has been answered,
 * and the finished text. `text` is the prompt as saved, its Brains still
 * tokens. The answers belong to one opening of the window and are never saved.
 */
export function usePromptFill(text: string, open: boolean): PromptFill {
  const asks = useMemo(() => open && promptBlanks(text).length > 0, [open, text]);
  const [ready, setReady] = useState(() => fillFormApi() !== null && formulaEngine() !== null);
  const [failed, setFailed] = useState(false);
  const [warning, setWarning] = useState<SbUnfinishedItem[] | null>(null);
  const [flagged, setFlagged] = useState<Record<string, string>>({});
  const formRef = useRef<HTMLDivElement>(null);

  const touched = useCallback((keys: readonly string[]) => {
    setFlagged((prev) => withoutKeys(prev, keys));
    setWarning(null);
  }, []);
  const answers = useFillAnswers(touched);
  const { values, fmts, others, clear } = answers;

  useEffect(() => {
    if (!asks) return;
    let live = true;
    setFailed(false);
    loadFillFormEngine().then(
      () => {
        if (live) setReady(true);
      },
      () => {
        if (live) setFailed(true);
      },
    );
    return () => {
      live = false;
    };
  }, [asks]);

  // Another prompt, or the same one opened again, starts from an empty form.
  useEffect(() => {
    clear();
    setWarning(null);
    setFlagged({});
  }, [open, text, clear]);

  const view = useMemo(
    () => (asks && ready ? promptForm(text, values, { fieldFmt: fmts, other: others }) : null),
    [asks, ready, text, values, fmts, others],
  );

  // The first box takes the caret as soon as the form is there.
  const shown = view !== null;
  useEffect(() => {
    if (shown) formRef.current?.querySelector<HTMLElement>('input, textarea, summary')?.focus();
  }, [shown, text]);

  function check(): boolean {
    if (!view) return !asks;
    // Only what was left empty: a prompt's own words are instructions, full of
    // the [notes] and gaps this check looks for in a message.
    const empty = unfinishedItems('', view.fields);
    if (empty.length === 0) return true;
    setWarning(empty);
    return false;
  }

  function answer(fix: boolean) {
    const items = warning ?? [];
    setWarning(null);
    if (!fix) return;
    setFlagged(Object.fromEntries(items.map((item) => [item.key, flagText([item])])));
    const row = Array.from(formRef.current?.querySelectorAll<HTMLElement>('[data-fill-key]') ?? []).find(
      (el) => el.dataset.fillKey === items[0]?.key,
    );
    row?.querySelector<HTMLElement>('input, textarea, summary')?.focus();
  }

  return { asks, view, failed, answers, warning, flagged, check, answer, formRef };
}

/** The boxes of a prompt's form, one under the other. */
export function PromptFillForm({ fill }: { fill: PromptFill }) {
  const { view, failed, answers, flagged, formRef } = fill;
  const fields = view?.fields ?? [];
  return (
    <section aria-label="Fill in" className="flex min-h-0 min-w-0 flex-col border-b border-line sm:border-b-0 sm:border-r">
      <h3 className="shrink-0 px-6 pb-3 pt-5 text-[13px] font-semibold text-ink">Fill in</h3>
      <div className="shrink-0 px-2">
        <FillProgress progress={view?.progress} />
      </div>
      <div ref={formRef} className="min-h-0 flex-1 sm:overflow-y-auto px-6 pb-5">
        {failed ? (
          <p role="alert" className="flex items-start gap-1.5 text-xs leading-relaxed text-danger">
            <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden />
            The form could not be loaded. Reload the page to try again.
          </p>
        ) : !view ? (
          <p role="status" className="text-xs leading-relaxed text-ink-subtle">
            Getting the form ready…
          </p>
        ) : (
          <div className="flex flex-col gap-4" translate="no">
            {fields.map((field) => (
              <div key={field.key} data-fill-key={field.key}>
                <PreviewField
                  field={field}
                  note={flagged[field.key] ? { text: flagged[field.key] ?? '', warn: true } : null}
                  onChange={(value) => answers.setValue(fields, field.key, value)}
                  onFormat={(format) => answers.setFormat(field.key, format)}
                  onToggleOption={(option, checked) => answers.toggleOption(fields, field, option, checked)}
                  onToggleOther={(checked) => answers.toggleOther(field, checked)}
                  onOtherText={(next) => answers.setOtherText(field, next)}
                />
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** The question Copy asks when a box was left empty, with its two answers. */
export function PromptFillWarning({ fill, onCopyAnyway }: { fill: PromptFill; onCopyAnyway: () => void }) {
  const { warning, view, answer } = fill;
  if (!warning) return null;
  return (
    <div className="border-t border-line px-6 py-4">
      <UnfinishedList
        title={unfinishedWords('title')}
        items={warning}
        fields={view?.fields ?? []}
        actions={
          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => {
                answer(false);
                onCopyAnyway();
              }}
              className="inline-flex h-8 items-center rounded-[10px] border border-line bg-card px-3 text-xs font-medium text-ink transition-colors hover:border-primary/30 hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {unfinishedWords('copy-anyway')}
            </button>
            <button
              type="button"
              autoFocus
              onClick={() => answer(true)}
              className="inline-flex h-8 items-center rounded-[10px] bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-dark focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              {unfinishedWords('fix')}
            </button>
          </div>
        }
      />
    </div>
  );
}
