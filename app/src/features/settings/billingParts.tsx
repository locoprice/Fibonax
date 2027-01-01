import { Fragment, type ReactNode } from 'react';
import { AlertCircle, Check, type LucideIcon } from 'lucide-react';
import { CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

// The parts the two Plan & billing panels share, so both read as one screen.

/**
 * Azure for text and icons drawn straight on a card. `primary` is fixed across
 * themes and too dark on the dark card; this token is `primary` on light and a
 * lighter azure on dark.
 */
export const ACCENT_TEXT = 'text-[color:var(--activity-4)]';

const NAMES = /(\s?\b(?:Fibonax|FiboTokens?|FiboChat|Stripe|Pro|Snippets|Prompts|Brains?)\b)/;

/** A sentence whose product names the page translator leaves alone. */
export function Named({ text }: { text: string }) {
  return text.split(NAMES).map((part, i) =>
    // split() with one capture group puts every name at an odd index.
    i % 2 === 1 ? (
      <span key={i} translate="no">
        {part}
      </span>
    ) : (
      <Fragment key={i}>{part}</Fragment>
    ),
  );
}

/** The heading both columns open with: a small label, the title, one sentence. */
export function BillingHeader({ label, title, lead }: { label?: string; title: string; lead?: string }) {
  return (
    <CardHeader>
      {label ? (
        <p className="mb-1 text-xs font-semibold uppercase tracking-[0.06em] text-ink-subtle">
          <Named text={label} />
        </p>
      ) : null}
      <CardTitle>
        <Named text={title} />
      </CardTitle>
      {lead ? (
        <CardDescription className="mt-1">
          <Named text={lead} />
        </CardDescription>
      ) : null}
    </CardHeader>
  );
}

/** One line of a list: a check, or the icon that says what the line is about. */
export function CheckItem({ icon: Icon = Check, children }: { icon?: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-sm text-ink">
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${ACCENT_TEXT}`} aria-hidden />
      <span className="min-w-0">{children}</span>
    </li>
  );
}

/** What went wrong, on the red tint so it reads on both themes. */
export function BillingError({ message }: { message: string }) {
  return (
    <p role="alert" className="flex items-start gap-2 rounded-[10px] bg-danger-bg px-4 py-3 text-sm text-danger">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span className="min-w-0">{message}</span>
    </p>
  );
}
