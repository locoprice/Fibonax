import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';

// The "Fibonax" wordmark the landing page shows (F of Fibonacci curves, spiral
// "o"). Drawn as a mask in the text colour, so it reads in light and dark.
const WORDMARK_MASK = 'url(/landing/fibonax-wordmark.png) center / contain no-repeat';
const MASK_STYLE: CSSProperties = { WebkitMask: WORDMARK_MASK, mask: WORDMARK_MASK, aspectRatio: '462 / 96' };

interface BrandWordmarkProps {
  /** Height, e.g. `h-7`; the width follows the picture. */
  className?: string;
}

export function BrandWordmark({ className }: BrandWordmarkProps): JSX.Element {
  return (
    <span
      role="img"
      aria-label="Fibonax"
      translate="no"
      style={MASK_STYLE}
      className={cn('block shrink-0 bg-current text-ink', className)}
    />
  );
}
