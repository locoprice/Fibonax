-- Undo for 20261210120000_team_icon.sql.
--
-- Drops the team icon. Uploaded icon images stay in the `team-covers` bucket
-- until removed by hand; nothing else reads them.

begin;

alter table public.organizations drop column if exists icon;

commit;
