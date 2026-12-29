// stripe-webhook — Supabase Edge Function (Deno)
// Where Stripe tells Fibonax that money moved. The only place FiboTokens are
// credited for a purchase and Pro is extended for a payment.
//
// Deploy with verify_jwt OFF: Stripe sends no Supabase sign-in. Every call is
// checked here instead, by its Stripe-Signature against STRIPE_WEBHOOK_SECRET;
// anything else answers 400 and changes nothing.
//
// Events handled (register these in Stripe for this endpoint):
//   checkout.session.completed             a pack paid by card: credit its FiboTokens
//   checkout.session.async_payment_succeeded  a pack paid by a slower method
//   invoice.paid                           Pro paid for a month: extend Pro
//   refund.created, refund.updated         a pack refunded: take its share back; a full Pro refund: revoke Pro
//   charge.dispute.created                 a disputed pack: take its share back; a disputed Pro charge: revoke Pro
// Any other event answers 200 and is ignored.
//
// Rules:
// 1. Credited once. A purchase goes through fibotoken_credit keyed on the
//    PaymentIntent id, a refund on the Refund id, a dispute on the Dispute id
//    (20261118120000_fibotokens.sql), so Stripe's retries and repeated events
//    change nothing.
// 2. What a pack gives is read from billing.ts by the plan the payment page wrote,
//    never from a number in the event, and verified against the expanded Price.
// 3. Pro only moves later on paid invoices (billing_extend_pro,
//    20261211120000_billing_stripe.sql). A cancelled subscription is not written:
//    Pro lapses when pro_until passes. A full refund or dispute revokes Pro
//    immediately (billing_revoke_pro, 20261226120000_billing_revoke_pro.sql).
// 4. A failure to write or validate a paid session answers 500, so Stripe
//    alerts the owners and tries again later.
//
// Environment secrets:
//   STRIPE_WEBHOOK_SECRET   whsec_… shown by Stripe for this endpoint
//   STRIPE_SECRET_KEY       to read a subscription, invoice, charge or PaymentIntent
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   injected

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.118.0';
import {
  chargeInvoiceId,
  idOf,
  invoiceSubscription,
  metadataUserId,
  packTokens,
  proUntilFromInvoice,
  refundTokens,
  validatePaidPackSession,
  verifyStripeSignature,
} from '../_shared/billing.ts';
import { stripe } from '../_shared/stripe.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const WEBHOOK_SECRET = Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '';

const db = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

type Obj = Record<string, unknown>;
type Outcome = { status: number; note: string };

function reply({ status, note }: Outcome): Response {
  return new Response(JSON.stringify({ received: status < 300, note }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function credit(user: string, tokens: number, reason: 'purchase' | 'refund', ref: string, note: string): Promise<Outcome> {
  const { data, error } = await db.rpc('fibotoken_credit', {
    p_user: user,
    p_tokens: tokens,
    p_reason: reason,
    p_ref: ref,
    p_note: note,
  });
  if (error?.message?.includes('no such account')) {
    // The account was deleted after paying: there is no balance left to change.
    // Answering 200 stops Stripe retrying an event that can never apply.
    console.error(`stripe-webhook: ${reason} ${ref} names an account that no longer exists (${user})`);
    return { status: 200, note: 'account_gone' };
  }
  if (error) {
    console.error(`stripe-webhook: fibotoken_credit ${reason} ${ref} for ${user} failed: ${error.message}`);
    return { status: 500, note: 'credit_failed' };
  }
  return { status: 200, note: (data as { applied?: boolean } | null)?.applied ? reason : `${reason}_already_done` };
}

async function revokePro(userId: string, ref: string, reason: string): Promise<Outcome> {
  const { error } = await db.rpc('billing_revoke_pro', { p_user: userId });
  if (error?.message?.includes('no such account')) {
    console.error(`stripe-webhook: ${reason} ${ref} names an account that no longer exists (${userId})`);
    return { status: 200, note: 'account_gone' };
  }
  if (error) {
    console.error(`stripe-webhook: billing_revoke_pro ${reason} ${ref} for ${userId} failed: ${error.message}`);
    return { status: 500, note: 'pro_revoke_failed' };
  }
  return { status: 200, note: reason };
}

async function invoiceIdForPayment(charge: Obj | null, paymentIntent: string | null): Promise<string | null> {
  const legacyInvoice = chargeInvoiceId(charge);
  if (legacyInvoice) return legacyInvoice;
  if (!paymentIntent) return null;
  // Stripe 2025-03-31.basil+ (including 2026-08-26.dahlia) maps PaymentIntents to
  // Invoices through /v1/invoice_payments instead of charge.invoice.
  const list = await stripe.get<{ data?: Obj[] }>('/invoice_payments', {
    payment: { type: 'payment_intent', payment_intent: paymentIntent },
    limit: 1,
  });
  return idOf(list.data?.[0]?.invoice);
}

async function proUserFromPayment(
  chargeId: string | null,
  paymentIntent: string | null,
): Promise<{ userId: string | null; amount: number }> {
  let charge: Obj | null = null;
  let amount = 0;
  let pi = paymentIntent;
  if (!pi && chargeId) {
    charge = await stripe.get<Obj>(`/charges/${encodeURIComponent(chargeId)}`);
    amount = typeof charge.amount === 'number' ? charge.amount : 0;
    pi = idOf(charge.payment_intent);
  }
  const invoiceId = await invoiceIdForPayment(charge, pi);
  if (!invoiceId) return { userId: null, amount };
  const invoice = await stripe.get<Obj>(`/invoices/${encodeURIComponent(invoiceId)}`);
  if (amount === 0 && typeof invoice.amount_paid === 'number') amount = invoice.amount_paid;
  let { subscription, userId } = invoiceSubscription(invoice);
  if (!subscription) return { userId: null, amount };
  if (!userId) {
    const sub = await stripe.get<Obj>(`/subscriptions/${encodeURIComponent(subscription)}`);
    userId = metadataUserId(sub.metadata);
  }
  return { userId, amount };
}

async function packPaid(eventSession: Obj): Promise<Outcome> {
  const sessionId = idOf(eventSession.id);
  if (!sessionId) return { status: 200, note: 'unreadable_session' };
  // The event only says which session to look at: what is credited is read
  // from Stripe now, with line item prices expanded, so tax-inclusive EU B2B
  // reverse charge is handled safely and stale event payloads are never trusted.
  const session = await stripe.get<Obj>(`/checkout/sessions/${encodeURIComponent(sessionId)}`, {
    expand: ['line_items.data.price'],
  });
  if (session.mode !== 'payment') return { status: 200, note: 'not_a_pack' };
  if (session.payment_status !== 'paid') return { status: 200, note: 'not_paid_yet' };
  const meta = (session.metadata ?? {}) as Obj;
  const user = metadataUserId(meta);
  const tokens = packTokens(meta.plan);
  const paymentIntent = idOf(session.payment_intent);
  if (!user || tokens === 0 || !paymentIntent) {
    console.error(`stripe-webhook: paid session ${sessionId} names no account, pack or payment`);
    return { status: 500, note: 'unreadable_session' };
  }
  const valid = validatePaidPackSession(session, meta.plan);
  if (!valid.ok) {
    console.error(
      `stripe-webhook: paid session ${sessionId} (${String(meta.plan)}) failed validation: ${valid.reason}, total=${String(session.amount_total)}, currency=${String(session.currency)}`,
    );
    return { status: 500, note: valid.reason };
  }
  return credit(user, tokens, 'purchase', paymentIntent, `Stripe ${String(meta.plan)} ${sessionId}`);
}

async function proPaid(eventInvoice: Obj): Promise<Outcome> {
  const invoiceId = idOf(eventInvoice.id);
  if (!invoiceId) return { status: 200, note: 'unreadable_invoice' };
  const invoice = await stripe.get<Obj>(`/invoices/${encodeURIComponent(invoiceId)}`);
  if (invoice.status !== 'paid') return { status: 200, note: 'not_paid_yet' };
  let { subscription, userId } = invoiceSubscription(invoice);
  if (!subscription) return { status: 200, note: 'not_a_subscription' };
  if (!userId) {
    const sub = await stripe.get<Obj>(`/subscriptions/${encodeURIComponent(subscription)}`);
    userId = metadataUserId(sub.metadata);
  }
  const until = proUntilFromInvoice(invoice);
  if (!userId || !until) {
    console.error(`stripe-webhook: paid invoice ${String(invoice.id)} names no account or period`);
    return { status: 200, note: 'unreadable_invoice' };
  }
  const { error } = await db.rpc('billing_extend_pro', { p_user: userId, p_until: until.toISOString() });
  if (error?.message?.includes('no such account')) {
    console.error(`stripe-webhook: paid invoice ${invoiceId} names an account that no longer exists (${userId})`);
    return { status: 200, note: 'account_gone' };
  }
  if (error) {
    console.error(`stripe-webhook: billing_extend_pro for ${userId} failed: ${error.message}`);
    return { status: 500, note: 'pro_failed' };
  }
  return { status: 200, note: 'pro' };
}

async function handleRefund(refund: Obj): Promise<Outcome> {
  if (refund.status !== 'succeeded') return { status: 200, note: 'refund_not_final' };
  const paymentIntent = idOf(refund.payment_intent);
  const chargeId = idOf(refund.charge);
  const refundId = idOf(refund.id);
  if (!refundId) return { status: 200, note: 'unreadable_refund' };

  if (paymentIntent) {
    const intent = await stripe.get<Obj>(`/payment_intents/${encodeURIComponent(paymentIntent)}`);
    const meta = (intent.metadata ?? {}) as Obj;
    const user = metadataUserId(meta);
    const paid = typeof intent.amount_received === 'number' ? intent.amount_received : 0;
    const tokens = refundTokens(packTokens(meta.plan), Number(refund.amount), paid);
    if (user && tokens > 0) {
      return credit(user, tokens, 'refund', refundId, `Stripe refund of ${paymentIntent}`);
    }
  }

  if (chargeId || paymentIntent) {
    const { userId, amount } = await proUserFromPayment(chargeId, paymentIntent);
    if (userId && amount > 0 && Number(refund.amount) >= amount) {
      return revokePro(userId, refundId, 'pro_refunded');
    }
  }

  return { status: 200, note: 'not_handled_refund' };
}

async function handleDispute(dispute: Obj): Promise<Outcome> {
  const disputeId = idOf(dispute.id);
  const paymentIntent = idOf(dispute.payment_intent);
  const chargeId = idOf(dispute.charge);
  if (!disputeId) return { status: 200, note: 'unreadable_dispute' };

  if (paymentIntent) {
    const intent = await stripe.get<Obj>(`/payment_intents/${encodeURIComponent(paymentIntent)}`);
    const meta = (intent.metadata ?? {}) as Obj;
    const user = metadataUserId(meta);
    const paid = typeof intent.amount_received === 'number' ? intent.amount_received : 0;
    const disputed = typeof dispute.amount === 'number' ? dispute.amount : paid;
    const tokens = refundTokens(packTokens(meta.plan), disputed, paid);
    if (user && tokens > 0) {
      return credit(user, tokens, 'refund', disputeId, `Stripe dispute of ${paymentIntent}`);
    }
  }

  if (chargeId || paymentIntent) {
    const { userId } = await proUserFromPayment(chargeId, paymentIntent);
    if (userId) {
      return revokePro(userId, disputeId, 'pro_disputed');
    }
  }

  return { status: 200, note: 'not_handled_dispute' };
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return reply({ status: 405, note: 'method_not_allowed' });
  if (!WEBHOOK_SECRET) {
    console.error('stripe-webhook: STRIPE_WEBHOOK_SECRET is not set');
    return reply({ status: 500, note: 'not_set_up' });
  }

  const body = await req.text();
  const signed = await verifyStripeSignature(
    body,
    req.headers.get('Stripe-Signature'),
    WEBHOOK_SECRET,
    Math.floor(Date.now() / 1000),
  );
  if (!signed) return reply({ status: 400, note: 'bad_signature' });

  let event: { id?: string; type?: string; data?: { object?: Obj } };
  try {
    event = JSON.parse(body);
  } catch {
    return reply({ status: 400, note: 'bad_body' });
  }
  const object = event.data?.object ?? {};

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        return reply(await packPaid(object));
      case 'invoice.paid':
        return reply(await proPaid(object));
      case 'refund.created':
      case 'refund.updated':
        return reply(await handleRefund(object));
      case 'charge.dispute.created':
        return reply(await handleDispute(object));
      default:
        return reply({ status: 200, note: 'ignored' });
    }
  } catch (err) {
    console.error(`stripe-webhook: ${event.type} ${event.id} failed: ${(err as Error).message}`);
    return reply({ status: 500, note: 'failed' });
  }
});
