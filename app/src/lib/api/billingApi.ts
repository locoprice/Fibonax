import { supabase } from '@/lib/supabase';
import { billingErrorMessage } from '@/lib/billing';
import { readEdgeErrorCode } from '@/lib/api/edgeFunctionError';

// Pro billing. Both calls return the address of a page on Stripe's own site:
// the caller sends the browser there. The server decides what is sold and what
// it costs (services/supabase/functions/start-payment, billing-portal); the
// dashboard only names the plan.

export interface BillingApi {
  /** The Stripe Checkout page for Pro. Throws with a sentence the person can act on. */
  proCheckoutUrl(): Promise<string>;
  /** Stripe's customer portal for this account. */
  portalUrl(): Promise<string>;
}

async function fetchUrl(fn: 'start-payment' | 'billing-portal', body: Record<string, string>): Promise<string> {
  const { data, error } = await supabase.functions.invoke<{ url?: unknown }>(fn, { body });
  if (error) throw new Error(billingErrorMessage(await readEdgeErrorCode(error)));
  if (typeof data?.url !== 'string' || !data.url.startsWith('https://')) {
    throw new Error(billingErrorMessage(''));
  }
  return data.url;
}

export const billingApi: BillingApi = {
  proCheckoutUrl: () => fetchUrl('start-payment', { plan: 'pro', from: 'settings' }),
  portalUrl: () => fetchUrl('billing-portal', { from: 'settings' }),
};
