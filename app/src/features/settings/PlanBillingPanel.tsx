import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CreditCard } from 'lucide-react';
import { format } from 'date-fns';
import { ProBadge } from '@/components/shared/ProBadge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { BillingError, BillingHeader, CheckItem, Named } from '@/features/settings/billingParts';
import { PlanComparison } from '@/features/settings/PlanComparison';
import { ProBenefits, ProUpgradeCard } from '@/features/settings/ProUpgradeCard';
import { billingApi } from '@/lib/api/billingApi';
import { BILLING_OPEN, BILLING_TEXT, readBilling, readBillingReturn } from '@/lib/billing';
import { isFoundingMember, isPackId } from '@/lib/fiboTokenPacks';
import { isProPlan } from '@/lib/proFeatures';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

/** After paying, Pro is switched on by Stripe's call to the server: look a few times, two seconds apart. */
const WAIT_TRIES = 8;
const WAIT_MS = 2000;

const pause = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Settings > Plan & billing, the main column: the plan, then the Pro offer
 * (Stripe Checkout) beside what Free gives, or the Pro membership, and Manage
 * billing (Stripe's portal). Back from Checkout (`?billing=done`) the
 * session is refreshed until Pro shows, so it appears at once. A paid pack
 * comes back with `plan=pack…` and is left to FiboTokenPanel.
 */
export function PlanBillingPanel({ leftToday = '' }: { leftToday?: string }) {
  const user = useAuthStore((s) => s.user);
  const showToast = useUiStore((s) => s.showToast);
  const [params, setParams] = useSearchParams();
  const view = readBilling(user?.app_metadata);

  const [busy, setBusy] = useState<'checkout' | 'portal' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(false);
  const handled = useRef(false);

  // The page Stripe sends people back to. Read once, then removed from the address.
  useEffect(() => {
    const outcome = readBillingReturn(params);
    // A paid pack is the FiboTokens card's to welcome back (FiboTokenPanel).
    if (!outcome || handled.current || isPackId(params.get('plan'))) return;
    handled.current = true;
    const next = new URLSearchParams(params);
    next.delete('billing');
    next.delete('plan');
    setParams(next, { replace: true });

    if (outcome === 'cancelled') {
      showToast(BILLING_TEXT.cancelledReturn);
      return;
    }
    void (async () => {
      setWaiting(true);
      for (let i = 0; i < WAIT_TRIES; i += 1) {
        const { data } = await supabase.auth.refreshSession();
        if (isProPlan(data.session?.user.app_metadata)) {
          setWaiting(false);
          showToast(BILLING_TEXT.proOn);
          return;
        }
        await pause(WAIT_MS);
      }
      setWaiting(false);
      showToast(BILLING_TEXT.proLate);
    })();
  }, [params, setParams, showToast]);

  async function go(kind: 'checkout' | 'portal') {
    setBusy(kind);
    setError(null);
    try {
      const url = await (kind === 'checkout' ? billingApi.proCheckoutUrl() : billingApi.portalUrl());
      window.location.assign(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : BILLING_TEXT.failed);
      setBusy(null);
    }
  }

  const ends = view.until ? format(view.until, 'd MMMM yyyy') : '';
  const founding = isFoundingMember(user?.created_at);

  const manage = (
    <Card>
      <BillingHeader title={BILLING_TEXT.manage} lead={BILLING_TEXT.manageHelp} />
      <CardContent className="flex flex-wrap items-end justify-between gap-4">
        <ul className="grid gap-2">
          {(view.isPro ? BILLING_TEXT.manageActive : BILLING_TEXT.manageLapsed).map((line) => (
            <CheckItem key={line}>{line}</CheckItem>
          ))}
        </ul>
        <Button type="button" variant="ghost" size="lg" disabled={busy !== null} onClick={() => void go('portal')}>
          <CreditCard className="h-4 w-4" aria-hidden />
          {busy === 'portal' ? BILLING_TEXT.opening : BILLING_TEXT.manage}
        </Button>
      </CardContent>
    </Card>
  );

  return (
    <div className="grid min-w-0 gap-5">
      {view.isPro ? (
        <Card className="border-t-4 border-t-primary">
          <div className="grid gap-5 p-6">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <ProBadge />
                {founding ? <FoundingTag /> : null}
              </div>
              <h3 className="mt-3 text-[21px] font-extrabold leading-tight tracking-tight text-ink" translate="no">
                {BILLING_TEXT.memberTitle}
              </h3>
              <p className="mt-1 text-sm font-semibold text-ink">
                <Named text={BILLING_TEXT.active(ends)} />
              </p>
              {view.hasCustomer ? (
                <p className="mt-0.5 text-sm text-ink-muted">
                  <Named text={BILLING_TEXT.activeHelp} />
                </p>
              ) : null}
            </div>
            <ProBenefits />
          </div>
        </Card>
      ) : (
        <Card className="px-6 py-4">
          <p className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-subtle">{BILLING_TEXT.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <p className="text-lg font-extrabold tracking-tight text-ink">{BILLING_TEXT.freePlan}</p>
            {founding ? <FoundingTag /> : null}
          </div>
          {view.lapsed ? (
            <p className="mt-1 text-sm text-ink">
              <span className="font-semibold">
                <Named text={BILLING_TEXT.lapsed(ends)} />
              </span>{' '}
              <Named text={BILLING_TEXT.lapsedHelp} />
            </p>
          ) : null}
          <p className="mt-1 text-sm text-ink-muted">
            <Named text={leftToday || BILLING_TEXT.freeLine} />
          </p>
        </Card>
      )}

      {waiting ? (
        <p role="status" className="rounded-[10px] border border-line bg-card px-4 py-3 text-sm text-ink">
          <Named text={BILLING_TEXT.waiting} />
        </p>
      ) : null}
      {error ? <BillingError message={error} /> : null}

      {BILLING_OPEN && view.hasCustomer && view.isPro ? manage : null}
      {!view.isPro ? (
        <>
          <ProUpgradeCard
            opening={busy === 'checkout'}
            disabled={busy !== null}
            onUpgrade={() => void go('checkout')}
          />
          {BILLING_OPEN && view.hasCustomer ? manage : null}
          <PlanComparison />
        </>
      ) : null}
    </div>
  );
}

function FoundingTag() {
  return (
    <span className="rounded-full bg-primary-light px-2 py-0.5 text-xs font-semibold text-primary">
      {BILLING_TEXT.founding}
    </span>
  );
}
