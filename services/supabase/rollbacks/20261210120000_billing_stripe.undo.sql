-- Undo 20261210120000_billing_stripe.sql.
-- Remove the create-checkout and stripe-webhook functions first: they call these.
-- The keys already written to app_metadata (stripe_customer_id, plan, pro_until)
-- stay; Pro still lapses on its own when pro_until passes.

drop function if exists public.billing_extend_pro(uuid, timestamptz);
drop function if exists public.billing_set_customer(uuid, text);
