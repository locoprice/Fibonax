import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  allLookupKeys,
  chargeInvoiceId,
  formEncode,
  invoiceSubscription,
  isFoundingMember,
  isPlanId,
  LIVE_SUBSCRIPTION_STATUSES,
  packAmountsCents,
  packTokens,
  PAST_DUE_SUBSCRIPTION_STATUSES,
  priceLookupKey,
  proUntilFromInvoice,
  PRO_GRACE_DAYS,
  refundTokens,
  returnUrl,
  RETURN_PAGES,
  validatePaidPackSession,
  verifyStripeSignature,
} from '../../../services/supabase/functions/_shared/billing';

// The payment functions decide what a person pays, what a payment gives and
// whether a call really came from Stripe here. These tests pin those rules;
// scripts/check-billing-config.js pins the numbers to the pricing page.

const SECRET = 'whsec_test_secret';
const sign = (body: string, t: number, secret = SECRET): string =>
  `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;

describe('verifyStripeSignature', () => {
  const body = '{"id":"evt_1","type":"invoice.paid"}';
  const now = 1_800_000_000;

  it('accepts a body signed with the secret, within five minutes', async () => {
    expect(await verifyStripeSignature(body, sign(body, now), SECRET, now)).toBe(true);
    expect(await verifyStripeSignature(body, sign(body, now - 299), SECRET, now)).toBe(true);
  });

  it('accepts when any v1 entry matches, as during a secret roll', async () => {
    const header = `t=${now},v1=${'0'.repeat(64)},${sign(body, now).split(',')[1]}`;
    expect(await verifyStripeSignature(body, header, SECRET, now)).toBe(true);
  });

  it('refuses a changed body, another secret, an old or missing signature', async () => {
    expect(await verifyStripeSignature(`${body} `, sign(body, now), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, sign(body, now, 'whsec_other'), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, sign(body, now - 301), SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, null, SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, `t=${now}`, SECRET, now)).toBe(false);
    expect(await verifyStripeSignature(body, sign(body, now), '', now)).toBe(false);
  });
});

describe('plans and prices', () => {
  it('knows the four plans and nothing else', () => {
    expect(['pack25', 'pack50', 'pack100', 'pro'].every(isPlanId)).toBe(true);
    expect(isPlanId('toString')).toBe(false);
    expect(isPlanId('pack10')).toBe(false);
    expect(isPlanId(25)).toBe(false);
  });

  it('gives FiboTokens for packs only', () => {
    expect(packTokens('pack25')).toBe(2500);
    expect(packTokens('pack50')).toBe(5250);
    expect(packTokens('pack100')).toBe(11000);
    expect(packTokens('pro')).toBe(0);
    expect(packTokens('nope')).toBe(0);
  });

  it('accepts a pack only at its price or its founding price', () => {
    expect(packAmountsCents('pack50')).toEqual([5000, 4000]);
    expect(packAmountsCents('pro')).toEqual([]);
    expect(packAmountsCents('nope')).toEqual([]);
  });

  it('picks the founding price only for packs', () => {
    expect(priceLookupKey('pack50', true)).toBe('fibotoken_pack50_founding');
    expect(priceLookupKey('pack50', false)).toBe('fibotoken_pack50');
    expect(priceLookupKey('pro', true)).toBe('fibonax_pro_monthly');
    expect(allLookupKeys()).toHaveLength(7);
  });

  it('counts accounts created by the deadline, Italian time, as Founding Members', () => {
    expect(isFoundingMember('2027-02-28T22:59:59Z')).toBe(true);
    expect(isFoundingMember('2027-02-28T23:00:00Z')).toBe(false);
    expect(isFoundingMember('2026-12-15T10:00:00Z')).toBe(true);
    expect(isFoundingMember(null)).toBe(false);
    expect(isFoundingMember('not a date')).toBe(false);
  });
});

describe('refundTokens', () => {
  it('takes back the refunded share, rounded down', () => {
    expect(refundTokens(2500, 2500, 2500)).toBe(2500);
    expect(refundTokens(2500, 1000, 2000)).toBe(1250);
    expect(refundTokens(5250, 1, 5000)).toBe(1);
    expect(refundTokens(5250, 9999, 5000)).toBe(5250);
    expect(refundTokens(0, 100, 100)).toBe(0);
    expect(refundTokens(2500, 0, 2500)).toBe(0);
  });
});

describe('reading a paid invoice', () => {
  const invoice = {
    id: 'in_1',
    parent: {
      subscription_details: {
        subscription: 'sub_1',
        metadata: { user_id: '0E0E0E0E-1111-2222-3333-444444444444', plan: 'pro' },
      },
    },
    lines: { data: [{ period: { end: 1_800_000_000 } }, { period: { end: 1_700_000_000 } }] },
  };

  it('finds the subscription and the account', () => {
    expect(invoiceSubscription(invoice)).toEqual({
      subscription: 'sub_1',
      userId: '0e0e0e0e-1111-2222-3333-444444444444',
    });
    expect(invoiceSubscription({ parent: null })).toEqual({ subscription: null, userId: null });
  });

  it('runs Pro to the latest period end plus the grace days', () => {
    expect(proUntilFromInvoice(invoice)?.getTime()).toBe((1_800_000_000 + PRO_GRACE_DAYS * 86400) * 1000);
    expect(proUntilFromInvoice({ lines: { data: [] } })).toBeNull();
  });
});

describe('formEncode', () => {
  it('writes nested objects and arrays the way Stripe reads them, without empty values', () => {
    expect(
      formEncode({
        mode: 'payment',
        line_items: [{ price: 'price_1', quantity: 1 }],
        metadata: { user_id: 'u 1' },
        automatic_tax: { enabled: false },
        customer_update: null,
      }),
    ).toBe(
      'mode=payment&line_items%5B0%5D%5Bprice%5D=price_1&line_items%5B0%5D%5Bquantity%5D=1' +
        '&metadata%5Buser_id%5D=u%201&automatic_tax%5Benabled%5D=false',
    );
  });
});

describe('where Stripe sends people back', () => {
  it('adds the outcome to the Settings tab, keeping the tab', () => {
    expect(returnUrl(RETURN_PAGES.settings, { billing: 'done', plan: 'pro' })).toBe(
      'https://app.fibonax.com/settings?tab=billing&billing=done&plan=pro',
    );
    expect(returnUrl(RETURN_PAGES.mobile, { billing: 'cancelled' })).toBe(
      'https://app.fibonax.com/mobile/?billing=cancelled',
    );
  });
});

describe('subscriptions cancelled when an account is deleted', () => {
  it('covers every state that can still bill, and nothing already over', () => {
    for (const status of ['active', 'trialing', 'past_due', 'unpaid', 'paused']) {
      expect(LIVE_SUBSCRIPTION_STATUSES).toContain(status);
    }
    for (const status of ['canceled', 'incomplete_expired', 'incomplete']) {
      expect(LIVE_SUBSCRIPTION_STATUSES).not.toContain(status);
    }
  });
});

describe('PAST_DUE_SUBSCRIPTION_STATUSES', () => {
  it('includes past_due and unpaid and excludes active', () => {
    expect(PAST_DUE_SUBSCRIPTION_STATUSES).toContain('past_due');
    expect(PAST_DUE_SUBSCRIPTION_STATUSES).toContain('unpaid');
    expect(PAST_DUE_SUBSCRIPTION_STATUSES).not.toContain('active');
  });
});

describe('chargeInvoiceId', () => {
  it('reads string id, expanded object id, and returns null when absent', () => {
    expect(chargeInvoiceId({ invoice: 'in_1' })).toBe('in_1');
    expect(chargeInvoiceId({ invoice: { id: 'in_2' } })).toBe('in_2');
    expect(chargeInvoiceId({ invoice: null })).toBeNull();
    expect(chargeInvoiceId({})).toBeNull();
    expect(chargeInvoiceId(null)).toBeNull();
  });
});

describe('validatePaidPackSession', () => {
  const validSession = (overrides: Record<string, unknown> = {}, itemOverrides: Record<string, unknown> = {}, priceOverrides: Record<string, unknown> = {}) => ({
    currency: 'eur',
    amount_total: 2500,
    line_items: {
      data: [
        {
          quantity: 1,
          price: {
            lookup_key: 'fibotoken_pack25',
            unit_amount: 2500,
            ...priceOverrides,
          },
          ...itemOverrides,
        },
      ],
    },
    ...overrides,
  });

  it('accepts standard, founding, and EU B2B reverse-charge totals', () => {
    expect(validatePaidPackSession(validSession(), 'pack25')).toEqual({ ok: true });
    expect(
      validatePaidPackSession(
        validSession({ amount_total: 2000 }, {}, { lookup_key: 'fibotoken_pack25_founding', unit_amount: 2000 }),
        'pack25',
      ),
    ).toEqual({ ok: true });
    expect(validatePaidPackSession(validSession({ amount_total: 2049 }), 'pack25')).toEqual({ ok: true });
  });

  it('rejects non-pack plans, wrong currency, line items, quantity, lookup key, unit amount, and total bounds', () => {
    expect(validatePaidPackSession(validSession(), 'pro').ok).toBe(false);
    expect(validatePaidPackSession(validSession({ currency: 'usd' }), 'pack25').ok).toBe(false);
    expect(validatePaidPackSession(validSession({ line_items: { data: [] } }), 'pack25').ok).toBe(false);
    expect(
      validatePaidPackSession(
        validSession({
          line_items: {
            data: [
              { quantity: 1, price: { lookup_key: 'fibotoken_pack25', unit_amount: 2500 } },
              { quantity: 1, price: { lookup_key: 'fibotoken_pack25', unit_amount: 2500 } },
            ],
          },
        }),
        'pack25',
      ).ok,
    ).toBe(false);
    expect(validatePaidPackSession(validSession({}, { quantity: 2 }), 'pack25').ok).toBe(false);
    expect(
      validatePaidPackSession(validSession({}, {}, { lookup_key: 'fibotoken_pack50' }), 'pack25').ok,
    ).toBe(false);
    expect(
      validatePaidPackSession(validSession({}, {}, { unit_amount: 1999 }), 'pack25').ok,
    ).toBe(false);
    expect(validatePaidPackSession(validSession({ amount_total: 0 }), 'pack25').ok).toBe(false);
    expect(validatePaidPackSession(validSession({ amount_total: -100 }), 'pack25').ok).toBe(false);
    expect(validatePaidPackSession(validSession({ amount_total: 2501 }), 'pack25').ok).toBe(false);
  });
});
