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

Every price is in euros with `tax_behavior = inclusive`. A Founding Member is an account created by 2027-02-28 23:59:59 Italian time (`FOUNDING_DEADLINE`, same as `PRICING.deadline`); `start-payment` picks their price from `auth.users.created_at`, so no flag is stored.

The functions look prices up by lookup key, so test mode and live mode keep their own price ids and none is written in the code. **Test mode:** the four products and seven prices were made in the *Fibonax sandbox* on 2026-12-10. **Live mode:** make the same products and prices, with the same ids and lookup keys, before the first sale. The product tax code is left to the default in Stripe Tax settings: the owners confirm it with the accountant.

## The three functions

| Function | `verify_jwt` | What it does |
|---|---|---|
| `start-payment` | on | `POST { plan, from? }` → `{ url }` of a Stripe Checkout page. Founding price chosen here; one Stripe customer per account (`billing_set_customer`); a second Pro subscription is refused (409 `already_subscribed`). |
| `stripe-webhook` | **off** (Stripe sends no sign-in; every call is checked by its `Stripe-Signature`) | Credits a paid pack with `fibotoken_credit` (ref = PaymentIntent id), extends Pro on every paid invoice with `billing_extend_pro`, takes back a refunded pack's share (ref = Refund id). |
| `billing-portal` | on | `POST { from? }` → `{ url }` of the Stripe customer portal for the caller's own customer. 404 `no_customer` if they never paid. |

`from` is `settings` (back to `app.fibonax.com/settings`) or `mobile` (back to `app.fibonax.com/mobile/`, where the phone page and its sign-in live). After Checkout the page gets `?billing=done&plan=…` or `?billing=cancelled`; what it shows then is step 3.

All three talk to Stripe through `_shared/stripe.ts`, pinned to API version `2026-08-26.dahlia`.

Pro is only ever moved later (`billing_extend_pro`, `20261211120000_billing_stripe.sql`), to the end of the paid period plus 3 days (`PRO_GRACE_DAYS`) for a renewal the bank retries. A cancelled subscription is not written: Pro lapses on its own when `pro_until` passes. This keeps the month Refer a friend adds.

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

**Done on the live Supabase project 2026-12-12:** steps 1 and 2 (migration applied after its rolled-back trial; `start-payment` v1, `billing-portal` v1, `stripe-webhook` v1, `delete-account` v4). Step 3 is the owners': register the webhook in the Stripe sandbox and set the secrets. Nothing reaches a customer while `BILLING_OPEN` is off.

1. Apply `20261211120000_billing_stripe.sql` (after its rolled-back trial on live).
2. Deploy `stripe-webhook` (`verify_jwt` off), `start-payment` and `billing-portal` (`verify_jwt` on).
3. Register the webhook, set the secrets, test with card `4242 4242 4242 4242`.

Undo: remove the three functions, then `services/supabase/rollbacks/20261211120000_billing_stripe.undo.sql`.

## The screens (switched on 2026-12-17)

Settings > **Plan & billing** and the "Upgrade to Pro" words on locked features are switched on with `BILLING_OPEN` (`app/src/lib/billing.ts` and the phone's copy). See `docs/pro-features/README.md`, "Plan & billing".

`start-payment` sends the person back to `https://app.fibonax.com/settings?tab=billing&billing=done` (or `=cancelled`). `billing-portal` returns to the same tab. `delete-account` cancels a running subscription first and refuses to delete if Stripe cannot be reached.

## Going live

The live Stripe account opened in December 2026. Live: the same 4 products and 7 prices (same lookup keys), the customer portal `bpc_1UlpNWL2Z1W8yZnxgQlIuMc6`, the webhook destination `we_1UlpTOL2Z1W8yZnxJueXJhn1` (snapshot payload), and the Supabase secrets set to the live restricted key and live signing secret. One endpoint serves one mode: the sandbox destination is disabled, and a sandbox test means swapping both secrets back for its duration.

1. Live Stripe account open and verified. Make the same products and prices as in the table above, in live mode.
2. Register the live webhook endpoint, set `STRIPE_SECRET_KEY` (`sk_live_…`) and `STRIPE_WEBHOOK_SECRET`; save the live customer portal configuration (cancel at period end, invoices, card).
3. Stripe Tax registrations (EU OSS) with the accountant, then `STRIPE_TAX=on`. Turn on Smart Retries (Billing > Revenue recovery).
4. Terms of sale (14-day withdrawal waiver for digital content) and the privacy policy lines for payments (Stripe, the customer id, invoices kept for the books). Alessandro approves.
5. ~~Trial `20261211120000_billing_stripe.sql` on live, apply it, deploy the three functions and the new `delete-account`.~~ Done 2026-12-12.
6. One real Pro purchase and refund by Valentina herself.
7. ~~Set `BILLING_OPEN` to `true` (dashboard and phone) and publish `user-docs/settings/plans-and-billing.mdx`.~~ Done 2026-12-17, after the live catalogue, portal, webhook and secrets were set up and a real €9.90 Pro payment turned an account Pro through the live webhook.

**Founding Members.** The offer was extended from 2026-12-31 to **2027-02-28 23:59:59 Italian time** (Alex, 2026-12-11), because live payments are not ready: `FOUNDING_DEADLINE` here, `PRICING.deadline` and `closesFrom` on the pricing page, and the pricing text in English, Italian and Spanish moved together (`check-billing-config.js` and `check-pricing-config.js` keep them equal). `start-payment` decides it from the account's creation date. The home page's separate "free for life" offer still says December 31, 2026: it is a different promise and was left as written. If live payments slip past February 28 again, extend the same places together.

## Still open

- FiboToken Buy window: built 2026-12 (dashboard `features/settings/FiboTokenPanel.tsx` beside Your plan; phone My Account). Balance from `fibotoken_status`, packs through `start-payment`, buttons enabled from `packsFrom` (2027-01-01 Italian time) in `app/src/config/fiboTokenRate.json`. The popup shows no plan or balance and has no Buy window. The phone needs `start-payment` redeployed with `RETURN_PAGES.mobile` = `https://app.fibonax.com/mobile/` (was `fibonax.com/mobile/`, a different address from the phone page's sign-in).
- ~~Every surface calling `fibotoken_spend`.~~ Built 2026-12. `extension/shared/token-use.js` decides from the last count the device knows, queues the use and sends it in the background; the server stays the judge. One prompt is one prompt use, and the Brain text handed out with it, or in one Context insert, is one Brain use. The built-in prompts are not counted. An insert that is undone is not counted. `scripts/sync-token-use.js --check` pins every way out to asking and counting. The extension needs a Chrome Web Store release before January 1: a version without this code does not count.
- Asking people on an old extension version to update before expanding (Valentina, 2026-11-18): not built.
- Refer a friend (`20261118130000_referrals.sql`) can be applied once Pro is paid through Stripe.
