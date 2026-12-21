import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AlertCircle, Check, CreditCard, Sparkles } from 'lucide-react';
import { format } from 'date-fns';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { billingApi } from '@/lib/api/billingApi';
import { BILLING_OPEN, BILLING_TEXT, readBilling, readBillingReturn } from '@/lib/billing';
import { isPackId } from '@/lib/fiboTokenPacks';
import { isProPlan } from '@/lib/proFeatures';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

/** After paying, Pro is switched on by Stripe's call to the server: look a few times, two seconds apart. */
const WAIT_TRIES = 8;
const WAIT_MS = 2000;

const pause = (ms: number): Promise<void> => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Settings > Plan & billing: the plan, Upgrade to Pro (Stripe Checkout) and
 * Manage billing (Stripe's portal). Back from Checkout (`?billing=done`) the
 * session is refreshed until Pro shows, so it appears at once. A paid pack
 * comes back with `plan=pack…` and is left to FiboTokenPanel.
 */
export function PlanBillingPanel() {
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

  return (
    <Card>
      <CardHeader>
        <CardTitle>{BILLING_TEXT.title}</CardTitle>
        <CardDescription>{BILLING_TEXT.lead}</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-line border-t-4 border-t-primary bg-bg px-4 py-3">
          <div className="min-w-0">
            <p className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink">
              {view.isPro ? <Sparkles className="h-4 w-4 text-primary" aria-hidden /> : null}
              {view.isPro ? BILLING_TEXT.proPlan : BILLING_TEXT.freePlan}
            </p>
            <p className="mt-0.5 text-sm text-ink-muted">
              {view.isPro
                ? BILLING_TEXT.active(ends)
                : view.lapsed
                  ? BILLING_TEXT.lapsed(ends)
                  : BILLING_TEXT.freeLine}
            </p>
            {view.isPro ? <p className="text-xs text-ink-subtle">{BILLING_TEXT.activeHelp}</p> : null}
          </div>
        </div>

        {waiting ? (
          <p role="status" className="text-sm text-ink-muted">
            {BILLING_TEXT.waiting}
          </p>
        ) : null}

        {!view.isPro ? (
          <div className="grid gap-3">
            <ul className="grid gap-1.5 text-sm text-ink">
              {BILLING_TEXT.proFeatures.map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
            <p className="text-sm font-semibold text-ink">{BILLING_TEXT.price}</p>
            <div>
              <Button
                type="button"
                disabled={!BILLING_OPEN || busy !== null}
                onClick={() => void go('checkout')}
              >
                {busy === 'checkout'
                  ? BILLING_TEXT.opening
                  : BILLING_OPEN
                    ? BILLING_TEXT.upgrade
                    : BILLING_TEXT.upgradeSoon}
              </Button>
            </div>
          </div>
        ) : null}

        {BILLING_OPEN && (view.isPro || view.hasCustomer) ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="min-w-0 text-sm text-ink-muted">{BILLING_TEXT.manageHelp}</p>
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void go('portal')}>
              <CreditCard className="h-4 w-4" aria-hidden />
              {busy === 'portal' ? BILLING_TEXT.opening : BILLING_TEXT.manage}
            </Button>
          </div>
        ) : null}

        {error ? (
          <p role="alert" className="flex items-start gap-2 text-sm text-danger">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            {error}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
