/**
 * Plan & billing: what a person sees about their plan, and the words around it.
 *
 * What is sold and who is Pro are decided on the server (docs/PAYMENTS.md,
 * services/supabase/functions/_shared/billing.ts, is_pro()). This file holds
 * the switch, the words, and how the dashboard reads the account's plan and
 * the page Stripe sends a person back to.
 *
 * SWITCHED ON since live payments work (December 2026, docs/PAYMENTS.md,
 * "Going live"). Turned off, Plan & billing shows the plan and says Upgrade is
 * coming, no request leaves the dashboard, and locked AI features say
 * "Available to Pro users soon".
 */

import { PRO_SOON_LABEL, isProPlan } from '@/lib/proFeatures';

// Typed `boolean`, not left to infer `false`, so every call site reads as a
// live condition instead of dead code.
export const BILLING_OPEN: boolean = true;

/** Pinned to PRICING (scripts/templates/pricing.html) by scripts/check-billing-config.js. */
export const PRO_PRICE_TEXT = '€9.90';

/**
 * What Free gives every day. The server counts it (fibotoken_status); this copy
 * only prints the comparison, and planBilling.test.tsx keeps it equal to PRICING.
 */
export const FREE_DAILY_USES = { snippets: 20, prompts: 15, brains: 10 } as const;

/** The AI tools Pro opens: the ones gated by isProFeatureAvailable (lib/proFeatures.ts). */
export const PRO_AI_TOOLS = [
  { name: 'FiboChat', help: 'Ask questions across your library' },
  { name: 'Draft with AI', help: 'Turn rough notes into snippets, prompts or Brain items' },
  { name: 'Translate', help: 'Put a snippet into other languages' },
  { name: 'Suggest labels', help: 'Organize snippets faster' },
  { name: 'Improve with AI', help: 'Make a snippet clearer and better' },
  { name: 'Read a picture', help: 'Turn screenshots and photos into Brain text on your phone' },
] as const;

export const BILLING_TEXT = {
  tab: 'Plan & billing',
  title: 'Your plan',
  lead: 'See your plan, upgrade to Pro, and manage your invoices and card.',
  freePlan: 'Free',
  proPlan: 'Pro',
  freeLine: 'Every day you get free uses of snippets, prompts and Brains.',
  perMonth: '/ month',
  priceNote: 'VAT included. Cancel any time.',
  founding: 'Founding Member',
  proHeadline: 'Use Fibonax without daily limits',
  proLead: 'Every snippet, prompt and Brain, as often as you need, plus all the AI tools.',
  trustLabel: 'What to expect when you upgrade',
  trust: {
    secure: 'Secure checkout by Stripe',
    instant: 'Pro switches on when you return',
    invoice: 'VAT invoice included automatically',
    cancel: 'Cancel any time and keep Pro until the end of the paid period',
  },
  unlimitedTitle: 'Unlimited daily use',
  unlimited: {
    uses: 'Unlimited snippet, prompt and Brain uses',
    places: 'In the Chrome extension, the web dashboard and on your phone',
    fiboTokens: 'Uses are never counted, and FiboTokens you own stay untouched',
  },
  aiTitle: 'All AI tools included',
  compareTitle: 'Free and Pro side by side',
  compareFeature: 'What you get',
  compare: [
    {
      label: 'Daily uses',
      free: `${FREE_DAILY_USES.snippets} snippets, ${FREE_DAILY_USES.prompts} prompts, ${FREE_DAILY_USES.brains} Brains / day`,
      pro: 'Unlimited',
    },
    { label: 'AI tools', help: PRO_AI_TOOLS.map((tool) => tool.name).join(', '), free: 'Locked', pro: 'All included' },
    { label: 'Chrome extension, web dashboard and phone', free: 'Included', pro: 'Included' },
    { label: 'Shared team folders', free: 'Included', pro: 'Included' },
    { label: 'Price', free: '€0', pro: `${PRO_PRICE_TEXT} / month (VAT included)` },
  ] as readonly { label: string; help?: string; free: string; pro: string }[],
  memberTitle: 'Fibonax Pro',
  activeTitle: 'Active on your plan',
  lapsedHelp: 'Everything you saved is still here. You can restart Pro whenever you like.',
  manageActive: ['See and download your VAT invoices', 'Change your payment method', 'Cancel your plan'],
  manageLapsed: ['See and download your past invoices', 'Change your payment method'],
  payAsYouGo: 'Pay as you go',
  upgrade: 'Upgrade to Pro',
  upgradeSoon: 'Upgrade is coming soon',
  manage: 'Manage billing',
  manageHelp: 'Opens a secure Stripe page, where you can:',
  opening: 'Opening…',
  lapsed: (date: string) => `Your Pro plan ended on ${date}.`,
  active: (date: string) => `Your Pro access runs until ${date}.`,
  activeHelp: 'It renews by itself. If you cancel, you keep Pro until this date.',
  cancelledReturn: 'No payment was taken. You can come back whenever you like.',
  waiting: 'Payment received. Switching on Pro…',
  proOn: 'You are on Pro. Thank you!',
  proLate:
    'Payment received. Pro can take a minute to show. Reload this page if it is not on yet.',
  alreadySubscribed: 'You already have Pro. Use Manage billing to change it.',
  paymentPastDue: 'Your last Pro payment did not go through. Use Manage billing to update your card.',
  unavailable: 'Payments are not available right now. Try again later.',
  failed: 'Could not open the payment page. Nothing was charged. Try again.',
  noCustomer: 'There is nothing to manage yet.',
  menuPro: 'Fibonax Pro',
  menuProUntil: (date: string) => `Until ${date}`,
} as const;

/** Where a locked Pro feature points once billing is open. */
export const PRO_UPGRADE_LABEL = 'Upgrade to Pro in Settings';

/**
 * What every locked Pro control says on hover and to screen readers: "Available
 * to Pro users soon" until payments are live, then where to upgrade. The phone
 * carries its own copy (proLockLabel in app/public/mobile/index.html).
 */
export function proLockLabel(): string {
  return BILLING_OPEN ? PRO_UPGRADE_LABEL : PRO_SOON_LABEL;
}

export interface BillingView {
  /** Pro right now. */
  isPro: boolean;
  /** The date Pro access ends, when the account has one. */
  until: Date | null;
  /** Was Pro once and the date has passed. */
  lapsed: boolean;
  /** Has paid through Stripe: the portal has something to show. */
  hasCustomer: boolean;
}

/** Reads the plan from the account's app_metadata, the same rule as is_pro(). */
export function readBilling(
  appMetadata: Record<string, unknown> | null | undefined,
  now: number = Date.now(),
): BillingView {
  const meta = appMetadata ?? {};
  const raw = typeof meta.pro_until === 'string' ? Date.parse(meta.pro_until) : NaN;
  const until = Number.isFinite(raw) ? new Date(raw) : null;
  const isPro = isProPlan(appMetadata, now);
  return {
    isPro,
    until,
    lapsed: !isPro && meta.plan === 'pro' && until !== null,
    hasCustomer: typeof meta.stripe_customer_id === 'string' && meta.stripe_customer_id.length > 0,
  };
}

export type BillingReturn = 'done' | 'cancelled';

/** What Stripe sent the person back with: `?billing=done` or `?billing=cancelled`. */
export function readBillingReturn(params: URLSearchParams): BillingReturn | null {
  const value = params.get('billing');
  return value === 'done' || value === 'cancelled' ? value : null;
}

/** The sentence for a Stripe error code from start-payment or billing-portal. */
export function billingErrorMessage(code: string): string {
  if (code === 'already_subscribed') return BILLING_TEXT.alreadySubscribed;
  if (code === 'payment_past_due') return BILLING_TEXT.paymentPastDue;
  if (code === 'payments_unavailable') return BILLING_TEXT.unavailable;
  if (code === 'no_customer') return BILLING_TEXT.noCustomer;
  return BILLING_TEXT.failed;
}
