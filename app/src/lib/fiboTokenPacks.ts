import rate from '@/config/fiboTokenRate.json';

/**
 * FiboToken packs, as the dashboard and the phone show them.
 *
 * What a pack costs and gives is decided on the server
 * (PLANS in services/supabase/functions/_shared/billing.ts, pinned to the
 * pricing page by scripts/check-billing-config.js); this copy only draws the
 * Buy window, and src/__tests__/fiboTokenPacks.test.ts keeps it equal to the
 * server's. The phone carries its own copy (FIBOTOKEN_PACKS in
 * app/public/mobile/index.html), pinned by the same test.
 */

export type PackId = 'pack25' | 'pack50' | 'pack100';

export interface FiboTokenPack {
  id: PackId;
  euros: number;
  /** What a Founding Member pays for the same FiboTokens. */
  foundingEuros: number;
  tokens: number;
}

export const FIBOTOKEN_PACKS: readonly FiboTokenPack[] = [
  { id: 'pack25', euros: 25, foundingEuros: 20, tokens: 2500 },
  { id: 'pack50', euros: 50, foundingEuros: 40, tokens: 5250 },
  { id: 'pack100', euros: 100, foundingEuros: 80, tokens: 11000 },
];

/** Founding Members: accounts created by this moment (Italian time). Same as the server's. */
export const FOUNDING_DEADLINE = '2027-02-28T23:59:59+01:00';

export const FIBOTOKEN_TEXT = {
  title: 'Your FiboTokens',
  lead: 'Prefer not to subscribe? Buy FiboTokens once and keep them forever. After your free daily uses, each use costs one FiboToken.',
  balance: 'Your balance',
  unit: 'FiboTokens',
  balanceError: 'Could not load your balance.',
  retry: 'Try again',
  proNote: 'Pro uses are never counted, so the FiboTokens you own stay saved.',
  buy: 'Buy FiboTokens',
  founding: 'Founding Member price',
  footer: 'Prices include VAT. FiboTokens never expire.',
  opening: 'Opening…',
  waiting: 'Payment received. Your FiboTokens are added within a minute.',
  added: 'Your FiboTokens have been added. Thank you!',
  failed: 'Could not open the payment page. Nothing was charged. Try again.',
  unavailable: 'Payments are not available right now. Try again later.',
} as const;

export function isPackId(raw: unknown): raw is PackId {
  return raw === 'pack25' || raw === 'pack50' || raw === 'pack100';
}

/** Whether packs are on sale: from `packsFrom` in src/config/fiboTokenRate.json, Italian time. */
export function packsOpen(now: number = Date.now()): boolean {
  return now >= Date.parse(`${rate.packsFrom}T00:00:00+01:00`);
}

/** Whether an account created at this time is a Founding Member. An unreadable date is not. */
export function isFoundingMember(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const created = Date.parse(createdAt);
  return Number.isFinite(created) && created <= Date.parse(FOUNDING_DEADLINE);
}

/** The bonus a bigger pack adds, in whole percent of the euros' worth (0 for the smallest pack). */
export function packBonusPercent(pack: FiboTokenPack): number {
  return Math.round((pack.tokens / (pack.euros * 100) - 1) * 100);
}

export function euros(value: number): string {
  return `€${value.toLocaleString('en-US')}`;
}

export function tokenCount(value: number): string {
  return value.toLocaleString('en-US');
}

/** What fibotoken_status hands back, read safely: the balance, and Pro. */
export interface FiboTokenStatus {
  balance: number;
  pro: boolean;
  /** "Free uses left today: …", or '' on Pro and before counting starts. */
  leftToday: string;
}

const KINDS = [
  { key: 'snippets', one: 'snippet', many: 'snippets' },
  { key: 'prompts', one: 'prompt', many: 'prompts' },
  { key: 'brains', one: 'Brain', many: 'Brains' },
] as const;

/** Must equal leftLine() in extension/shared/token-use.js, which the phone prints (tokenUse.test.ts). */
export function freeUsesLeftLine(data: Record<string, unknown>): string {
  if (data.counting !== true || data.pro === true) return '';
  const parts = KINDS.map(({ key, one, many }) => {
    const left = Number((data[key] as { left?: unknown } | undefined)?.left);
    const n = Number.isFinite(left) ? Math.max(0, Math.trunc(left)) : 0;
    return `${n} ${n === 1 ? one : many}`;
  });
  return `Free uses left today: ${parts.join(', ')}.`;
}

export function readFiboTokenStatus(raw: unknown): FiboTokenStatus | null {
  if (!raw || typeof raw !== 'object') return null;
  const data = raw as Record<string, unknown>;
  if (typeof data.balance !== 'number' || !Number.isFinite(data.balance)) return null;
  return {
    balance: Math.max(0, Math.trunc(data.balance)),
    pro: data.pro === true,
    leftToday: freeUsesLeftLine(data),
  };
}
