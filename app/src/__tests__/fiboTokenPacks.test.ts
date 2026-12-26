import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  FOUNDING_DEADLINE as SERVER_DEADLINE,
  PLANS,
} from '../../../services/supabase/functions/_shared/billing';
import {
  FIBOTOKEN_PACKS,
  FOUNDING_DEADLINE,
  isFoundingMember,
  isPackId,
  packBonusPercent,
  packsOpen,
  readFiboTokenStatus,
} from '@/lib/fiboTokenPacks';

// The Buy window draws packs the server sells. These tests keep the dashboard's
// copy and the phone's copy equal to PLANS (which check-billing-config pins to
// the pricing page), so a button never shows a price Stripe will not charge.

const phone = readFileSync(resolve(__dirname, '../../public/mobile/index.html'), 'utf8');

describe('the packs match the server', () => {
  it('dashboard copy equals PLANS', () => {
    for (const pack of FIBOTOKEN_PACKS) {
      const plan = PLANS[pack.id];
      expect(plan.kind).toBe('pack');
      expect({ euros: pack.euros, foundingEuros: pack.foundingEuros, tokens: pack.tokens }).toEqual({
        euros: plan.euros,
        foundingEuros: 'foundingEuros' in plan ? plan.foundingEuros : null,
        tokens: 'tokens' in plan ? plan.tokens : null,
      });
    }
    expect(FIBOTOKEN_PACKS.map((p) => p.id)).toEqual(['pack25', 'pack50', 'pack100']);
    expect(FOUNDING_DEADLINE).toBe(SERVER_DEADLINE);
  });

  it('phone copy equals the dashboard copy', () => {
    const block = phone.match(/var FIBOTOKEN_PACKS=(\[[\s\S]*?\]);/);
    expect(block).not.toBeNull();
    const phonePacks = new Function(`return ${block?.[1]}`)() as unknown;
    expect(phonePacks).toEqual(FIBOTOKEN_PACKS);
    expect(phone).toContain(`var FOUNDING_DEADLINE='${FOUNDING_DEADLINE}';`);
  });

  it('the phone buys through start-payment, opens billing-portal, and comes back to its own page', () => {
    expect(phone).toContain('/functions/v1/start-payment');
    expect(phone).toContain('/functions/v1/billing-portal');
    expect(phone).toContain('sb-pro-upgrade');
    expect(phone).toContain('sb-billing-manage');
    expect(phone).toContain("from:'mobile'");
    expect(phone).toContain('/rest/v1/rpc/fibotoken_status');
    expect(phone).toMatch(/sayBillingReturn\(\);/);
  });
});

describe('pack rules', () => {
  it('bigger packs show their bonus', () => {
    expect(FIBOTOKEN_PACKS.map(packBonusPercent)).toEqual([0, 5, 10]);
  });

  it('packs open on January 1, 2027, Italian time', () => {
    expect(packsOpen(Date.parse('2026-12-31T22:59:59Z'))).toBe(false);
    expect(packsOpen(Date.parse('2026-12-31T23:00:00Z'))).toBe(true);
  });

  it('Founding Members are accounts made by the deadline', () => {
    expect(isFoundingMember('2027-02-28T22:59:59Z')).toBe(true);
    expect(isFoundingMember('2027-03-01T00:00:00Z')).toBe(false);
    expect(isFoundingMember(null)).toBe(false);
    expect(isFoundingMember('not a date')).toBe(false);
  });

  it('knows its pack names', () => {
    expect(isPackId('pack50')).toBe(true);
    expect(isPackId('pro')).toBe(false);
    expect(isPackId(null)).toBe(false);
  });

  it('reads the balance safely', () => {
    expect(readFiboTokenStatus({ balance: 2500, pro: false })).toEqual({ balance: 2500, pro: false, leftToday: '' });
    expect(readFiboTokenStatus({ balance: -3, pro: true })).toEqual({ balance: 0, pro: true, leftToday: '' });
    expect(readFiboTokenStatus({ error: 'signed_out' })).toBeNull();
    expect(readFiboTokenStatus(null)).toBeNull();
  });
});
