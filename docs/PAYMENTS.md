# Payments: Stripe (FiboTokens step 2)

How Fibonax takes money for FiboToken packs and Pro. Live on `develop` and Supabase project `eyowustlbqujaimaxggt` (see **Going live** below).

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

The functions look prices up by lookup key, so test mode and live mode keep their own price ids and none is written in the code. **Test mode:** the four products and seven prices were made in the *Fibonax sandbox* on 2026-12-10. **Live mode:** the same products and prices exist with the same ids and lookup keys. The product tax code is left to the default in Stripe Tax settings: the owners confirm it with the accountant.

## The three functions

| Function | `verify_jwt` | What it does |
|---|---|---|
| `start-payment` | on | `POST { plan, from? }` → `{ url }` of a Stripe Checkout page. Founding price chosen here; one Stripe customer per account (`billing_set_customer`); a second Pro subscription is refused (409 `payment_past_due` when every live subscription is `past_due`/`unpaid`, else 409 `already_subscribed`). |
| `stripe-webhook` | **off** (Stripe sends no sign-in; every call is checked by its `Stripe-Signature`) | Credits a paid pack with `fibotoken_credit` (ref = PaymentIntent id) after retrieving the session with `expand: ['line_items.data.price']` and validating currency, line item count, quantity, lookup key, unit amount and `0 < amount_total <= unit_amount` (safe for EU B2B reverse charge; returns HTTP `500` on validation or unreadable failures so Stripe alerts and retries). Extends Pro on every paid invoice with `billing_extend_pro`. Handles `refund.created`/`refund.updated` (takes back a refunded pack's share; revokes Pro on a full Pro refund) and `charge.dispute.created` (debits disputed pack tokens or revokes Pro). Resolves invoice payments via `GET /v1/invoice_payments` (Stripe `2026-08-26.dahlia` removed `charge.invoice`), falling back to `GET /charges/{id}` only if a PaymentIntent is absent. |
| `billing-portal` | on | `POST { from? }` → `{ url }` of the Stripe customer portal for the caller's own customer. 404 `no_customer` if they never paid. |

`from` is `settings` (back to `app.fibonax.com/settings?tab=billing`) or `mobile` (back to `app.fibonax.com/mobile/`, where the phone page and its sign-in live). After Checkout the page gets `?billing=done&plan=…` or `?billing=cancelled`; the dashboard and phone both poll for Pro activation or pack balance increase on return.

All three talk to Stripe through `_shared/stripe.ts`, pinned to API version `2026-08-26.dahlia`.

Pro is only ever moved later (`billing_extend_pro`, `20261211120000_billing_stripe.sql`), to the end of the paid period plus 3 days (`PRO_GRACE_DAYS`) for a renewal the bank retries. A cancelled subscription is not written: Pro lapses on its own when `pro_until` passes, keeping any month Refer a friend adds. Full Pro refunds and card disputes call `billing_revoke_pro` (`20261226120000_billing_revoke_pro.sql`), setting `pro_until` to `now()` immediately while keeping `plan = 'pro'` and `stripe_customer_id`.

## Secrets (owners only, never in the repository or the chat)

Supabase > Edge Functions > Secrets:

- `STRIPE_SECRET_KEY`: `sk_test_…` in test mode, `sk_live_…` (or restricted key `rk_live_…`) at launch.
- `STRIPE_WEBHOOK_SECRET`: the `whsec_…` Stripe shows for the endpoint below.
- `STRIPE_TAX`: `on` once Stripe Tax is registered (EU OSS). Until then Checkout calculates no tax.

## Set up in Stripe (each mode)

1. Products and prices as in the table (all active, EUR, `tax_behavior = inclusive`).
2. Webhook endpoint: `https://<project-ref>.supabase.co/functions/v1/stripe-webhook`, events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `invoice.paid`, `refund.created`, `refund.updated`, `charge.dispute.created`. Copy its signing secret into `STRIPE_WEBHOOK_SECRET`.
3. Restricted API key permissions (if using `rk_live_…`): **Prices** (read), **Customers** (write), **Checkout Sessions** (read/write), **Subscriptions** (read/write), **Invoices** (read, which covers `/v1/invoice_payments`), **PaymentIntents** (read), **Billing Portal** (write). **Charges** (read) is only needed as a fallback if a refund or dispute ever arrives without a `payment_intent`.
4. Settings > Billing > Customer portal: switch on invoice history, payment method update and cancel at period end, then **Save** (the portal answers an error until a configuration is saved).
5. Stripe Tax: registrations and the default product tax code, then `STRIPE_TAX=on`.

## Order of deploy

**Done on the live Supabase project (`eyowustlbqujaimaxggt`):**
- 2026-12-12: `20261211120000_billing_stripe.sql` applied; `start-payment` v1, `billing-portal` v1, `stripe-webhook` v1, `delete-account` v4 deployed.
- 2026-12-26: `20261226120000_billing_revoke_pro.sql` trialled in a rolled-back block and applied (undo: `services/supabase/rollbacks/20261226120000_billing_revoke_pro.undo.sql`); `start-payment` v7, `stripe-webhook` v7 (`verify_jwt` off), `billing-portal` v6 (`RETURN_PAGES.mobile` = `https://app.fibonax.com/mobile/`), `delete-account` v9 deployed.

1. Apply `20261211120000_billing_stripe.sql` and `20261226120000_billing_revoke_pro.sql` (after rolled-back trials on live).
2. Deploy `stripe-webhook` (`verify_jwt` off), `start-payment`, `billing-portal` and `delete-account` (`verify_jwt` on).
3. Register the webhook events, set the secrets, verify with a live purchase and refund.

Undo: remove the functions, then run `20261226120000_billing_revoke_pro.undo.sql` and `20261211120000_billing_stripe.undo.sql`.

## The screens (switched on 2026-12-17)

Settings > **Plan & billing**, the phone's **My Account** (Upgrade to Pro, Manage billing when a Stripe customer exists, balance and packs), and the "Upgrade to Pro" words on locked features are switched on with `BILLING_OPEN` (`app/src/lib/billing.ts` and the phone's copy). See `docs/pro-features/README.md`, "Plan & billing".

`start-payment` sends the person back to `https://app.fibonax.com/settings?tab=billing&billing=done` (or `=cancelled`), or `https://app.fibonax.com/mobile/?billing=…`. `billing-portal` returns to the same page. `delete-account` cancels a running subscription first and refuses to delete if Stripe cannot be reached. The dashboard hides **Manage billing** when `stripe_customer_id` is absent (for example, manual/complimentary Pro accounts).

## Going live

The live Stripe account opened in December 2026. Live: the same 4 products and 7 prices (same lookup keys), the customer portal `bpc_1UlpNWL2Z1W8yZnxgQlIuMc6`, the webhook destination `we_1UlpTOL2Z1W8yZnxJueXJhn1` (snapshot payload), and the Supabase secrets set to the live restricted key and live signing secret. One endpoint serves one mode: the sandbox destination is disabled, and a sandbox test means swapping both secrets back for its duration.

1. Live Stripe account open and verified. Make the same products and prices as in the table above, in live mode (confirm all 7 prices are active, EUR, `tax_behavior = inclusive`).
2. Register the live webhook endpoint (add `charge.dispute.created`), verify restricted key permissions (`Invoices: read` covers `/v1/invoice_payments`), save the live customer portal configuration (cancel at period end, invoices, card).
3. Stripe Tax registrations (EU OSS) with the accountant, then `STRIPE_TAX=on`. Turn on Smart Retries (Billing > Revenue recovery).
4. Terms of sale (14-day withdrawal waiver for digital content) and the privacy policy lines for payments (Stripe, the customer id, invoices kept for the books). Alessandro approves.
5. ~~Trial `20261211120000_billing_stripe.sql` on live, apply it, deploy the three functions and the new `delete-account`.~~ Done 2026-12-12 (hardened 2026-12-26 with `20261226120000_billing_revoke_pro.sql`, `start-payment` v7, `stripe-webhook` v7, `billing-portal` v6, `delete-account` v9).
6. One real €20 Founding `pack25` purchase and refund test plus one Pro refund check by Valentina before January 1, 2027.
7. ~~Set `BILLING_OPEN` to `true` (dashboard and phone) and publish `user-docs/settings/plans-and-billing.mdx`.~~ Done 2026-12-17, after the live catalogue, portal, webhook and secrets were set up and a real €9.90 Pro payment turned an account Pro through the live webhook.

**Founding Members.** The offer was extended from 2026-12-31 to **2027-02-28 23:59:59 Italian time** (Alex, 2026-12-11), because live payments are not ready: `FOUNDING_DEADLINE` here, `PRICING.deadline` and `closesFrom` on the pricing page, and the pricing text in English, Italian and Spanish moved together (`check-billing-config.js` and `check-pricing-config.js` keep them equal). `start-payment` decides it from the account's creation date. The home page's separate "free for life" offer (December 31, 2026) was folded into this one on 2026-12-21 (Alessandro): "free for life" means the free daily allowance, which every Founding Member keeps, so the home page now counts down to the same February 28, 2027 and its countdown (`prompt-access-countdown` in `app/public/landing/index.html`) is one more place to move. If live payments slip past February 28 again, extend the same places together.

## Still open

- ~~Phone `RETURN_PAGES.mobile` redeploy and Pro/Manage billing in My Account.~~ Done 2026-12-26 (`start-payment` v7, `billing-portal` v6, phone My Account buttons). The popup shows no plan or balance and has no Buy window.
- Add `charge.dispute.created` to webhook `we_1UlpTOL2Z1W8yZnxJueXJhn1` in Stripe Dashboard, and confirm restricted key permissions and live price settings.
- ~~Every surface calling `fibotoken_spend`.~~ Built 2026-12. `extension/shared/token-use.js` decides from the last count the device knows, queues the use and sends it in the background; the server stays the judge. One prompt is one prompt use, and the Brain text handed out with it, or in one Context insert, is one Brain use. The built-in prompts are not counted. An insert that is undone is not counted. `scripts/sync-token-use.js --check` pins every way out to asking and counting. Promote `develop` → `main` and upload the new Chrome extension zip to the Chrome Web Store immediately before January 1, 2027: a version without this code does not count.
- Asking people on an old extension version to update before expanding (Valentina, 2026-11-18): not built.
- Refer a friend (`20261118130000_referrals.sql`) can be applied once Pro is paid through Stripe.
- Email the 54 existing users before January 1, 2027 to explain the daily free allowance, FiboTokens and Pro.
