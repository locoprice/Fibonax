-- FREE DAILY LIMITS: 20 snippets, 15 prompts and 10 Brains.
--
-- Alessandro raised the free uses a day on 2026-12-28, from the 15, 10 and 5
-- that 20261118120000_fibotokens.sql seeded. fibotoken_spend() and
-- fibotoken_status() read this row on every call, and the extension, the
-- dashboard and the phone page show what fibotoken_status() answers, so no
-- function changes and no surface holds a copy of the numbers.
--
-- The gate scripts/check-billing-config.js holds this row to the pricing page.
-- Undo: services/supabase/rollbacks/20261228120000_free_daily_limits.undo.sql

update app.fibotoken_settings
   set free_snippets_per_day = 20,
       free_prompts_per_day  = 15,
       free_brains_per_day   = 10
 where id;
