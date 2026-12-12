// stripe.ts · the one way the payment functions talk to Stripe.
//
// Plain fetch against the REST API, pinned to STRIPE_API_VERSION, with the
// secret key from the function secrets. No SDK: the three functions need a
// handful of calls, and the webhook signature is checked in billing.ts.
//
// Environment secret: STRIPE_SECRET_KEY (sk_test_… in test mode, sk_live_… live).
// Set it in Supabase > Edge Functions > Secrets; never in the repository.

import { formEncode, STRIPE_API_VERSION } from './billing.ts';

const STRIPE_API = 'https://api.stripe.com/v1';

export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | null,
    message: string,
  ) {
    super(message);
  }
}

function secretKey(): string {
  const key = Deno.env.get('STRIPE_SECRET_KEY') ?? '';
  if (!key) throw new StripeError(0, 'missing_key', 'STRIPE_SECRET_KEY is not set');
  return key;
}

async function call<T>(
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  params: Parameters<typeof formEncode>[0] = {},
  idempotencyKey?: string,
): Promise<T> {
  const query = formEncode(params);
  const headers: Record<string, string> = {
    Authorization: `Bearer ${secretKey()}`,
    'Stripe-Version': STRIPE_API_VERSION,
  };
  let url = `${STRIPE_API}${path}`;
  let body: string | undefined;
  if (method === 'GET' || method === 'DELETE') {
    if (query) url += `?${query}`;
  } else {
    headers['Content-Type'] = 'application/x-www-form-urlencoded';
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    body = query;
  }
  const res = await fetch(url, { method, headers, body });
  const data = (await res.json().catch(() => null)) as
    | { error?: { code?: string; type?: string; message?: string } }
    | null;
  if (!res.ok) {
    const error = data?.error;
    throw new StripeError(
      res.status,
      error?.code ?? error?.type ?? null,
      `Stripe ${method} ${path} answered ${res.status}: ${error?.message ?? 'no message'}`,
    );
  }
  return data as T;
}

export const stripe = {
  get: <T>(path: string, params?: Parameters<typeof formEncode>[0]) => call<T>('GET', path, params),
  delete: <T>(path: string, params?: Parameters<typeof formEncode>[0]) => call<T>('DELETE', path, params),
  post: <T>(path: string, params?: Parameters<typeof formEncode>[0], idempotencyKey?: string) =>
    call<T>('POST', path, params, idempotencyKey),
};
