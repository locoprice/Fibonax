import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, Plus, X } from 'lucide-react';
import { AutoGrowTextarea } from '@/features/prompts/AutoGrowTextarea';

const ROW_BUTTON =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-ink-muted transition-colors hover:bg-bg-alt hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40';

interface OwnLineListProps<T> {
  /** Id of the heading. */
  id: string;
  title: string;
  hint: string;
  /** What one row is, for the buttons and screen readers: "question", "step". */
  noun: string;
  placeholder: string;
  items: readonly T[];
  blank: T;
  textOf: (item: T) => string;
  withText: (item: T, text: string) => T;
  onChange: (next: T[]) => void;
  /** Offers "Move up" on every row but the first. */
  movable?: boolean;
  /** Drawn left of a row, as tall as the row. Decorative. */
  renderMarker?: (item: T, index: number) => ReactNode;
  /** A control on its own line under a row's text. */
  renderUnder?: (item: T, index: number) => ReactNode;
  footer?: ReactNode;
}

/**
 * The lines a person adds under a switch in the prompt editor: their own
 * questions, their own steps. One line each, in order; a row left blank is
 * not saved.
 */
export function OwnLineList<T>({
  id,
  title,
  hint,
  noun,
  placeholder,
  items,
  blank,
  textOf,
  withText,
  onChange,
  movable = false,
  renderMarker,
  renderUnder,
  footer,
}: OwnLineListProps<T>) {
  // The row the cursor goes to after Add, Remove or Move; -1 is the Add button.
  const [focusRow, setFocusRow] = useState<number | null>(null);
  const listRef = useRef<HTMLOListElement>(null);
  const addRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (focusRow === null) return;
    if (focusRow < 0) addRef.current?.focus();
    else listRef.current?.querySelectorAll('textarea')[focusRow]?.focus();
    setFocusRow(null);
  }, [focusRow]);

  // Goes to the first blank row when there is one, so Add never piles up blanks.
  function add() {
    const empty = items.findIndex((item) => textOf(item).trim() === '');
    if (empty === -1) onChange([...items, blank]);
    setFocusRow(empty === -1 ? items.length : empty);
  }

  function remove(index: number) {
    onChange(items.filter((_, i) => i !== index));
    setFocusRow(Math.min(index, items.length - 2));
  }

  function moveUp(index: number) {
    const next = [...items];
    next.splice(index - 1, 0, ...next.splice(index, 1));
    onChange(next);
    setFocusRow(index - 1);
  }

  return (
    <div role="group" aria-labelledby={id} className="mb-2 mt-1 border-l border-line pl-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <h4 id={id} className="text-[13px] font-semibold text-ink">
            {title} <span className="font-normal text-ink-subtle">· optional</span>
          </h4>
          <p className="text-xs leading-relaxed text-ink-muted">{hint}</p>
        </div>
        <button
          ref={addRef}
          type="button"
          onClick={add}
          aria-label={`Add a ${noun}`}
          title={`Add a ${noun}`}
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] border border-line bg-card text-primary transition-colors hover:border-primary/30 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
        >
          <Plus className="h-4 w-4" aria-hidden />
        </button>
      </div>
      {items.length > 0 && (
        <ol ref={listRef} className="mt-2 space-y-2">
          {items.map((item, index) => (
            <li key={index} className="flex items-stretch gap-2">
              {renderMarker && (
                <div aria-hidden className="flex w-6 shrink-0 flex-col items-center pt-2.5">
                  {renderMarker(item, index)}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex items-start gap-1">
                  <div className="min-w-0 flex-1">
                    <AutoGrowTextarea
                      rows={1}
                      value={textOf(item)}
                      onChange={(text) =>
                        onChange(items.map((it, i) => (i === index ? withText(it, text.replace(/[\r\n]+/g, ' ')) : it)))
                      }
                      onKeyDown={(e) => {
                        // A row is one line: Enter goes on to the next one.
                        if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        if (textOf(item).trim() !== '') add();
                      }}
                      aria-label={`${noun.charAt(0).toUpperCase()}${noun.slice(1)} ${index + 1}`}
                      placeholder={placeholder}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => remove(index)}
                    aria-label={`Remove ${noun} ${index + 1}`}
                    title="Remove"
                    className={`mt-1.5 ${ROW_BUTTON}`}
                  >
                    <X className="h-4 w-4" aria-hidden />
                  </button>
                </div>
                {(renderUnder || movable) && (
                  <div className="mt-1 flex items-center gap-1">
                    {renderUnder?.(item, index)}
                    {movable && index > 0 && (
                      <button
                        type="button"
                        onClick={() => moveUp(index)}
                        aria-label={`Move ${noun} ${index + 1} up`}
                        title="Move up"
                        className={`ml-auto ${ROW_BUTTON}`}
                      >
                        <ArrowUp className="h-4 w-4" aria-hidden />
                      </button>
                    )}
                    {/* Keeps the menus one width: the first row has nowhere to move. */}
                    {movable && index === 0 && <span aria-hidden className="h-8 w-8 shrink-0" />}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
      {footer}
    </div>
  );
}
