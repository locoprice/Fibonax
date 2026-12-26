// billing.ts · what Fibonax sells through Stripe, and the rules every payment
// function follows. One place, read by start-payment, stripe-webhook and
// billing-portal, and pinned to the pricing page by scripts/check-billing-config.js
// (the euros, the FiboTokens and the Founding Members deadline must match
// PRICING in scripts/templates/pricing.html).
//
// No Deno APIs, so the app's test runner loads it by relative path
// (app/src/__tests__/billing.test.ts), like notionGuard.ts.
//
// WHAT IS SOLD
// - Three FiboToken packs, one-time payments. A Founding Member (an account
//   created by the Founding Members deadline) pays the founding price and gets
//   the same FiboTokens.
// - Pro, 9.90 euros a month, a subscription. Pro is never counted.
// Every price includes VAT (tax_behavior inclusive on each Stripe price).
//
// HOW STRIPE FINDS THEM
// Each price carries a lookup key. docs/PAYMENTS.md lists how the
// products and prices are made in Stripe; the functions look prices up by key,
// so test mode and live mode hold different price ids and no id is written here.

/** The Stripe API version every call is pinned to. */
export const STRIPE_API_VERSION = '2026-08-26.dahlia';

/** Founding Members: accounts created by this moment (Italian time). Same as PRICING.deadline. */
export const FOUNDING_DEADLINE = '2027-02-28T23:59:59+01:00';

/** Days of Pro kept after the paid month ends, so a renewal retried by the bank does not lock anyone out. */
export const PRO_GRACE_DAYS = 3;

export const PLANS = {
  pack25: { kind: 'pack', euros: 25, foundingEuros: 20, tokens: 2500 },
  pack50: { kind: 'pack', euros: 50, foundingEuros: 40, tokens: 5250 },
  pack100: { kind: 'pack', euros: 100, foundingEuros: 80, tokens: 11000 },
  pro: { kind: 'pro', euros: 9.9 },
} as const;

export type PlanId = keyof typeof PLANS;

/** Subscription states that still bill or may still bill: these are cancelled when an account is deleted. */
export const LIVE_SUBSCRIPTION_STATUSES: readonly string[] = ['active', 'trialing', 'past_due', 'unpaid', 'paused'];

/** Subscription states where a renewal payment failed and needs the customer portal to recover. */
export const PAST_DUE_SUBSCRIPTION_STATUSES: readonly string[] = ['past_due', 'unpaid'];

/** Where Stripe sends the person back to. The dashboard opens Settings on the Plan & billing tab. */
export const RETURN_PAGES = {
  settings: 'https://app.fibonax.com/settings?tab=billing',
  mobile: 'https://app.fibonax.com/mobile/',
} as const;

/** A return page with the outcome added: `?…&billing=done`. */
export function returnUrl(page: string, params: Record<string, string>): string {
  const url = new URL(page);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.toString();
}

export function isPlanId(raw: unknown): raw is PlanId {
  return typeof raw === 'string' && Object.prototype.hasOwnProperty.call(PLANS, raw);
}

/** Whether an account created at this time is a Founding Member. An unreadable date is not. */
export function isFoundingMember(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && created <= Date.parse(FOUNDING_DEADLINE);
}

/** The Stripe lookup key of the price this person pays for a plan. */
export function priceLookupKey(plan: PlanId, founding: boolean): string {
  if (plan === 'pro') return 'fibonax_pro_monthly';
  return founding ? `fibotoken_${plan}_founding` : `fibotoken_${plan}`;
}

/** Every lookup key the Stripe account must hold. */
export function allLookupKeys(): string[] {
  const keys: string[] = [];
  for (const plan of Object.keys(PLANS) as PlanId[]) {
    keys.push(priceLookupKey(plan, false));
    if (PLANS[plan].kind === 'pack') keys.push(priceLookupKey(plan, true));
  }
  return keys;
}

/** FiboTokens a pack gives, or 0 for anything that is not a pack. */
export function packTokens(plan: unknown): number {
  if (!isPlanId(plan)) return 0;
  const entry = PLANS[plan];
  return entry.kind === 'pack' ? entry.tokens : 0;
}

/** The amounts, in cents, a pack may be paid at: its price and its founding price. Empty for anything else. */
export function packAmountsCents(plan: unknown): number[] {
  if (!isPlanId(plan)) return [];
  const entry = PLANS[plan];
  return entry.kind === 'pack' ? [entry.euros * 100, entry.foundingEuros * 100] : [];
}

/**
 * FiboTokens taken back for a refund: the share of the pack the refund covers,
 * rounded down, so a person never loses more than they were paid back for.
 */
export function refundTokens(tokens: number, refunded: number, paid: number): number {
  if (!(tokens > 0) || !(refunded > 0) || !(paid > 0)) return 0;
  return Math.floor((tokens * Math.min(refunded, paid)) / paid);
}

// ── Stripe form encoding ────────────────────────────────────────────────────

type FormValue = string | number | boolean | null | undefined | FormValue[] | { [key: string]: FormValue };

/** Stripe's form encoding: nested objects as a[b][c], arrays as a[0][b]. Null and undefined are left out. */
export function formEncode(params: Record<string, FormValue>): string {
  const pairs: string[] = [];
  const walk = (prefix: string, value: FormValue): void => {
    if (value === null || value === undefined) return;
    if (Array.isArray(value)) {
      value.forEach((item, i) => walk(`${prefix}[${i}]`, item));
      return;
    }
    if (typeof value === 'object') {
      for (const [key, inner] of Object.entries(value)) walk(`${prefix}[${key}]`, inner);
      return;
    }
    pairs.push(`${encodeURIComponent(prefix)}=${encodeURIComponent(String(value))}`);
  };
  for (const [key, value] of Object.entries(params)) walk(key, value);
  return pairs.join('&');
}

// ── Webhook signature ───────────────────────────────────────────────────────

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}

function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Whether a Stripe-Signature header signs this exact body with this secret,
 * within `toleranceSeconds` of `nowSeconds`. Same rule as Stripe's own
 * libraries: HMAC-SHA256 of "<t>.<body>", any v1 entry may match.
 */
export async function verifyStripeSignature(
  body: string,
  header: string | null,
  secret: string,
  nowSeconds: number,
  toleranceSeconds = 300,
): Promise<boolean> {
  if (!header || !secret) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') timestamp = value;
    else if (key === 'v1') signatures.push(value);
  }
  const t = Number(timestamp);
  if (!/^\d+$/.test(timestamp) || signatures.length === 0) return false;
  if (Math.abs(nowSeconds - t) > toleranceSeconds) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const expected = toHex(await crypto.subtle.sign('HMAC', key, encoder.encode(`${timestamp}.${body}`)));
  return signatures.some((s) => sameText(s, expected));
}

// ── Reading Stripe objects ──────────────────────────────────────────────────

type Obj = Record<string, unknown>;

function obj(value: unknown): Obj | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Obj) : null;
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The Fibonax account a Stripe object's metadata names, or null. */
export function metadataUserId(metadata: unknown): string | null {
  const id = str(obj(metadata)?.user_id);
  return id && UUID.test(id) ? id.toLowerCase() : null;
}

/** An id field that may come as a string or as an expanded object. */
export function idOf(value: unknown): string | null {
  return str(value) ?? str(obj(value)?.id);
}

/** The subscription a paid invoice belongs to, and the account it was opened for. */
export function invoiceSubscription(invoice: unknown): { subscription: string | null; userId: string | null } {
  const details = obj(obj(obj(invoice)?.parent)?.subscription_details);
  return {
    subscription: idOf(details?.subscription),
    userId: metadataUserId(details?.metadata),
  };
}

/**
 * Validates that a paid Stripe session genuinely paid for one unit of `plan`
 * (either the standard or Founding Member price). Allows amount_total <=
 * unit_amount so tax-inclusive EU B2B reverse charge (where VAT is removed at
 * payment time) is accepted while zero-paid or mismatched sessions fail loudly.
 */
export function validatePaidPackSession(
  session: unknown,
  plan: unknown,
): { ok: true } | { ok: false; reason: string } {
  if (!isPlanId(plan) || PLANS[plan].kind !== 'pack') {
    return { ok: false, reason: 'invalid_plan' };
  }
  const s = obj(session);
  if (!s) return { ok: false, reason: 'unreadable_session' };
  if (str(s.currency)?.toLowerCase() !== 'eur') {
    return { ok: false, reason: 'currency_mismatch' };
  }
  const items = obj(s.line_items)?.data;
  if (!Array.isArray(items) || items.length !== 1) {
    return { ok: false, reason: 'line_items_mismatch' };
  }
  const item = obj(items[0]);
  if (!item || Number(item.quantity) !== 1) {
    return { ok: false, reason: 'quantity_mismatch' };
  }
  const price = obj(item.price);
  const lookupKey = str(price?.lookup_key);
  const allowedKeys = [priceLookupKey(plan, false), priceLookupKey(plan, true)];
  if (!lookupKey || !allowedKeys.includes(lookupKey)) {
    return { ok: false, reason: 'lookup_key_mismatch' };
  }
  const unitAmount = typeof price?.unit_amount === 'number' ? price.unit_amount : NaN;
  if (!Number.isFinite(unitAmount) || !packAmountsCents(plan).includes(unitAmount)) {
    return { ok: false, reason: 'unit_amount_mismatch' };
  }
  const total = typeof s.amount_total === 'number' ? s.amount_total : NaN;
  if (!Number.isFinite(total) || total <= 0 || total > unitAmount) {
    return { ok: false, reason: 'amount_mismatch' };
  }
  return { ok: true };
}

/** The invoice id associated with a Stripe charge object, if present. */
export function chargeInvoiceId(charge: unknown): string | null {
  return idOf(obj(charge)?.invoice);
}

/**
 * The date Pro runs to after this invoice is paid: the latest end of a
 * subscription line's period, plus PRO_GRACE_DAYS. Null when no line has one.
 */
export function proUntilFromInvoice(invoice: unknown): Date | null {
  const lines = obj(obj(invoice)?.lines)?.data;
  if (!Array.isArray(lines)) return null;
  let end = 0;
  for (const line of lines) {
    const periodEnd = obj(obj(line)?.period)?.end;
    if (typeof periodEnd === 'number' && Number.isFinite(periodEnd) && periodEnd > end) end = periodEnd;
  }
  if (end === 0) return null;
  return new Date((end + PRO_GRACE_DAYS * 86400) * 1000);
}
