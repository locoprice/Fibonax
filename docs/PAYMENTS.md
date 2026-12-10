# Payments: Stripe (FiboTokens step 2)

How Fibonax takes money for FiboToken packs and Pro. Built on `payment-feature`; nothing here is live until Valentina ships it.

Decided (Valentina, 2026-11-18): Stripe Checkout, the Stripe customer portal, Stripe Tax. Every price includes VAT.

## What is sold

The numbers come from `PRICING` in `scripts/templates/pricing.html`. `PLANS` in `services/supabase/functions/_shared/billing.ts` repeats them for the functions, and `node scripts/check-billing-config.js` (CI) fails when they drift.

| Plan id | Stripe product | Lookup key | Price | Founding Member price (lookup key `…_founding`) | Gives |
|---|---|---|---|---|---|
| `pack25` | `fibotoken_pack25` | `fibotoken_pack25` | €25 | €20 | 2,500 FiboTokens |
| `pack50` | `fibotoken_pack50` | `fibotoken_pack50` | €50 | €40 | 5,250 FiboTokens |
| `pack100` | `fibotoken_pack100` | `fibotoken_pack100` | €100 | €80 | 11,000 FiboTokens |
| `pro` | `fibonax_pro` | `fibonax_pro_monthly` | €9.90 a month | none | Pro (`is_pro()`) |

Every price is in euros with `tax_behavior = inclusive`. A Founding Member is an account created by 2026-12-31 23:59:59 Italian time (`FOUNDING_DEADLINE`, same as `PRICING.deadline`); `create-checkout` picks their price from `auth.users.created_at`, so no flag is stored.

The functions look prices up by lookup key, so test mode and live mode keep their own price ids and none is written in the code. **Test mode:** the four products and seven prices were made in the *Fibonax sandbox* on 2026-12-10. **Live mode:** make the same products and prices, with the same ids and lookup keys, before the first sale. The product tax code is left to the default in Stripe Tax settings: the owners confirm it with the accountant.

## The three functions

| Function | `verify_jwt` | What it does |
|---|---|---|
| `create-checkout` | on | `POST { plan, from? }` → `{ url }` of a Stripe Checkout page. Founding price chosen here; one Stripe customer per account (`billing_set_customer`); a second Pro subscription is refused (409 `already_subscribed`). |
| `stripe-webhook` | **off** (Stripe sends no sign-in; every call is checked by its `Stripe-Signature`) | Credits a paid pack with `fibotoken_credit` (ref = PaymentIntent id), extends Pro on every paid invoice with `billing_extend_pro`, takes back a refunded pack's share (ref = Refund id). |
| `billing-portal` | on | `POST { from? }` → `{ url }` of the Stripe customer portal for the caller's own customer. 404 `no_customer` if they never paid. |

`from` is `settings` (back to `app.fibonax.com/settings`) or `mobile` (back to `fibonax.com/mobile/`). After Checkout the page gets `?billing=done&plan=…` or `?billing=cancelled`; what it shows then is step 3.

All three talk to Stripe through `_shared/stripe.ts`, pinned to API version `2026-08-26.dahlia`.

Pro is only ever moved later (`billing_extend_pro`, `20261210120000_billing_stripe.sql`), to the end of the paid period plus 3 days (`PRO_GRACE_DAYS`) for a renewal the bank retries. A cancelled subscription is not written: Pro lapses on its own when `pro_until` passes. This keeps the month Refer a friend adds.

## Secrets (owners only, never in the repository or the chat)

Supabase > Edge Functions > Secrets:

- `STRIPE_SECRET_KEY`: `sk_test_…` in test mode, `sk_live_…` at launch.
- `STRIPE_WEBHOOK_SECRET`: the `whsec_…` Stripe shows for the endpoint below.
- `STRIPE_TAX`: `on` once Stripe Tax is registered (EU OSS). Until then Checkout calculates no tax.

## Set up in Stripe (each mode)

1. Products and prices as in the table.
2. Webhook endpoint: `https://<project-ref>.supabase.co/functions/v1/stripe-webhook`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `refund.created`, `refund.updated`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
3. Settings > Billing > Customer portal: switch on invoice history, payment method update and cancel at period end, then **Save** (the portal answers an error until a configuration is saved).
4. Stripe Tax: registrations and the default product tax code, then `STRIPE_TAX=on`.

## Order of deploy

1. Apply `20261210120000_billing_stripe.sql` (after its rolled-back trial on live).
2. Deploy `stripe-webhook` (`verify_jwt` off), `create-checkout` and `billing-portal` (`verify_jwt` on).
3. Register the webhook, set the secrets, test with card `4242 4242 4242 4242`.

Undo: remove the three functions, then `services/supabase/rollbacks/20261210120000_billing_stripe.undo.sql`.

## Still open

- Step 3: the Balance card and Buy window (dashboard, popup, phone) that call `create-checkout` and `billing-portal`, and every surface calling `fibotoken_spend`.
- Delete account (`delete-account`) does not cancel a running Stripe subscription yet: add it before launch.
- Refer a friend (`20261118130000_referrals.sql`) can be applied once Pro is paid through Stripe.
