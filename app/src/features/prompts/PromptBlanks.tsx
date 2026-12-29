import { useRef } from 'react';
import { Calendar, Hash, ListChecks, Pencil, Trash2, Type, type LucideIcon } from 'lucide-react';
import type { BlankKind, ListedBlank } from '@/lib/promptBlanks';

const KINDS: readonly { kind: BlankKind; label: string; Icon: LucideIcon }[] = [
  { kind: 'text', label: 'Text', Icon: Type },
  { kind: 'choice', label: 'Choice', Icon: ListChecks },
  { kind: 'number', label: 'Number', Icon: Hash },
  { kind: 'date', label: 'Date', Icon: Calendar },
];

const CHIP_BUTTON =
  'inline-flex h-8 shrink-0 items-center gap-1.5 rounded-[10px] border border-line bg-card px-2.5 text-xs font-medium text-ink-muted transition-colors hover:border-primary/30 hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';
const ROW_BUTTON =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-ink-muted transition-colors hover:bg-bg-alt focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

interface PromptBlanksProps {
  blanks: readonly ListedBlank[];
  /** What the last Save or Remove did, while it can still be undone. */
  undoNote: { did: string; title: string } | null;
  onAdd: (kind: BlankKind) => void;
  onEdit: (blank: ListedBlank) => void;
  onRemove: (blank: ListedBlank) => void;
  onUndo: () => void;
}

/**
 * The blanks of the prompt being written: four buttons that add one where the
 * cursor is, and every one it holds with Edit and Remove. A blank with a
 * setting the window does not show keeps Remove alone.
 */
export function PromptBlanks({ blanks, undoNote, onAdd, onEdit, onRemove, onUndo }: PromptBlanksProps) {
  const groupRef = useRef<HTMLDivElement>(null);

  // The button that was pressed is gone after it, so the focus stays with the
  // list instead of falling off the page.
  function andStay(action: () => void) {
    action();
    groupRef.current?.focus({ preventScroll: true });
  }

  return (
    <div ref={groupRef} tabIndex={-1} role="group" aria-labelledby="prompt-blanks" className="focus:outline-none">
      <h3 id="prompt-blanks" className="text-[13px] font-semibold text-ink">
        Blanks to fill in <span className="font-normal text-ink-subtle">· optional</span>
      </h3>
      <p className="mt-1 text-xs leading-relaxed text-ink-muted">
        Fibonax asks for these each time you use the prompt, so one prompt covers many cases.
      </p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {KINDS.map(({ kind, label, Icon }) => (
          <button
            key={kind}
            type="button"
            // The text box keeps its caret, which is where the blank goes.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onAdd(kind)}
            aria-label={`Add a ${label.toLowerCase()} blank`}
            className={CHIP_BUTTON}
          >
            <Icon className="h-3.5 w-3.5" aria-hidden />
            {label}
          </button>
        ))}
      </div>
      {blanks.length > 0 && (
        <ul className="mt-3 divide-y divide-line rounded-[12px] border border-line bg-card" aria-label="Blanks in this prompt">
          {/* A row keeps its place, not its name: a renamed blank keeps its Edit button, and the focus on it. */}
          {blanks.map((blank, i) => (
            <li key={i} className="flex items-center gap-1 py-1.5 pl-3 pr-1.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-ink" title={blank.title} translate="no">
                  {blank.title}
                </p>
                <p className="truncate text-xs text-ink-muted">
                  <span translate="no">
                    {blank.detail}
                    {blank.places > 1 && ' · '}
                  </span>
                  {blank.places > 1 && <span>in {blank.places} places</span>}
                </p>
              </div>
              {blank.cfg && (
                <button
                  type="button"
                  onClick={() => onEdit(blank)}
                  aria-label={`Edit ${blank.title}`}
                  title="Edit"
                  className={`${ROW_BUTTON} hover:text-ink`}
                >
                  <Pencil className="h-4 w-4" aria-hidden />
                </button>
              )}
              <button
                type="button"
                onClick={() => andStay(() => onRemove(blank))}
                aria-label={`Remove ${blank.title}`}
                title="Remove"
                className={`${ROW_BUTTON} hover:text-danger`}
              >
                <Trash2 className="h-4 w-4" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p role="status" className={undoNote ? 'mt-2 text-xs text-ink-muted' : 'sr-only'}>
        {undoNote && (
          <>
            {undoNote.did}
            <span translate="no"> “{undoNote.title}”</span>.{' '}
            <button
              type="button"
              onClick={() => andStay(onUndo)}
              className="rounded-[4px] font-medium text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              Undo
            </button>
          </>
        )}
      </p>
    </div>
  );
}
