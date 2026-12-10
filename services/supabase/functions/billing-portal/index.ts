// billing-portal — Supabase Edge Function (Deno)
// Opens Stripe's customer portal for the caller: invoices, card, and Pro
// (cancel or resume). What the portal lets a person change is set in Stripe
// (Settings > Billing > Customer portal), not here.
//
//   POST { from?: 'settings' | 'mobile' }
//   → 200 { url }
//   → 401 unauthorized
//   → 404 no_customer          this account has never paid: nothing to manage
//   → 503 payments_unavailable STRIPE_SECRET_KEY not set
//   → 502 stripe_failed        Stripe refused; the reason is in the log
//
// The customer is the caller's own, read from app_metadata.stripe_customer_id,
// which only the service role writes (billing_set_customer). The body cannot
// name another one.
//
// Environment secrets:
//   STRIPE_SECRET_KEY                    set by the owners
//   SUPABASE_URL, SUPABASE_ANON_KEY      injected

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.118.0';
import { stripe, StripeError } from '../_shared/stripe.ts';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';

const RETURN_PAGES = {
  settings: 'https://app.fibonax.com/settings',
  mobile: 'https://fibonax.com/mobile/',
} as const;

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

  const customer = user.app_metadata?.stripe_customer_id;
  if (typeof customer !== 'string' || !customer) return json({ error: 'no_customer' }, 404);

  const body = (await req.json().catch(() => null)) as { from?: unknown } | null;
  const returnPage = RETURN_PAGES[body?.from === 'mobile' ? 'mobile' : 'settings'];

  try {
    const session = await stripe.post<{ url: string }>('/billing_portal/sessions', {
      customer,
      return_url: returnPage,
    });
    return json({ url: session.url }, 200);
  } catch (err) {
    if (err instanceof StripeError && err.code === 'missing_key') {
      console.error('billing-portal: STRIPE_SECRET_KEY is not set');
      return json({ error: 'payments_unavailable' }, 503);
    }
    console.error(`billing-portal: for ${user.id} failed: ${(err as Error).message}`);
    return json({ error: 'stripe_failed' }, 502);
  }
});
