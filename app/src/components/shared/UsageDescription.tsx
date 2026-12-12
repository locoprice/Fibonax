import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * A snippet's or prompt's usage description as it reads on a card, a row, a
 * preview or a detail window: one quiet line with an icon, never colour alone.
 * Draws nothing when the item has no note, so a caller needs no check.
 *
 * The text is what a person wrote, so it is never translated.
 */
export function UsageDescription({
  value,
  clamp = true,
  className,
}: {
  value: string | null | undefined;
  /** Two lines then an ellipsis (lists); false shows the whole note (previews). */
  clamp?: boolean;
  className?: string;
}) {
  if (!value) return null;
  return (
    <p className={cn('flex items-start gap-1.5 text-xs leading-5 text-ink-muted', className)}>
      <Info className="mt-[3px] h-3 w-3 shrink-0 text-ink-subtle" aria-hidden />
      <span className="sr-only">Usage description: </span>
      <span translate="no" className={cn('min-w-0 break-words', clamp && 'line-clamp-2')} title={clamp ? value : undefined}>
        {value}
      </span>
    </p>
  );
}
