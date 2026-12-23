import { useRef, useId } from 'react';
import { Info } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { Tooltip } from '@/components/ui/tooltip';
import { USAGE_DESCRIPTION_MAX } from '@/lib/usageDescription';
import { cn } from '@/lib/utils';

/**
 * The "Usage description" setting in the snippet and the prompt editors: one
 * switch, off until a note exists, and one short box that appears when it is on.
 * It is one component for both editors (the same wording pattern, the same
 * behaviour), as the three sections ask. What the field is for lives behind an
 * info tooltip beside the label (matching the editor sidebar's section hints),
 * keeping the row compact while still describing the switch for screen readers.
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
  const hint = `A short note on when to use this ${noun}. It shows on the ${noun} for you and your team.`;

  function toggle(next: boolean) {
    onChange(next ? '' : null);
    // The box is mounted by the next render; the person turned the switch on to
    // write, so the cursor goes there.
    if (next) window.setTimeout(() => areaRef.current?.focus(), 0);
  }

  return (
    <div className={className}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <label htmlFor={switchId} className={cn(labelClassName, 'mb-0')}>
            Usage description <span className="font-normal text-ink-subtle">· optional</span>
          </label>
          <Tooltip
            label={hint}
            placement="top"
            className="inline-flex shrink-0 items-center"
          >
            <button
              type="button"
              aria-label="About usage description"
              className="inline-flex items-center rounded-full text-ink-subtle transition-colors hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
            >
              <Info className="h-3 w-3" aria-hidden />
            </button>
          </Tooltip>
          <span id={hintId} className="sr-only">
            {hint}
          </span>
        </div>
        <Switch
          id={switchId}
          checked={on}
          onChange={toggle}
          disabled={disabled}
          aria-describedby={hintId}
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
