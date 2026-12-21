import { supabase } from '@/lib/supabase';
import { billingErrorMessage } from '@/lib/billing';
import { FIBOTOKEN_TEXT, readFiboTokenStatus, type FiboTokenStatus, type PackId } from '@/lib/fiboTokenPacks';
import { readEdgeErrorCode } from '@/lib/api/edgeFunctionError';
import { toApiError } from '@/lib/api/apiError';

// Pro and FiboToken billing. The payment calls return the address of a page on Stripe's own site:
// the caller sends the browser there. The server decides what is sold and what
// it costs (services/supabase/functions/start-payment, billing-portal); the
// dashboard only names the plan.

export interface BillingApi {
  /** The Stripe Checkout page for Pro. Throws with a sentence the person can act on. */
  proCheckoutUrl(): Promise<string>;
  /** The Stripe Checkout page for a FiboToken pack. Throws with a sentence the person can act on. */
  packCheckoutUrl(pack: PackId): Promise<string>;
  /** Stripe's customer portal for this account. */
  portalUrl(): Promise<string>;
  /** The FiboToken balance and whether the account is Pro (fibotoken_status). */
  fiboTokenStatus(): Promise<FiboTokenStatus>;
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
  packCheckoutUrl: (pack) => fetchUrl('start-payment', { plan: pack, from: 'settings' }),
  portalUrl: () => fetchUrl('billing-portal', { from: 'settings' }),
  async fiboTokenStatus() {
    const { data, error } = await supabase.rpc('fibotoken_status', {
      p_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    if (error) throw toApiError(error, FIBOTOKEN_TEXT.balanceError);
    const status = readFiboTokenStatus(data);
    if (!status) throw new Error(FIBOTOKEN_TEXT.balanceError);
    return status;
  },
};
