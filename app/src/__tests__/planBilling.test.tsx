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
const account = vi.hoisted(() => ({
  user: null as { app_metadata: Record<string, unknown>; created_at?: string } | null,
}));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (select: (state: typeof account) => unknown) => select(account),
}));

import { BillingError, Named } from '@/features/settings/billingParts';
import { PlanBillingPanel } from '@/features/settings/PlanBillingPanel';
import { ProUpgradeCard } from '@/features/settings/ProUpgradeCard';
import {
  BILLING_OPEN,
  BILLING_TEXT,
  FREE_DAILY_USES,
  PRO_AI_TOOLS,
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

/** What a person reads: the tags gone, and the marks React puts between pieces of text. */
function words(html: string): string {
  return html.replace(/<[^>]*>/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
}

function render(appMetadata: Record<string, unknown>, createdAt = '2027-06-01T00:00:00Z', leftToday = ''): string {
  account.user = { app_metadata: appMetadata, created_at: createdAt };
  return renderToString(
    <MemoryRouter>
      <PlanBillingPanel leftToday={leftToday} />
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

const PRO_ON = { plan: 'pro', pro_until: '2099-03-13T00:00:00Z' };

describe('the panel on Free', () => {
  it('shows the plan, the price, the button, what to expect and every AI tool', () => {
    const text = words(render({}));
    expect(text).toContain(BILLING_TEXT.freeLine);
    expect(text).toContain(PRO_PRICE_TEXT);
    expect(text).toContain(BILLING_TEXT.priceNote);
    expect(text).toContain(BILLING_OPEN ? BILLING_TEXT.upgrade : BILLING_TEXT.upgradeSoon);
    for (const line of Object.values(BILLING_TEXT.trust)) expect(text).toContain(line);
    for (const tool of PRO_AI_TOOLS) expect(text).toContain(`${tool.name}${tool.help}`);
    expect(text).not.toContain(BILLING_TEXT.manage);
    expect(text).not.toContain(BILLING_TEXT.activeHelp);
  });

  it('compares Free and Pro', () => {
    const html = render({});
    expect(html).toContain('<table');
    const text = words(html);
    for (const row of BILLING_TEXT.compare) {
      expect(text).toContain(row.label);
      expect(text).toContain(row.free);
      expect(text).toContain(row.pro);
    }
  });

  it("shows today's free uses once they are known", () => {
    const line = 'Free uses left today: 12 snippets, 10 prompts, 5 Brains.';
    const text = words(render({}, undefined, line));
    expect(text).toContain(line);
    expect(text).not.toContain(BILLING_TEXT.freeLine);
  });

  it('marks a Founding Member, and nobody else', () => {
    expect(render({}, '2026-12-01T00:00:00Z')).toContain(BILLING_TEXT.founding);
    expect(render({}, '2027-06-01T00:00:00Z')).not.toContain(BILLING_TEXT.founding);
  });
});

describe('the panel on Pro', () => {
  it('shows the end date, what is active and Manage billing, with no offer', () => {
    const text = words(render({ ...PRO_ON, stripe_customer_id: 'cus_1' }));
    expect(text).toContain('Your Pro access runs until 13 March 2099.');
    expect(text).toContain(BILLING_TEXT.activeHelp);
    expect(text).toContain(BILLING_TEXT.unlimitedTitle);
    expect(text).toContain(BILLING_TEXT.aiTitle);
    expect(text).toContain(BILLING_TEXT.manage);
    for (const line of BILLING_TEXT.manageActive) expect(text).toContain(line);
    expect(text).not.toContain(BILLING_TEXT.upgrade);
    expect(text).not.toContain(BILLING_TEXT.compareTitle);
    expect(text).not.toContain(PRO_PRICE_TEXT);
  });

  it('without a Stripe customer, hides Manage billing and does not promise a renewal', () => {
    const text = words(render(PRO_ON));
    expect(text).toContain('Your Pro access runs until 13 March 2099.');
    expect(text).not.toContain(BILLING_TEXT.manage);
    expect(text).not.toContain(BILLING_TEXT.activeHelp);
  });
});

describe('the panel after Pro ended', () => {
  it('says when it ended, offers Pro again and keeps past invoices in reach', () => {
    const text = words(render({ plan: 'pro', pro_until: PAST, stripe_customer_id: 'cus_1' }));
    expect(text).toContain('Your Pro plan ended on 5 March 2020.');
    expect(text).toContain(BILLING_TEXT.upgrade);
    for (const line of BILLING_TEXT.manageLapsed) expect(text).toContain(line);
    expect(text).not.toContain('Cancel your plan');
  });

  it('has nothing to manage without a Stripe customer', () => {
    const text = words(render({ plan: 'pro', pro_until: PAST }));
    expect(text).toContain(BILLING_TEXT.upgrade);
    expect(text).not.toContain(BILLING_TEXT.manage);
  });
});

describe('waiting and errors', () => {
  it('says the payment page is opening and takes no second click', () => {
    const html = renderToString(<ProUpgradeCard opening disabled onUpgrade={vi.fn()} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Opening/);
  });

  it('announces an error', () => {
    const html = renderToString(<BillingError message={BILLING_TEXT.failed} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain(BILLING_TEXT.failed);
  });
});

describe('product names', () => {
  it('are kept from the page translator, with the space before them inside', () => {
    expect(renderToString(<Named text="Secure checkout by Stripe" />)).toBe(
      'Secure checkout by<span translate="no"> Stripe</span>',
    );
  });

  it('leaves everyday words alone', () => {
    expect(renderToString(<Named text="Unlimited snippets and prompts" />)).toBe('Unlimited snippets and prompts');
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

  it('shows the free daily uses the pricing page shows', () => {
    const pricing = readFileSync(resolve(REPO, 'scripts/templates/pricing.html'), 'utf8');
    const perDay = (key: string): number => Number(pricing.match(new RegExp(`${key}: (\\d+)`))?.[1]);
    expect(FREE_DAILY_USES).toEqual({
      snippets: perDay('freeSnippetsPerDay'),
      prompts: perDay('freePromptsPerDay'),
      brains: perDay('freeBrainsPerDay'),
    });
  });
});
