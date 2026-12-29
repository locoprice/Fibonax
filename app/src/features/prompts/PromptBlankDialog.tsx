import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Segmented } from '@/components/ui/segmented';
import { Switch } from '@/components/ui/switch';
import { AutoGrowTextarea } from '@/features/prompts/AutoGrowTextarea';
import { DATE_FORMAT_OPTIONS } from '@/lib/formDateToken';
import { MENU_OTHER_LABEL } from '@/lib/formMenuToken';
import { CURRENCIES, CURRENCY_CODES, isValidNumberDefault, type CurrencyCode, type NumberFormat } from '@/lib/formNumberToken';
import {
  BLANK_TITLE_MAX,
  blankNameFor,
  buildBlank,
  cleanBlankTitle,
  cleanChoice,
  newBlank,
  type BlankConfig,
  type BlankKind,
  type ListedBlank,
} from '@/lib/promptBlanks';
import { cn } from '@/lib/utils';

const LABEL = 'mb-1.5 block text-[13px] font-semibold text-ink';
const HINT = 'mt-1.5 text-xs leading-relaxed text-ink-muted';
const ERROR = 'mt-1.5 text-xs leading-relaxed text-danger';
const SELECT =
  'h-10 w-full rounded-[12px] border border-line bg-card px-3 text-sm text-ink focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';

const KIND_OPTIONS: readonly { value: BlankKind; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'choice', label: 'Choice' },
  { value: 'number', label: 'Number' },
  { value: 'date', label: 'Date' },
];

const KIND_HINT: Record<BlankKind, string> = {
  text: 'You type the words.',
  choice: 'You pick from a list.',
  number: 'You type a number.',
  date: 'You pick a day. It opens on today.',
};

const TITLE_EXAMPLE: Record<BlankKind, string> = {
  text: 'Topic',
  choice: 'Tone',
  number: 'Word count',
  date: 'Deadline',
};

const FORMAT_OPTIONS: readonly { value: NumberFormat; label: string }[] = [
  { value: 'plain', label: 'Number' },
  { value: 'currency', label: 'Money' },
  { value: 'percent', label: 'Percent' },
];

/** What the window opens on: a new blank of a kind, or one already in the prompt. */
export type BlankWindow =
  | { mode: 'new'; kind: BlankKind; title: string }
  | { mode: 'edit'; blank: ListedBlank; cfg: BlankConfig };

interface PromptBlankDialogProps {
  /** Null keeps it closed. Must stay the same object while open: the window reloads when it changes. */
  target: BlankWindow | null;
  /** Every blank the prompt asks for now, so no two share a name. */
  blanks: readonly ListedBlank[];
  /** The part a new blank goes into, by the name on screen. */
  partTitle: string;
  onClose: () => void;
  /** Gives the focus back to the text once a new blank's window has gone. */
  onReturn: () => void;
  onSave: (token: string, name: string) => void;
  /** Puts a blank the prompt already asks for in one more place. */
  onReuse: (blank: ListedBlank) => void;
}

/**
 * Adds one blank to a prompt, or changes one: the words above its box and what
 * goes in it. The token is written by the same builders a snippet's fields
 * use (lib/promptBlanks.ts) and never shown.
 */
export function PromptBlankDialog({ target, blanks, partTitle, onClose, onReturn, onSave, onReuse }: PromptBlankDialogProps) {
  const [cfg, setCfg] = useState<BlankConfig>(() => newBlank());
  // One choice a line, as typed. Cleaned on Save, so a line can be half written.
  const [choices, setChoices] = useState('');
  const [tried, setTried] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const editing = target?.mode === 'edit' ? target.blank : null;
  // Which kind of window is closing, for where the focus goes after it.
  const wasNew = useRef(false);
  const openedFrom = useRef<Element | null>(null);

  useEffect(() => {
    if (!target) return;
    wasNew.current = target.mode === 'new';
    const next = target.mode === 'edit' ? target.cfg : newBlank(target.kind, target.title);
    setCfg(next);
    setChoices(next.choices.join('\n'));
    setTried(false);
  }, [target]);

  function set(patch: Partial<BlankConfig>) {
    setCfg((prev) => ({ ...prev, ...patch }));
  }

  const title = cleanBlankTitle(cfg.title);
  const others = useMemo(() => blanks.filter((b) => b.key !== editing?.key), [blanks, editing]);
  const taken = useMemo(() => new Set(others.map((b) => b.name)), [others]);
  const name = useMemo(() => {
    // Saving a blank under the words it already had keeps the name it has.
    if (editing?.name && title === editing.title) return editing.name;
    return blankNameFor(title, taken);
  }, [title, taken, editing]);
  const clash = title === '' ? undefined : others.find((b) => b.name === name);

  const cleanChoices = useMemo(
    () => [...new Set(choices.split('\n').map(cleanChoice).filter(Boolean))],
    [choices],
  );
  const choicesError =
    cfg.kind === 'choice' && cleanChoices.length < (cfg.other === null ? 2 : 1)
      ? cfg.other === null
        ? 'Write at least two choices, one on each line.'
        : 'Write at least one choice.'
      : '';
  const startError = cfg.kind === 'number' && !isValidNumberDefault(cfg.start) ? 'Write a number, like 150.' : '';

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // The panel's own form is this window's parent in React, not on the page.
    e.stopPropagation();
    setTried(true);
    if (title === '' || clash) {
      titleRef.current?.focus();
      return;
    }
    if (choicesError || startError) return;
    const token = buildBlank(
      { ...cfg, title, choices: cleanChoices, picked: cfg.picked.filter((p) => cleanChoices.includes(p)) },
      name,
    );
    onSave(token, name);
  }

  return (
    <Dialog open={target !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-[440px] gap-0 p-0"
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          openedFrom.current = document.activeElement;
          titleRef.current?.focus();
          titleRef.current?.select();
        }}
        // After an edit the focus goes back to its Edit button. After a new
        // blank it goes back to the text, past the blank.
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (wasNew.current) onReturn();
          else if (openedFrom.current instanceof HTMLElement) openedFrom.current.focus();
        }}
      >
        <form onSubmit={handleSubmit}>
          <DialogHeader className="px-6 pb-4 pt-6 pr-12">
            <DialogTitle>{editing ? 'Edit blank' : 'Add a blank'}</DialogTitle>
            <DialogDescription>
              {editing
                ? 'Save changes it everywhere it is in this prompt.'
                : `You fill it in each time you use the prompt. It goes into “${partTitle}”, where your cursor is.`}
            </DialogDescription>
          </DialogHeader>

          <div className="flex max-h-[60vh] flex-col gap-5 overflow-y-auto px-6 pb-5 pt-1">
            <div>
              <label htmlFor="prompt-blank-title" className={LABEL}>
                What should it ask for?
              </label>
              <Input
                id="prompt-blank-title"
                ref={titleRef}
                value={cfg.title}
                maxLength={BLANK_TITLE_MAX}
                onChange={(e) => set({ title: e.target.value })}
                placeholder={TITLE_EXAMPLE[cfg.kind]}
                autoComplete="off"
                aria-invalid={(tried && title === '') || !!clash}
                aria-describedby="prompt-blank-title-note"
                className={cn(((tried && title === '') || clash) && 'border-danger focus:border-danger focus:ring-danger/20')}
              />
              <div id="prompt-blank-title-note">
                {clash ? (
                  <p className={ERROR} role="alert">
                    This prompt already asks for<span translate="no"> “{clash.title}”</span>.{' '}
                    {editing ? (
                      'Use other words.'
                    ) : (
                      <button
                        type="button"
                        onClick={() => onReuse(clash)}
                        className="rounded-[4px] font-semibold text-primary underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
                      >
                        Use the same answer here too
                      </button>
                    )}
                  </p>
                ) : tried && title === '' ? (
                  <p className={ERROR} role="alert">
                    Write what to ask for, like {TITLE_EXAMPLE[cfg.kind]}.
                  </p>
                ) : (
                  <p className={HINT}>These words sit above the box.</p>
                )}
              </div>
            </div>

            <div>
              <span className={LABEL}>What goes in it?</span>
              <Segmented
                options={KIND_OPTIONS}
                value={cfg.kind}
                onChange={(kind) => set({ kind, start: '' })}
                ariaLabel="What goes in it"
                className="grid w-full grid-cols-4"
              />
              <p className={HINT}>{KIND_HINT[cfg.kind]}</p>
            </div>

            {cfg.kind === 'choice' && (
              <>
                <div>
                  <label htmlFor="prompt-blank-choices" className={LABEL}>
                    Choices
                  </label>
                  <AutoGrowTextarea
                    id="prompt-blank-choices"
                    value={choices}
                    onChange={setChoices}
                    placeholder={'Friendly\nFormal'}
                    aria-invalid={tried && choicesError !== ''}
                    aria-describedby="prompt-blank-choices-note"
                    className={cn(tried && choicesError && 'border-danger focus:border-danger focus:ring-danger/20')}
                  />
                  <p id="prompt-blank-choices-note" className={tried && choicesError ? ERROR : HINT}>
                    {tried && choicesError
                      ? choicesError
                      : cfg.multiple
                        ? 'One on each line.'
                        : 'One on each line. The first one is picked to start with.'}
                  </p>
                </div>
                <SwitchRow
                  id="prompt-blank-multiple"
                  label="Pick more than one"
                  checked={cfg.multiple}
                  onChange={(multiple) => set({ multiple, picked: multiple ? cfg.picked : cfg.picked.slice(0, 1) })}
                />
                <SwitchRow
                  id="prompt-blank-other"
                  label="Allow another answer"
                  hint="Adds “Other”, with a box to type in."
                  checked={cfg.other !== null}
                  onChange={(on) => set({ other: on ? MENU_OTHER_LABEL : null })}
                />
              </>
            )}

            {cfg.kind === 'number' && (
              <div className="flex flex-col gap-3">
                <Segmented
                  options={FORMAT_OPTIONS}
                  value={cfg.format}
                  onChange={(format) => set({ format })}
                  ariaLabel="How the number reads"
                  className="grid w-full grid-cols-3"
                />
                {cfg.format === 'currency' && (
                  <select
                    aria-label="Currency"
                    value={cfg.currency}
                    onChange={(e) => set({ currency: e.target.value as CurrencyCode })}
                    className={SELECT}
                  >
                    {CURRENCY_CODES.map((code) => (
                      <option key={code} value={code}>
                        {CURRENCIES[code].label} · {CURRENCIES[code].symbol}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            {cfg.kind === 'date' && (
              <div>
                <label htmlFor="prompt-blank-date" className={LABEL}>
                  How it reads
                </label>
                <select
                  id="prompt-blank-date"
                  value={cfg.dateFormat}
                  onChange={(e) => set({ dateFormat: e.target.value })}
                  className={SELECT}
                >
                  {cfg.dateFormat === '' && <option value="">2026-09-04</option>}
                  {DATE_FORMAT_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.sample} · {o.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {(cfg.kind === 'text' || cfg.kind === 'number') && (
              <div>
                <label htmlFor="prompt-blank-start" className={LABEL}>
                  Starts with <span className="font-normal text-ink-subtle">· optional</span>
                </label>
                <Input
                  id="prompt-blank-start"
                  value={cfg.start}
                  onChange={(e) => set({ start: e.target.value })}
                  inputMode={cfg.kind === 'number' ? 'decimal' : undefined}
                  autoComplete="off"
                  aria-invalid={startError !== ''}
                  aria-describedby="prompt-blank-start-note"
                  className={cn(startError && 'border-danger focus:border-danger focus:ring-danger/20')}
                />
                <p id="prompt-blank-start-note" className={startError ? ERROR : HINT}>
                  {startError || 'Already in the box when it opens. You can change it each time.'}
                </p>
              </div>
            )}

            {cfg.kind === 'text' && (
              <SwitchRow
                id="prompt-blank-long"
                label="Long text"
                hint="A taller box, for several lines."
                checked={cfg.long}
                onChange={(long) => set({ long })}
              />
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-line px-6 py-4">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              {editing ? 'Save' : 'Add blank'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface SwitchRowProps {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function SwitchRow({ id, label, hint, checked, onChange }: SwitchRowProps) {
  return (
    <div className="flex items-start gap-3">
      <div className="min-w-0 flex-1">
        <label htmlFor={id} className="block text-sm text-ink">
          {label}
        </label>
        {hint && (
          <p id={`${id}-hint`} className="text-xs leading-relaxed text-ink-muted">
            {hint}
          </p>
        )}
      </div>
      <Switch id={id} checked={checked} onChange={onChange} aria-describedby={hint ? `${id}-hint` : undefined} className="mt-0.5" />
    </div>
  );
}
