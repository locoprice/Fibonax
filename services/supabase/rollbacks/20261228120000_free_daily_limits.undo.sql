-- Undo of 20261228120000_free_daily_limits.sql: back to the limits that
-- 20261118120000_fibotokens.sql seeded.
update app.fibotoken_settings
   set free_snippets_per_day = 15,
       free_prompts_per_day  = 10,
       free_brains_per_day   = 5
 where id;
