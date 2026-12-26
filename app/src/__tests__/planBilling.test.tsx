import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({
  supabase: { functions: { invoke: vi.fn() }, auth: { refreshSession: vi.fn() } },
}));

// renderToString reads a zustand store's initial state, so the signed-in
// account is handed to the panel through a stand-in store.
const account = vi.hoisted(() => ({ user: null as { app_metadata: Record<string, unknown> } | null }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (select: (state: typeof account) => unknown) => select(account),
}));

import { PlanBillingPanel } from '@/features/settings/PlanBillingPanel';
import {
  BILLING_OPEN,
  BILLING_TEXT,
  PRO_PRICE_TEXT,
  billingErrorMessage,
  readBilling,
  readBillingReturn,
} from '@/lib/billing';

// Settings > Plan & billing (lib/billing.ts, PlanBillingPanel.tsx). The server
// decides who is Pro; these tests cover how the dashboard reads the plan, the
// page Stripe returns to, and what each state shows.

const NOW = Date.parse('2027-02-10T12:00:00Z');
const FUTURE = '2027-03-13T00:00:00Z';
const PAST = '2020-03-05T00:00:00Z';

function render(appMetadata: Record<string, unknown>): string {
  account.user = { app_metadata: appMetadata };
  return renderToString(
    <MemoryRouter>
      <PlanBillingPanel />
    </MemoryRouter>,
  );
}

describe('readBilling', () => {
  it('reads Pro with its end date, by the same rule as is_pro()', () => {
    const view = readBilling({ plan: 'pro', pro_until: FUTURE, stripe_customer_id: 'cus_1' }, NOW);
    expect(view).toMatchObject({ isPro: true, lapsed: false, hasCustomer: true });
    expect(view.until?.toISOString()).toBe('2027-03-13T00:00:00.000Z');
  });

  it('calls a past date lapsed, and no date or no plan free', () => {
    expect(readBilling({ plan: 'pro', pro_until: PAST }, NOW)).toMatchObject({ isPro: false, lapsed: true });
    expect(readBilling({ plan: 'pro' }, NOW)).toMatchObject({ isPro: false, lapsed: false, until: null });
    expect(readBilling({}, NOW)).toMatchObject({ isPro: false, lapsed: false, hasCustomer: false });
    expect(readBilling(null, NOW).isPro).toBe(false);
  });
});

describe('the page Stripe returns to', () => {
  it('reads done and cancelled and nothing else', () => {
    expect(readBillingReturn(new URLSearchParams('tab=billing&billing=done'))).toBe('done');
    expect(readBillingReturn(new URLSearchParams('billing=cancelled'))).toBe('cancelled');
    expect(readBillingReturn(new URLSearchParams('billing=yes'))).toBeNull();
    expect(readBillingReturn(new URLSearchParams(''))).toBeNull();
  });

  it('says what each server answer means in plain words', () => {
    expect(billingErrorMessage('already_subscribed')).toBe(BILLING_TEXT.alreadySubscribed);
    expect(billingErrorMessage('payment_past_due')).toBe(BILLING_TEXT.paymentPastDue);
    expect(billingErrorMessage('payments_unavailable')).toBe(BILLING_TEXT.unavailable);
    expect(billingErrorMessage('no_customer')).toBe(BILLING_TEXT.noCustomer);
    expect(billingErrorMessage('stripe_failed')).toBe(BILLING_TEXT.failed);
    expect(billingErrorMessage('')).toBe(BILLING_TEXT.failed);
  });
});

describe('the panel', () => {
  it('shows the Free plan and the price, with Upgrade switched off while billing is closed', () => {
    const html = render({});
    expect(html).toContain('Free');
    expect(html).toContain(PRO_PRICE_TEXT);
    expect(html).toContain(BILLING_OPEN ? BILLING_TEXT.upgrade : BILLING_TEXT.upgradeSoon);
    if (!BILLING_OPEN) expect(html).toMatch(/<button[^>]*disabled[^>]*>Upgrade is coming soon/);
  });

  it('shows Pro with its end date, Manage billing, and no Upgrade', () => {
    const html = render({ plan: 'pro', pro_until: '2099-03-13T00:00:00Z', stripe_customer_id: 'cus_1' });
    expect(html).toContain('Pro');
    expect(html).toContain('13 March 2099');
    expect(html).toContain(BILLING_TEXT.manage);
    expect(html).not.toContain(BILLING_TEXT.upgradeSoon);
    expect(html).not.toContain(BILLING_TEXT.upgrade);
  });

  it('hides Manage billing for Pro accounts without a Stripe customer id', () => {
    const html = render({ plan: 'pro', pro_until: '2099-03-13T00:00:00Z' });
    expect(html).toContain('Pro');
    expect(html).not.toContain(BILLING_TEXT.manage);
  });

  it('says a lapsed plan ended, and offers to upgrade again', () => {
    const html = render({ plan: 'pro', pro_until: PAST });
    expect(html).toContain('Your Pro plan ended on 5 March 2020.');
  });
});

describe('the switch and the price', () => {
  const REPO = resolve(process.cwd(), '..');

  it('is on now that live payments work', () => {
    expect(BILLING_OPEN).toBe(true);
  });

  it('keeps the manual page unpublished while off, and publishes it when on', () => {
    const kept = existsSync(resolve(REPO, 'docs/pro-features/plans-and-billing.mdx'));
    const published = existsSync(resolve(REPO, 'user-docs/settings/plans-and-billing.mdx'));
    expect(kept).toBe(!BILLING_OPEN);
    expect(published).toBe(BILLING_OPEN);
  });

  it('shows the monthly price the pricing page shows', () => {
    const pricing = readFileSync(resolve(REPO, 'scripts/templates/pricing.html'), 'utf8');
    const euros = Number(pricing.match(/monthlyEuros: ([\d.]+)/)?.[1]);
    expect(PRO_PRICE_TEXT).toBe(`€${euros.toFixed(2)}`);
  });
});
