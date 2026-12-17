import { Sparkles } from 'lucide-react';
import { useAuthStore } from '@/stores/authStore';
import { readBilling, type BillingView } from '@/lib/billing';
import { cn } from '@/lib/utils';

// How a Pro account is told apart, the way Google marks a Google One account:
// a ring around the person's picture and a small badge by their name. One
// component for every place it shows, so the mark always looks the same. Its
// values are registered in docs/DESIGN_SYSTEM.md (Pro badge). The phone draws
// the same two marks by hand (app/public/mobile/index.html, applyProMarks).

/** The plan of the person signed in, read from the session like is_pro(). */
export function useAccountPlan(): BillingView {
  const appMetadata = useAuthStore((s) => s.user?.app_metadata);
  return readBilling(appMetadata);
}

/**
 * The PRO badge: a small azure pill with the sparkle the Plan & billing card
 * uses for Pro. The word is a product name, so the page translator leaves it.
 */
export function ProBadge({ className }: { className?: string }) {
  return (
    <span
      translate="no"
      className={cn(
        'inline-flex h-[18px] shrink-0 items-center gap-1 rounded-full bg-gradient-to-b from-primary to-primary-dark px-1.5 text-[10px] font-semibold uppercase leading-none tracking-[0.06em] text-white shadow-pill',
        className,
      )}
    >
      <Sparkles className="h-2.5 w-2.5" aria-hidden />
      Pro
    </span>
  );
}

/**
 * Classes that draw the Pro ring around a round picture: a 2px `primary` ring
 * with a 2px gap in the colour behind it. A ring, not a border, so the picture
 * keeps its size and nothing around it moves.
 */
export const PRO_RING = 'ring-2 ring-primary ring-offset-2 ring-offset-bg-alt group-hover:ring-offset-card';
