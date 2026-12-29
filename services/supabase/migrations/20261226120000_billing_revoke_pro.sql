-- FiboTokens · revoke Pro on full refund or card dispute.
--
-- billing_revoke_pro(user)
--   Ends Pro access immediately while keeping plan = 'pro' and
--   stripe_customer_id intact: pro_until is moved to now() (UTC ISO-8601), so
--   is_pro() immediately returns false and the dashboard reads the account as
--   lapsed ("Your Pro plan ended on <today>"). Normal cancel-at-period-end is
--   never sent here, so Refer a friend bonus months stay untouched.
--
-- Service role only: nobody can revoke another account from the API.
-- Additive: no existing table, policy or function is touched.
-- Undo: services/supabase/rollbacks/20261226120000_billing_revoke_pro.undo.sql

create or replace function public.billing_revoke_pro(p_user uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_meta jsonb;
  v_current timestamptz;
  v_now timestamptz := now();
begin
  if p_user is null then
    raise exception 'billing_revoke_pro: bad request' using errcode = '22023';
  end if;

  select coalesce(u.raw_app_meta_data, '{}'::jsonb) into v_meta
    from auth.users u where u.id = p_user for update;
  if not found then
    raise exception 'billing_revoke_pro: no such account' using errcode = '22023';
  end if;

  if v_meta->>'plan' is distinct from 'pro' then
    return null;
  end if;

  begin
    v_current := (v_meta->>'pro_until')::timestamptz;
  exception when others then
    v_current := null;
  end;

  if v_current is not null and isfinite(v_current) and v_current > v_now then
    update auth.users
       set raw_app_meta_data = v_meta || jsonb_build_object(
             'plan', 'pro',
             'pro_until', to_char(v_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
     where id = p_user;
    return v_now;
  end if;

  return v_current;
end;
$$;

revoke all on function public.billing_revoke_pro(uuid) from public, anon, authenticated;
grant execute on function public.billing_revoke_pro(uuid) to service_role;
