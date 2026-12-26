// start-payment — Supabase Edge Function (Deno)
// Opens Stripe's payment page for one thing Fibonax sells: a FiboToken pack
// or Pro. The person pays on Stripe's own page; nothing about the card ever
// reaches Fibonax. What they bought is credited by stripe-webhook once Stripe
// says the payment went through, never here.
//
//   POST { plan: 'pack25' | 'pack50' | 'pack100' | 'pro', from?: 'settings' | 'mobile' }
//   → 200 { url }                      open it in the same tab
//   → 401 unauthorized                 no valid sign-in
//   → 400 bad_request                  unknown plan
//   → 409 already_subscribed           Pro is already running: use billing-portal
//   → 503 payments_unavailable         Stripe key or prices not set up
//   → 502 stripe_failed                Stripe refused; the reason is in the log
//
// Rules, each enforced here:
// 1. The account is the caller's own, read from the verified JWT. The body
//    names a plan and nothing else that is trusted.
// 2. The price is chosen here: the founding price only for an account created
//    by the Founding Members deadline (isFoundingMember, billing.ts).
// 3. One Stripe customer per account, kept in app_metadata.stripe_customer_id
//    through billing_set_customer (20261211120000_billing_stripe.sql).
// 4. Pro cannot be bought twice: a running subscription answers 409.
// 5. Every price includes VAT. Stripe Tax is switched on with STRIPE_TAX=on
//    once the owners have registered for it; until then no tax is calculated.
//
// Environment secrets:
//   STRIPE_SECRET_KEY            set by the owners (sk_test_… for test mode)
//   STRIPE_TAX                   'on' to let Stripe Tax calculate VAT (optional)
//   SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY   injected

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.118.0';
import {
  isFoundingMember,
  isPlanId,
  LIVE_SUBSCRIPTION_STATUSES,
  PAST_DUE_SUBSCRIPTION_STATUSES,
  PLANS,
  priceLookupKey,
  RETURN_PAGES,
  returnUrl,
} from '../_shared/billing.ts';
import { stripe, StripeError } from '../_shared/stripe.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const TAX_ON = Deno.env.get('STRIPE_TAX') === 'on';

type StripeList<T> = { data: T[] };

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

  const authHeader = req.headers.get('Authorization');
  if (!authHeader) return json({ error: 'unauthorized' }, 401);
  const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
  });
  const {
    data: { user },
    error: authError,
  } = await userClient.auth.getUser();
  if (authError || !user) return json({ error: 'unauthorized' }, 401);

  const body = (await req.json().catch(() => null)) as { plan?: unknown; from?: unknown } | null;
  const plan = body?.plan;
  if (!isPlanId(plan)) return json({ error: 'bad_request' }, 400);
  const from = body?.from === 'mobile' ? 'mobile' : 'settings';
  const returnPage = RETURN_PAGES[from];

  const serviceClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);
  const founding = PLANS[plan].kind === 'pack' && isFoundingMember(user.created_at);
  const lookupKey = priceLookupKey(plan, founding);

  try {
    const prices = await stripe.get<StripeList<{ id: string }>>('/prices', {
      lookup_keys: [lookupKey],
      active: true,
    });
    const priceId = prices.data[0]?.id;
    if (!priceId) {
      console.error(`start-payment: no active Stripe price with lookup key ${lookupKey}`);
      return json({ error: 'payments_unavailable' }, 503);
    }

    // One customer per account. The idempotency key makes a retried create
    // return the same customer; billing_set_customer keeps the first one stored.
    let customer = typeof user.app_metadata?.stripe_customer_id === 'string'
      ? (user.app_metadata.stripe_customer_id as string)
      : '';
    if (!customer) {
      const created = await stripe.post<{ id: string }>(
        '/customers',
        { email: user.email ?? null, metadata: { user_id: user.id } },
        `fibonax-customer-${user.id}`,
      );
      const { data: kept, error: keepError } = await serviceClient.rpc('billing_set_customer', {
        p_user: user.id,
        p_customer: created.id,
      });
      if (keepError || typeof kept !== 'string') {
        console.error(`start-payment: could not keep customer for ${user.id}: ${keepError?.message}`);
        return json({ error: 'stripe_failed' }, 502);
      }
      customer = kept;
    }

    if (plan === 'pro') {
      const running = await stripe.get<StripeList<{ id: string; status: string }>>('/subscriptions', {
        customer,
        status: 'all',
        limit: 20,
      });
      const live = running.data.filter((s) => LIVE_SUBSCRIPTION_STATUSES.includes(s.status));
      if (live.length > 0) {
        if (live.every((s) => PAST_DUE_SUBSCRIPTION_STATUSES.includes(s.status))) {
          return json({ error: 'payment_past_due' }, 409);
        }
        return json({ error: 'already_subscribed' }, 409);
      }
    }

    const metadata = { user_id: user.id, plan };
    const session = await stripe.post<{ url: string }>('/checkout/sessions', {
      mode: plan === 'pro' ? 'subscription' : 'payment',
      customer,
      client_reference_id: user.id,
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      success_url: returnUrl(returnPage, { billing: 'done', plan }),
      cancel_url: returnUrl(returnPage, { billing: 'cancelled' }),
      automatic_tax: { enabled: TAX_ON },
      customer_update: TAX_ON ? { address: 'auto', name: 'auto' } : null,
      billing_address_collection: TAX_ON ? 'required' : null,
      payment_intent_data: plan === 'pro' ? null : { metadata },
      invoice_creation: plan === 'pro' ? null : { enabled: true },
      subscription_data: plan === 'pro' ? { metadata } : null,
    });
    return json({ url: session.url }, 200);
  } catch (err) {
    if (err instanceof StripeError && err.code === 'missing_key') {
      console.error('start-payment: STRIPE_SECRET_KEY is not set');
      return json({ error: 'payments_unavailable' }, 503);
    }
    console.error(`start-payment: ${plan} for ${user.id} failed: ${(err as Error).message}`);
    return json({ error: 'stripe_failed' }, 502);
  }
});
