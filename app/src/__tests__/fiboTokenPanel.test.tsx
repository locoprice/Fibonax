import { renderToString } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabase', () => ({
  supabase: { functions: { invoke: vi.fn() }, rpc: vi.fn(), auth: { refreshSession: vi.fn() } },
}));

const account = vi.hoisted(() => ({
  user: null as { created_at: string; app_metadata?: Record<string, unknown> } | null,
}));
vi.mock('@/stores/authStore', () => ({
  useAuthStore: (select: (state: typeof account) => unknown) => select(account),
}));

import { FiboTokenPanel } from '@/features/settings/FiboTokenPanel';
import { FIBOTOKEN_TEXT } from '@/lib/fiboTokenPacks';

// Settings > Plan & billing > Your FiboTokens (FiboTokenPanel.tsx).

function render(createdAt: string, appMetadata: Record<string, unknown> = {}): string {
  account.user = { created_at: createdAt, app_metadata: appMetadata };
  return renderToString(
    <MemoryRouter>
      <FiboTokenPanel />
    </MemoryRouter>,
  );
}

describe('FiboTokenPanel', () => {
  it('shows the three packs with their FiboTokens', () => {
    const html = render('2027-06-01T00:00:00Z');
    expect(html.replace(/<[^>]*>/g, '')).toContain(FIBOTOKEN_TEXT.title);
    expect(html).toContain('€25');
    expect(html).toContain('€50');
    expect(html).toContain('€100');
    expect(html).toContain('2,500');
    expect(html).toContain('5,250');
    expect(html).toContain('11,000');
    expect(html).toContain('+5%');
    expect(html).toContain('+10%');
    expect(html).not.toContain(FIBOTOKEN_TEXT.founding);
  });

  it('gives a Founding Member the founding price, with the full one struck through', () => {
    const html = render('2026-12-01T00:00:00Z');
    expect(html).toContain('€20');
    expect(html).toContain('€40');
    expect(html).toContain('€80');
    expect(html).toContain('line-through');
    expect(html).toContain(FIBOTOKEN_TEXT.founding);
  });

  it('is the choice without a subscription on Free, and says FiboTokens stay saved on Pro', () => {
    const free = render('2027-06-01T00:00:00Z').replace(/<[^>]*>/g, '');
    const pro = render('2027-06-01T00:00:00Z', { plan: 'pro', pro_until: '2099-03-13T00:00:00Z' }).replace(/<[^>]*>/g, '');
    expect(free).toContain(FIBOTOKEN_TEXT.lead);
    expect(pro).toContain(FIBOTOKEN_TEXT.proNote);
    expect(pro).not.toContain(FIBOTOKEN_TEXT.lead);
  });

  it('keeps FiboTokens untranslated', () => {
    expect(render('2027-06-01T00:00:00Z')).toContain('translate="no"');
  });
});
