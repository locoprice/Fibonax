import { useState, type ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  clockValue,
  dayValue,
  linkText,
  otherPlaceholder,
  unfinishedShown,
  unfinishedWords,
  type SbDayMode,
  type SbFillField,
  type SbUnfinishedItem,
} from '@/lib/fillFormEngine';

/**
 * The rows of a fill form and the list of what looks unfinished, as the
 * dashboard draws them: the snippet editor's preview (`SnippetPreview`) and a
 * prompt's Use window (`PromptPreviewModal`). What a field is, and what each
 * control means, is decided in `extension/shared/fill-form.js`; this only draws
 * the view model it returns.
 */

/** How the choices of a `{formmenu:}` are shown, by whether it takes several. */
function optionInputType(field: SbFillField): 'checkbox' | 'radio' {
  return field.multiple ? 'checkbox' : 'radio';
}

/**
 * The HTML input type for a non-menu field. A number is a text box with the
 * number keypad: type="number" lets the browser drop a comma or a second dot
 * as it is typed ("1,5" became 15), so the engine never saw what was written.
 */
function inputType(field: SbFillField): string {
  switch (field.type) {
    case 'date':
      return 'date';
    case 'time':
      return 'time';
    case 'datetime':
      return 'datetime-local';
    default:
      return 'text';
  }
}

/** `PRICE_PER_UNIT` reads as a label, not as a variable name. */
function fieldLabel(key: string): string {
  return key.replace(/_/g, ' ');
}

/** The title a row shows: a stored display name, the prose before it, else the key. */
export function rowTitle(field: SbFillField): string {
  return field.label || field.before.replace(/^[\s>→\-·]+/, '').replace(/[\s:：-]+$/, '') || fieldLabel(field.key);
}

/** The note under a field after a read, and whether it asks the operator to act. */
export interface FieldNote {
  text: string;
  warn: boolean;
}

/** "Looks like a placeholder" → "looks like a placeholder", after a quote. */
function lowerFirst(text: string): string {
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : text;
}

/** The note Fix it puts under a box: what was wrong in it. */
export function flagText(items: readonly SbUnfinishedItem[]): string {
  return items
    .map((item) => (item.kind === 'empty' ? item.reason : `“${item.text}”: ${lowerFirst(item.reason)}`))
    .join(' · ');
}

/** The count pill beside Values, and the "From link" badge: one look for both. */
export const PILL =
  'rounded-full border border-primary/25 bg-primary-light px-2 py-px text-[10px] font-semibold text-primary';

interface PreviewFieldProps {
  field: SbFillField;
  /** What the last page read said about this field, or null. */
  note: FieldNote | null;
  onChange: (value: string) => void;
  onFormat: (format: string) => void;
  onToggleOption: (option: string, checked: boolean) => void;
  onToggleOther: (checked: boolean) => void;
  onOtherText: (text: string) => void;
}

/** A field's title, with "From link" beside it while it holds the page's answer. */
function FieldTitle({ label, fromLink }: { label: string; fromLink: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-[10px] font-medium uppercase tracking-wide text-ink-subtle">
        {label}
      </span>
      {fromLink && <span className={PILL}>{linkText('from-link')}</span>}
    </div>
  );
}

function FieldNoteLine({ note }: { note: FieldNote | null }) {
  if (!note) return null;
  return (
    <p
      className={cn(
        'text-[11px] leading-snug',
        note.warn ? 'font-semibold text-warning-deep' : 'text-ink-subtle',
      )}
    >
      {note.text}
    </p>
  );
}

/**
 * One row of the fill form. The prose either side of the token comes with the
 * field, so a row reads the way the body does; a choice list is block level and
 * takes its context above and below instead of beside it.
 */
export function PreviewField({
  field,
  note,
  onChange,
  onFormat,
  onToggleOption,
  onToggleOther,
  onOtherText,
}: PreviewFieldProps) {
  // A stored display name wins; otherwise the key, humanised.
  const label = rowTitle(field);

  if (field.type === 'dd') {
    const type = optionInputType(field);
    return (
      <div className="flex flex-col gap-1">
        <FieldTitle label={label + (field.required ? ' *' : '')} fromLink={field.fromLink} />
        {/* Keep multiple-choice and Other controls inside a compact menu. */}
        <details className="rounded-lg border border-line bg-card" onKeyDown={(e) => {
          if (e.key === 'Escape' && e.currentTarget.open) {
            e.stopPropagation(); e.currentTarget.open = false;
            e.currentTarget.querySelector('summary')?.focus();
          }
        }}>
          <summary aria-label={`${label} — choices`} className="min-h-11 cursor-pointer px-3 py-2 text-xs text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">{field.value || (field.otherOn ? field.other : 'Choose an option')}</summary>
          <div className="flex flex-col gap-0.5 p-2">
          {field.options.map((option) => {
            const checked = field.picks.includes(option);
            return (
              <label
                key={option}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs transition-colors hover:bg-bg-alt',
                  checked ? 'font-semibold text-primary' : 'text-ink',
                )}
              >
                <input
                  type={type}
                  // Radios need a group name or two menus share a group.
                  name={type === 'radio' ? `sb-preview-${field.key}` : undefined}
                  checked={checked}
                  onChange={(e) => { onToggleOption(option, e.target.checked); if (!field.multiple) { const menu = e.currentTarget.closest('details'); if (menu) { menu.open = false; menu.querySelector('summary')?.focus(); } } }}
                  className="h-3.5 w-3.5 shrink-0 accent-primary"
                />
                <span className="min-w-0 break-words">{option}</span>
              </label>
            );
          })}
          {/* The Other choice: last, like the overlay, the popup and the
              phone. Ticked, it opens a box whose text is the answer. */}
          {field.other && (
            <label
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-lg px-1.5 py-1 text-xs transition-colors hover:bg-bg-alt',
                field.otherOn ? 'font-semibold text-primary' : 'text-ink',
              )}
            >
              <input
                type={type}
                name={type === 'radio' ? `sb-preview-${field.key}` : undefined}
                checked={field.otherOn}
                onChange={(e) => onToggleOther(e.target.checked)}
                className="h-3.5 w-3.5 shrink-0 accent-primary"
              />
              <span className="min-w-0 break-words">{field.other}</span>
            </label>
          )}
          {field.other && field.otherOn && (
            <input
              type="text"
              // Opened by ticking Other, so the caret goes straight in.
              autoFocus
              aria-label={field.other}
              value={field.otherText}
              placeholder={otherPlaceholder()}
              onChange={(e) => onOtherText(e.target.value)}
              className={cn(
                'ml-6 min-w-0 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-bold text-ink transition-colors',
                'placeholder:font-normal placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
              )}
            />
          )}
          </div>
        </details>
        <FieldNoteLine note={note} />
      </div>
    );
  }

  // A long text: several lines, the row's whole width. Enter starts a new line.
  if (field.long) {
    return (
      <div className="flex flex-col gap-1">
        <FieldTitle label={label + (field.required ? ' *' : '')} fromLink={field.fromLink} />
        <textarea
          rows={3}
          aria-label={label}
          value={field.value}
          placeholder={label}
          onChange={(e) => onChange(e.target.value)}
          translate="no"
          className={cn(
            'min-h-16 w-full min-w-0 resize-y rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs font-bold text-ink transition-colors',
            'placeholder:font-normal placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
          )}
        />
        <FieldNoteLine note={note} />
      </div>
    );
  }

  const type = inputType(field);
  return (
    <div className="flex flex-col gap-1">
      <FieldTitle label={label + (field.required ? ' *' : '')} fromLink={field.fromLink} />
      <div className="flex flex-wrap items-center gap-1.5">
        <input
          type={type}
          aria-label={label}
          aria-invalid={!!(note?.warn && field.error)}
          {...(field.type === 'number' ? { inputMode: 'decimal' as const } : {})}
          {...(field.min ? { min: field.min } : {})}
          value={field.value}
          placeholder={label}
          onChange={(e) => onChange(e.target.value)}
          style={field.cols ? { width: `${field.cols}ch`, maxWidth: '100%' } : undefined}
          className={cn(
            'min-w-0 rounded-lg border border-line bg-card px-2.5 py-1.5 text-xs text-ink transition-colors',
            'placeholder:text-ink-subtle focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20',
            // What the person types is bold and in full ink, so it stands apart
            // from the snippet's own words around it, which stay muted and
            // regular. The hint stays regular, so an empty box never looks
            // filled. Same on all four fill surfaces; picked values (dates)
            // keep their own look.
            type === 'text' ? 'font-bold placeholder:font-normal' : '',
            // A floor, not a width: long surrounding prose would otherwise
            // squeeze a flex-1 input down to a few characters. The row wraps,
            // so the prose gives way and takes the line above instead.
            field.cols ? '' : 'flex-1 min-w-[7rem]',
          )}
        />
      </div>
      <FieldNoteLine note={note} />
      <PreviewAdjust field={field} onValue={onChange} onFormat={onFormat} />
    </div>
  );
}

const ADJ_CONTROL =
  'h-7 min-w-0 flex-1 rounded-lg border border-line bg-card px-2 text-[11px] text-ink ' +
  'focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20';
const ADJ_LABEL =
  'w-11 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-ink-subtle';

interface PreviewAdjustProps {
  field: SbFillField;
  onValue: (value: string) => void;
  onFormat: (format: string) => void;
}

/**
 * The Date/Time builder's three decisions — which format, which day, what time
 * on it — offered again while the form is open, so a date that is nearly right
 * does not have to be typed out by hand.
 *
 * What each control MEANS is decided in `extension/shared/fill-form.js`; this
 * only draws it, in the same words and the same order as the builder in the
 * rail. Day and Clock write a value the operator could have picked by hand, so
 * they go through `onValue` and everything downstream reads them as ordinary
 * answers. Only Format is held apart: it changes how the value prints, not what
 * the value is.
 *
 * Collapsed behind one link. Nearly every fill wants the day the field already
 * opens on, and three rows under every date would push a short form off screen
 * for a choice most people never make.
 */
function PreviewAdjust({ field, onValue, onFormat }: PreviewAdjustProps) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<SbDayMode>('none');
  const [amount, setAmount] = useState('1');
  const [unit, setUnit] = useState('D');
  const [back, setBack] = useState(false);
  const [named, setNamed] = useState('');

  const adjust = field.adjust;
  if (!adjust) return null;

  const namedValue = named || adjust.days[0]?.value || '';

  // Every control recomputes the whole choice, because the answer is the four
  // of them together: changing the unit with an amount already typed must move
  // the date, not wait for the amount to be retyped.
  function applyDay(next: {
    mode?: SbDayMode;
    amount?: string;
    unit?: string;
    back?: boolean;
    named?: string;
  }) {
    const value = dayValue(
      field.type,
      {
        mode: next.mode ?? mode,
        amount: next.amount ?? amount,
        unit: next.unit ?? unit,
        back: next.back ?? back,
        named: next.named ?? namedValue,
      },
      field.value,
    );
    // '' means the engine has not loaded. Writing it would clear a date the
    // operator already set, which is worse than the control doing nothing.
    if (value) onValue(value);
  }

  function applyClock(hour: string, minute: string) {
    const value = clockValue(field.type, hour, minute, field.value);
    if (value) onValue(value);
  }

  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          'self-start px-1 py-0.5 text-[10px] font-semibold transition-colors',
          open ? 'text-primary' : 'text-ink-subtle hover:text-primary',
        )}
      >
        Options {open ? '▴' : '▾'}
      </button>

      {open && (
        <div className="mt-1 flex flex-col gap-1.5 rounded-lg border border-line bg-bg-alt px-2 py-2">
          {adjust.formats.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={ADJ_LABEL}>Format</span>
              <select
                value={field.format}
                onChange={(e) => onFormat(e.target.value)}
                className={ADJ_CONTROL}
              >
                {adjust.formats.map((f) => (
                  <option key={f.value || 'raw'} value={f.value}>
                    {f.label} · {f.sample}
                  </option>
                ))}
              </select>
            </div>
          )}

          {adjust.modes.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={ADJ_LABEL}>Day</span>
              <select
                value={mode}
                onChange={(e) => {
                  const next = e.target.value as SbDayMode;
                  setMode(next);
                  applyDay({ mode: next });
                }}
                className={ADJ_CONTROL}
              >
                {adjust.modes.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>

              {/* Only one of the two shapes is ever an answer, so the other is
                  not on screen at all rather than sitting there disabled. */}
              {mode === 'fixed' && (
                <div className="flex w-full items-center gap-1.5">
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      applyDay({ amount: e.target.value });
                    }}
                    className={cn(ADJ_CONTROL, 'w-14 flex-none')}
                  />
                  <select
                    value={unit}
                    onChange={(e) => {
                      setUnit(e.target.value);
                      applyDay({ unit: e.target.value });
                    }}
                    className={ADJ_CONTROL}
                  >
                    {adjust.units.map((u) => (
                      <option key={u.value} value={u.value}>
                        {u.label}
                      </option>
                    ))}
                  </select>
                  <label className="flex shrink-0 cursor-pointer items-center gap-1 text-[11px] text-ink-muted">
                    <input
                      type="checkbox"
                      checked={back}
                      onChange={(e) => {
                        setBack(e.target.checked);
                        applyDay({ back: e.target.checked });
                      }}
                      className="h-3 w-3 accent-primary"
                    />
                    backwards
                  </label>
                </div>
              )}

              {mode === 'named' && (
                <select
                  value={namedValue}
                  onChange={(e) => {
                    setNamed(e.target.value);
                    applyDay({ named: e.target.value });
                  }}
                  className={cn(ADJ_CONTROL, 'w-full flex-none')}
                >
                  {adjust.days.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {adjust.hours.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={ADJ_LABEL}>Clock</span>
              <select
                value={adjust.hour}
                onChange={(e) => applyClock(e.target.value, adjust.minute)}
                className={ADJ_CONTROL}
              >
                {adjust.hours.map((h) => (
                  <option key={h} value={h}>
                    {h}
                  </option>
                ))}
              </select>
              <span className="shrink-0 text-[11px] text-ink-subtle">:</span>
              <select
                value={adjust.minute}
                onChange={(e) => applyClock(adjust.hour, e.target.value)}
                className={ADJ_CONTROL}
              >
                {adjust.minutes.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface UnfinishedListProps {
  title: string;
  items: readonly SbUnfinishedItem[];
  fields: readonly SbFillField[];
  actions?: ReactNode;
}

/**
 * What looks unfinished, in the words and order every surface uses: the piece,
 * then why, then which box it is in when it sits in one.
 */
export function UnfinishedList({ title, items, fields, actions }: UnfinishedListProps) {
  const limit = unfinishedShown();
  const shown = items.slice(0, limit);
  return (
    <div role="status" className="rounded-[10px] border border-warning-deep/30 bg-warning-deep/10 px-3 py-2.5">
      <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink">
        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning-deep" aria-hidden />
        {title}
      </p>
      <ul className="mt-1.5 flex max-h-40 flex-col gap-1.5 overflow-y-auto">
        {shown.map((item) => {
          const field = item.key ? fields.find((f) => f.key === item.key) : undefined;
          const where =
            field && item.kind !== 'empty'
              ? ` · ${unfinishedWords('in-field', { title: rowTitle(field) })}`
              : '';
          return (
            <li key={`${item.kind}:${item.key}:${item.start}:${item.text}`} className="min-w-0">
              <span
                className={cn(
                  'block break-words text-[11px] font-semibold text-ink',
                  item.kind !== 'empty' && 'font-mono',
                )}
              >
                {item.text}
              </span>
              <span className="block text-[10px] text-ink-muted">
                {item.reason}
                {where}
              </span>
            </li>
          );
        })}
      </ul>
      {items.length > shown.length && (
        <p className="mt-1.5 text-[10px] text-ink-muted">
          {unfinishedWords('more', { n: items.length - shown.length })}
        </p>
      )}
      {actions}
    </div>
  );
}
