-- Usage description (Alex, 2026-12-12).
--
-- A snippet or a prompt can carry one short note that says when and how to use
-- it ("Use as a first reply when a new lead arrives, to buy time"). It is
-- optional: a row with no note holds null, and "no note" is one value, never
-- an empty string. The editors show a switch that is off until a note exists;
-- turning it off saves null.
--
-- One column on each table. A snippet's note belongs to the row, like its
-- search keywords: each language variant keeps its own. 200 characters is a
-- sentence or two, the length the folder description already allows.
--
-- Additive: a nullable column and one new, defaulted parameter, so every
-- client live today (older dashboard, extension, phone) keeps working and
-- keeps the note a row already has.
--   * snippets: the column only. Content is saved by save_snippet_with_revision,
--     which stays as it is; the dashboard and the phone write the note beside
--     it, as the "unfinished text" switch is written. accessible_snippets()
--     returns SETOF snippets, so the extension and the phone receive the column
--     with no change to the function.
--   * prompts: save_prompt_with_version learns p_usage_description, last and
--     with a default. null keeps what the prompt has (a caller that does not
--     know the field), '' or blank takes the note away, any other text sets it.
--     A parameter is part of a function's identity: the old signature is
--     dropped first, or PostgREST would see two matches. The body is the one
--     from 20261124120000_prompt_temperature.sql with one line added.
--
-- The review guard watches name, text and bodies only, so a note never sends
-- an approved item back for review.
--
-- Apply BEFORE releasing the dashboard, the extension and the phone page: they
-- name the column in their selects, and a select naming a column that does not
-- exist fails whole.
-- Undo: services/supabase/rollbacks/20261212120000_usage_description.undo.sql

alter table public.snippets
  add column if not exists usage_description text;

alter table public.snippets
  drop constraint if exists snippets_usage_description_len;
alter table public.snippets
  add constraint snippets_usage_description_len
    check (usage_description is null or char_length(usage_description) between 1 and 200);

comment on column public.snippets.usage_description is
  'Optional short note on when and how to use the snippet. Null: no note. 1 to 200 characters.';

alter table public.prompts
  add column if not exists usage_description text;

alter table public.prompts
  drop constraint if exists prompts_usage_description_len;
alter table public.prompts
  add constraint prompts_usage_description_len
    check (usage_description is null or char_length(usage_description) between 1 and 200);

comment on column public.prompts.usage_description is
  'Optional short note on when and how to use the prompt. Null: no note. 1 to 200 characters.';

drop function if exists public.save_prompt_with_version(
  uuid, text, text, jsonb, text, text, text, text, text, text, text, boolean, text, text, text, numeric
);

create or replace function public.save_prompt_with_version(
  p_prompt_id          uuid,
  p_name               text,
  p_content            text,
  p_blocks             jsonb,
  p_shortcut           text,
  p_strategy_type      text,
  p_thinking_mode      text,
  p_preferred_model    text,
  p_complexity_level   text,
  p_intent_category    text,
  p_output_type        text,
  p_ask_user_questions boolean,
  p_folder_id          text,
  p_editor_display     text default 'unknown',
  p_edit_note          text default null,
  p_temperature        numeric default null,
  p_usage_description  text default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_next int;
begin
  if v_uid is null then
    raise exception 'save_prompt_with_version: authentication required' using errcode = '42501';
  end if;

  -- The owner, or an editor of the org folder the prompt sits in: the same
  -- guard as the prompts UPDATE policy and save_snippet_with_revision. Locked
  -- for the whole transaction, so two saves racing cannot both read the same
  -- highest version number and then collide on the unique constraint.
  perform 1 from public.prompts
   where id = p_prompt_id
     and ( user_id = v_uid
        or ( organization_id is not null
             and folder_id is not null
             and app.can_write_folder(folder_id) ) )
   for update;
  if not found then
    raise exception 'save_prompt_with_version: prompt not found' using errcode = '42501';
  end if;

  update public.prompts
     set name               = p_name,
         content            = p_content,
         blocks             = p_blocks,
         shortcut           = nullif(btrim(coalesce(p_shortcut, '')), ''),
         strategy_type      = p_strategy_type,
         thinking_mode      = p_thinking_mode,
         preferred_model    = p_preferred_model,
         complexity_level   = p_complexity_level,
         intent_category    = p_intent_category,
         output_type        = p_output_type,
         ask_user_questions = coalesce(p_ask_user_questions, false),
         folder_id          = p_folder_id,
         -- A caller that does not send it (an older dashboard, the phone before
         -- it learned the field) keeps the value the prompt has.
         temperature        = coalesce(p_temperature, temperature),
         -- Not sent (null) keeps the note; sent blank takes it away.
         usage_description  = case
                                when p_usage_description is null then usage_description
                                else nullif(btrim(p_usage_description), '')
                              end,
         updated_at         = now()
   where id = p_prompt_id;

  select coalesce(max(version_number), 0) + 1 into v_next
  from public.prompt_versions
  where prompt_id = p_prompt_id;

  -- Only the three fields a reader compares are kept: what it is called, what
  -- it says, and the blocks that produced it.
  insert into public.prompt_versions
    (prompt_id, version_number, editor_id, editor_display, name, content, blocks, edit_note)
  values
    (p_prompt_id, v_next, v_uid, coalesce(nullif(btrim(p_editor_display), ''), 'unknown'),
     p_name, coalesce(p_content, ''), p_blocks, p_edit_note);

  return v_next;
end; $$;

comment on function public.save_prompt_with_version(uuid, text, text, jsonb, text, text, text, text, text, text, text, boolean, text, text, text, numeric, text) is
  'HISTORY-001 · Updates a prompt and appends its version row in one transaction, under FOR UPDATE. SECURITY DEFINER: allows the owner or an editor of the org folder, the same guard as the prompts UPDATE policy. A null p_temperature keeps the stored value. A null p_usage_description keeps the stored note; a blank one removes it.';

revoke all on function public.save_prompt_with_version(uuid, text, text, jsonb, text, text, text, text, text, text, text, boolean, text, text, text, numeric, text) from public, anon;
grant execute on function public.save_prompt_with_version(uuid, text, text, jsonb, text, text, text, text, text, text, text, boolean, text, text, text, numeric, text) to authenticated;
