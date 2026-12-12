import { useRef, useId } from 'react';
import { Switch } from '@/components/ui/switch';
import { USAGE_DESCRIPTION_MAX } from '@/lib/usageDescription';
import { cn } from '@/lib/utils';

/**
 * The "Usage description" setting in the snippet and the prompt editors: one
 * switch, off until a note exists, and one short box that appears when it is on.
 * It is one component for both editors (the same wording pattern, the same
 * behaviour), as the three sections ask. The field-instruction pattern is the
 * one WordPress Advanced Custom Fields uses: a label, one line that says what
 * the field is for, then the box.
 *
 * `value` null means "no note": the switch is off and nothing is saved.
 * Turning the switch on opens an empty box (''), and a note left empty is
 * saved as no note (lib/usageDescription.ts).
 */

export type UsageDescriptionNoun = 'snippet' | 'prompt';

const EXAMPLE: Record<UsageDescriptionNoun, string> = {
  snippet: 'Use as a first reply when a new lead arrives, to buy time.',
  prompt: 'Use when a customer is upset and the answer needs to stay calm and clear.',
};

/** From this many characters the counter turns amber. */
const NEAR_LIMIT = USAGE_DESCRIPTION_MAX - 20;

interface UsageDescriptionFieldProps {
  noun: UsageDescriptionNoun;
  value: string | null;
  onChange: (next: string | null) => void;
  disabled?: boolean;
  /** The editor's own label style, so the row sits with the fields around it. */
  labelClassName: string;
  className?: string;
}

export function UsageDescriptionField({
  noun,
  value,
  onChange,
  disabled = false,
  labelClassName,
  className,
}: UsageDescriptionFieldProps) {
  const uid = useId();
  const switchId = `${uid}-switch`;
  const hintId = `${uid}-hint`;
  const areaId = `${uid}-text`;
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const on = value !== null;

  function toggle(next: boolean) {
    onChange(next ? '' : null);
    // The box is mounted by the next render; the person turned the switch on to
    // write, so the cursor goes there.
    if (next) window.setTimeout(() => areaRef.current?.focus(), 0);
  }

  return (
    <div className={className}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <label htmlFor={switchId} className={cn(labelClassName, 'mb-0')}>
            Usage description <span className="font-normal text-ink-subtle">· optional</span>
          </label>
          <p id={hintId} className="mt-0.5 text-xs leading-relaxed text-ink-muted">
            A short note on when to use this {noun}. It shows on the {noun} for you and your team.
          </p>
        </div>
        <Switch
          id={switchId}
          checked={on}
          onChange={toggle}
          disabled={disabled}
          aria-describedby={hintId}
          className="mt-0.5"
        />
      </div>

      {on && (
        <div className="mt-2">
          <textarea
            id={areaId}
            ref={areaRef}
            // What a person wrote is never translated (the dashboard's page translator).
            translate="no"
            rows={2}
            maxLength={USAGE_DESCRIPTION_MAX}
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value.replace(/\s*[\r\n]+\s*/g, ' '))}
            placeholder={EXAMPLE[noun]}
            aria-label={`Usage description for this ${noun}`}
            className={cn(
              'block w-full resize-none rounded-[12px] border border-line bg-card px-3 py-2 text-sm leading-5 text-ink',
              'placeholder:text-ink-subtle',
              'focus:outline-none focus:border-primary focus:ring-2 focus:ring-primary/20',
              'disabled:cursor-not-allowed disabled:opacity-50',
            )}
          />
          <p
            className={cn(
              'mt-1 text-right text-[11px] tabular-nums',
              value.length >= NEAR_LIMIT ? 'text-warning' : 'text-ink-subtle',
            )}
            aria-live="polite"
          >
            {value.length} / {USAGE_DESCRIPTION_MAX}
          </p>
        </div>
      )}
    </div>
  );
}
