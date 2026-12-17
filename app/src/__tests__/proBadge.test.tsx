import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToString } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// renderToString reads a zustand store's initial state, so the signed-in
// account is handed to the hook through a stand-in store.
const account = vi.hoisted(() => ({ user: null as { app_metadata: Record<string, unknown> } | null }));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (select: (state: typeof account) => unknown) => select(account),
}));

import { ProBadge, PRO_RING, useAccountPlan } from '@/components/shared/ProBadge';
import { BILLING_TEXT } from '@/lib/billing';

// The Pro mark (components/shared/ProBadge.tsx): a ring around the avatar and a
// PRO pill beside the name, after Google One. It shows only while the server
// says the account is Pro, and the phone draws the same mark (applyProMarks).

const FUTURE = '2099-03-13T00:00:00Z';
const PAST = '2020-03-05T00:00:00Z';

function PlanProbe(): JSX.Element {
  const plan = useAccountPlan();
  return <span>{plan.isPro ? <ProBadge /> : 'free'}</span>;
}

function renderFor(appMetadata: Record<string, unknown> | null): string {
  account.user = appMetadata ? { app_metadata: appMetadata } : null;
  return renderToString(<PlanProbe />);
}

describe('ProBadge', () => {
  it('says Pro and is never translated', () => {
    const html = renderToString(<ProBadge />);
    expect(html).toContain('translate="no"');
    expect(html).toContain('Pro');
    expect(html).toContain('from-primary');
  });

  it('rings the avatar in the brand colour', () => {
    expect(PRO_RING).toContain('ring-primary');
    expect(PRO_RING).toContain('ring-offset-2');
  });
});

describe('useAccountPlan', () => {
  it('shows the badge to a Pro account with a future end date', () => {
    expect(renderFor({ plan: 'pro', pro_until: FUTURE })).toContain('Pro</span>');
  });

  it('shows nothing to a free, lapsed or signed-out account', () => {
    expect(renderFor({})).toContain('free');
    expect(renderFor({ plan: 'pro', pro_until: PAST })).toContain('free');
    expect(renderFor(null)).toContain('free');
  });
});

describe('the account menu wording', () => {
  it('names the plan and its end date', () => {
    expect(BILLING_TEXT.menuPro).toBe('Fibonax Pro');
    expect(BILLING_TEXT.menuProUntil('20 January 2027')).toBe('Until 20 January 2027');
  });
});

describe('every surface that shows the account carries the mark', () => {
  it('the sidebar rings the avatar and badges the name', () => {
    const sidebar = readFileSync(resolve(__dirname, '../components/layout/Sidebar.tsx'), 'utf8');
    expect(sidebar).toContain('PRO_RING');
    expect(sidebar).toContain('<ProBadge');
    expect(sidebar).toContain('useAccountPlan()');
  });

  it('the phone rings the account buttons and badges the profile', () => {
    const phone = readFileSync(resolve(__dirname, '../../public/mobile/index.html'), 'utf8');
    expect(phone).toContain('function applyProMarks()');
    expect(phone).toContain('.home-account.is-pro');
    expect(phone).toContain('.sb-profile-avatar.is-pro');
    expect(phone).toContain('id="sb-profile-plan"');
    expect(phone.match(/applyProMarks\(\);/g)?.length).toBeGreaterThanOrEqual(2);
  });
});
