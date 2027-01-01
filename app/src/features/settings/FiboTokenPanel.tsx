import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRight, Coins } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { ACCENT_TEXT, BillingError, BillingHeader, Named } from '@/features/settings/billingParts';
import { billingApi } from '@/lib/api/billingApi';
import { BILLING_OPEN, BILLING_TEXT, readBilling, readBillingReturn } from '@/lib/billing';
import { fiboTokenRateView } from '@/lib/fiboTokenRate';
import {
  FIBOTOKEN_PACKS,
  FIBOTOKEN_TEXT,
  euros,
  isFoundingMember,
  isPackId,
  packBonusPercent,
  packsOpen,
  tokenCount,
  type FiboTokenStatus,
  type PackId,
} from '@/lib/fiboTokenPacks';
import { cn } from '@/lib/utils';
import { startTokenUse } from '@/lib/tokenUse';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

/** After paying, Stripe's call to the server adds the FiboTokens: read the balance a few times, two seconds apart. */
const WAIT_TRIES = 8;
const WAIT_MS = 2000;
const PACK_RETURN_BALANCE_KEY = 'sb_pack_return_balance';

const pause = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

function readSavedBalance(): number | null {
  try {
    const raw = sessionStorage.getItem(PACK_RETURN_BALANCE_KEY);
    sessionStorage.removeItem(PACK_RETURN_BALANCE_KEY);
    if (raw === null) return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
  } catch {
    return null;
  }
}

function savePrePurchaseBalance(balance: number | undefined): void {
  if (typeof balance !== 'number' || !Number.isFinite(balance)) return;
  try {
    sessionStorage.setItem(PACK_RETURN_BALANCE_KEY, String(Math.trunc(balance)));
  } catch {
    // Storage blocked: polling falls back to comparing against the first read on return.
  }
}

interface FiboTokenPanelProps {
  /** Each balance read, handed on so the plan beside it can show today's free uses without a second request. */
  onStatus?: (status: FiboTokenStatus) => void;
}

/**
 * Settings > Plan & billing: the FiboToken balance and the three packs, each one
 * a button to Stripe's payment page. Until packs go on sale (`packsFrom`) the
 * packs show with the day they open and cannot be bought. Back from a paid pack
 * (`?billing=done&plan=pack…`) the balance is compared with its pre-payment
 * value and polled briefly until it moves.
 */
export function FiboTokenPanel({ onStatus }: FiboTokenPanelProps) {
  const createdAt = useAuthStore((s) => s.user?.created_at);
  const showToast = useUiStore((s) => s.showToast);
  const [params, setParams] = useSearchParams();
  const founding = isFoundingMember(createdAt);
  const { isPro } = readBilling(useAuthStore((s) => s.user?.app_metadata));
  const open = BILLING_OPEN && packsOpen();
  const soonNote = fiboTokenRateView(Date.now()).packsNote;

  const [status, setStatus] = useState<FiboTokenStatus | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [busy, setBusy] = useState<PackId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const handled = useRef(false);

  const load = useCallback(async (): Promise<FiboTokenStatus | null> => {
    try {
      const next = await billingApi.fiboTokenStatus();
      setStatus(next);
      onStatus?.(next);
      setLoadError(false);
      return next;
    } catch {
      // billingApi logs the server's reason; the card says it in plain words.
      setLoadError(true);
      return null;
    }
  }, [onStatus]);

  useEffect(() => {
    void load();
  }, [load]);

  // The page Stripe sends people back to after a pack. Read once, then removed from the address.
  useEffect(() => {
    if (handled.current || readBillingReturn(params) !== 'done' || !isPackId(params.get('plan'))) return;
    handled.current = true;
    const next = new URLSearchParams(params);
    next.delete('billing');
    next.delete('plan');
    setParams(next, { replace: true });

    const saved = readSavedBalance();
    void (async () => {
      setWaiting(true);
      const first = await load();
      const baseline = saved ?? first?.balance ?? null;
      if (first && baseline !== null && first.balance > baseline) {
        setWaiting(false);
        showToast(FIBOTOKEN_TEXT.added);
        void startTokenUse();
        return;
      }
      for (let i = 0; i < WAIT_TRIES; i += 1) {
        await pause(WAIT_MS);
        const now = await load();
        if (now && baseline !== null && now.balance > baseline) {
          showToast(FIBOTOKEN_TEXT.added);
          void startTokenUse();
          break;
        }
      }
      setWaiting(false);
    })();
  }, [params, setParams, load, showToast]);

  async function buy(pack: PackId) {
    setBusy(pack);
    setError(null);
    try {
      const url = await billingApi.packCheckoutUrl(pack);
      savePrePurchaseBalance(status?.balance);
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : FIBOTOKEN_TEXT.failed);
      setBusy(null);
    }
  }

  return (
    <Card className="min-w-0">
      <BillingHeader
        label={BILLING_TEXT.payAsYouGo}
        title={FIBOTOKEN_TEXT.title}
        lead={isPro ? FIBOTOKEN_TEXT.proNote : FIBOTOKEN_TEXT.lead}
      />
      <CardContent className="grid gap-4">
        <div className="rounded-[12px] border border-line border-t-4 border-t-primary bg-bg px-4 py-3">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-subtle">{FIBOTOKEN_TEXT.balance}</p>
          {loadError && !status ? (
            <div className="mt-1 flex flex-wrap items-center gap-3">
              <p className="text-sm text-ink-muted">{FIBOTOKEN_TEXT.balanceError}</p>
              <Button type="button" variant="ghost" size="sm" onClick={() => void load()}>
                {FIBOTOKEN_TEXT.retry}
              </Button>
            </div>
          ) : (
            <p className="mt-0.5 flex items-baseline gap-2" aria-live="polite">
              {status ? (
                <span className="text-2xl font-extrabold tabular-nums tracking-tight text-ink">
                  {tokenCount(status.balance)}
                </span>
              ) : (
                <span className="inline-block h-7 w-16 animate-pulse rounded-[6px] bg-card" aria-hidden />
              )}
              <span className="text-sm text-ink-muted" translate="no">
                {FIBOTOKEN_TEXT.unit}
              </span>
            </p>
          )}
          {status?.leftToday ? (
            <p className="mt-1 text-xs text-ink-subtle">
              <Named text={status.leftToday} />
            </p>
          ) : null}
        </div>

        {waiting ? (
          <p role="status" className="text-sm text-ink-muted">
            <Named text={FIBOTOKEN_TEXT.waiting} />
          </p>
        ) : null}

        <div className="grid gap-2">
          <p className="text-sm font-semibold text-ink">
            <Named text={FIBOTOKEN_TEXT.buy} />
          </p>
          <ul className="grid gap-2" aria-label={FIBOTOKEN_TEXT.buy}>
            {FIBOTOKEN_PACKS.map((pack) => {
              const price = founding ? pack.foundingEuros : pack.euros;
              const bonus = packBonusPercent(pack);
              return (
                <li key={pack.id}>
                  <button
                    type="button"
                    disabled={!open || busy !== null}
                    onClick={() => void buy(pack.id)}
                    aria-label={`${FIBOTOKEN_TEXT.buy}: ${tokenCount(pack.tokens)} ${FIBOTOKEN_TEXT.unit} for ${euros(price)}`}
                    className={cn(
                      'group flex min-h-11 w-full items-center gap-3 rounded-[10px] border border-line bg-bg px-4 py-2.5 text-left transition-colors',
                      'enabled:hover:border-primary enabled:hover:bg-bg-alt disabled:cursor-not-allowed disabled:opacity-60',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-card',
                    )}
                  >
                    <span className="flex min-w-[4.5rem] items-baseline gap-1.5">
                      <span className="text-[17px] font-extrabold text-ink">{euros(price)}</span>
                      {founding ? <span className="text-xs text-ink-subtle line-through">{euros(pack.euros)}</span> : null}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-x-2 gap-y-1 text-sm text-ink-muted">
                      <span>
                        <strong className="font-bold text-ink">{tokenCount(pack.tokens)}</strong>{' '}
                        <span translate="no">{FIBOTOKEN_TEXT.unit}</span>
                      </span>
                      {bonus > 0 ? (
                        <span className="rounded-full bg-primary-light px-2 py-0.5 text-xs font-bold text-primary">
                          {`+${bonus}%`}
                        </span>
                      ) : null}
                    </span>
                    {busy === pack.id ? (
                      <span className="text-xs text-ink-muted">{FIBOTOKEN_TEXT.opening}</span>
                    ) : (
                      <ArrowRight
                        className="h-4 w-4 shrink-0 text-ink-subtle group-enabled:group-hover:text-[color:var(--activity-4)]"
                        aria-hidden
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
          {founding ? (
            <p className={cn('flex items-center gap-1.5 text-xs font-semibold', ACCENT_TEXT)}>
              <Coins className="h-3.5 w-3.5" aria-hidden />
              {FIBOTOKEN_TEXT.founding}
            </p>
          ) : null}
          {!open && soonNote ? <p className="text-sm text-ink-muted">{soonNote}</p> : null}
          <p className="text-xs text-ink-subtle">
            <Named text={FIBOTOKEN_TEXT.footer} />
          </p>
        </div>

        {error ? <BillingError message={error} /> : null}
      </CardContent>
    </Card>
  );
}
