-- FiboTokens · step 2 of the system: payments through Stripe.
--
-- Two small writers for the payment functions (create-checkout and
-- stripe-webhook), both service role only. FiboTokens themselves are credited
-- through fibotoken_credit (20261118120000_fibotokens.sql), keyed on the
-- payment id, so this file touches no balance.
--
-- billing_set_customer(user, customer)
--   Keeps the person's Stripe customer id in app_metadata.stripe_customer_id,
--   the first one only: when two checkouts race, both read back the one that
--   was kept, so a person has one customer and one billing portal.
--
-- billing_extend_pro(user, until)
--   Makes the account Pro until `until`, the way is_pro() reads it
--   (20261028150000_pro_plan.sql): app_metadata.plan = 'pro' and pro_until.
--   It only ever moves pro_until later, never earlier. Two webhook deliveries
--   in any order land on the latest date, and a month already added by hand or
--   by Refer a friend (20261118130000_referrals.sql, docs/pro-features) is
--   never taken back by a renewal. A cancelled subscription is not written at
--   all: Pro lapses on its own when pro_until passes.
--
-- Both write one row of auth.users under a row lock, so concurrent calls do not
-- lose each other's keys. Neither is reachable by a signed-in person: nobody can
-- make themselves Pro.
--
-- Additive: no existing table, policy or function is touched.
-- Undo: services/supabase/rollbacks/20261210120000_billing_stripe.undo.sql

create or replace function public.billing_set_customer(p_user uuid, p_customer text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb;
  v_current text;
begin
  if p_user is null or p_customer is null or p_customer !~ '^cus_[A-Za-z0-9]{1,250}$' then
    raise exception 'billing_set_customer: bad request' using errcode = '22023';
  end if;

  select coalesce(u.raw_app_meta_data, '{}'::jsonb) into v_meta
    from auth.users u where u.id = p_user for update;
  if not found then
    raise exception 'billing_set_customer: no such account' using errcode = '22023';
  end if;

  v_current := v_meta->>'stripe_customer_id';
  if v_current is not null and v_current <> '' then
    return v_current;
  end if;

  update auth.users
     set raw_app_meta_data = v_meta || jsonb_build_object('stripe_customer_id', p_customer)
   where id = p_user;
  return p_customer;
end;
$$;

revoke all on function public.billing_set_customer(uuid, text) from public, anon, authenticated;
grant execute on function public.billing_set_customer(uuid, text) to service_role;

create or replace function public.billing_extend_pro(p_user uuid, p_until timestamptz)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb;
  v_current timestamptz;
  v_until timestamptz;
begin
  if p_user is null or p_until is null or not isfinite(p_until) then
    raise exception 'billing_extend_pro: bad request' using errcode = '22023';
  end if;

  select coalesce(u.raw_app_meta_data, '{}'::jsonb) into v_meta
    from auth.users u where u.id = p_user for update;
  if not found then
    raise exception 'billing_extend_pro: no such account' using errcode = '22023';
  end if;

  -- An unreadable or endless stored date counts as none: the paid date wins.
  begin
    v_current := (v_meta->>'pro_until')::timestamptz;
  exception when others then
    v_current := null;
  end;
  if v_current is not null and not isfinite(v_current) then
    v_current := null;
  end if;

  v_until := greatest(coalesce(v_current, p_until), p_until);

  if v_meta->>'plan' is distinct from 'pro' or v_current is distinct from v_until then
    update auth.users
       set raw_app_meta_data = v_meta || jsonb_build_object(
             'plan', 'pro',
             'pro_until', to_char(v_until at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
     where id = p_user;
  end if;
  return v_until;
end;
$$;

revoke all on function public.billing_extend_pro(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.billing_extend_pro(uuid, timestamptz) to service_role;
