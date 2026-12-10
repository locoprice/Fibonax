-- TEAM-ICON-001 · Fibonax
-- Date: 2026-12-10
--
-- The team icon in the square beside the team name on the Team page. One
-- value per organization, chosen by a team admin, seen by every member.
--
-- organizations.icon holds either the key of a ready-made icon (for example
-- 'marketing', drawn from /team-icons/<key>.webp by the dashboard) or the
-- public URL of an uploaded image in the `team-covers` bucket, under the
-- team's own folder ({org_id}/icon-<ts>.<ext>). NULL = no team icon, and the
-- square keeps showing what it showed before.
--
-- No new policy: `org_update` is already admin-only and `org_select` lets every
-- member read, the way the cover works. The `team-covers` storage policies
-- already let a team's admins write under that team's folder.
--
-- Additive: no existing row changes, and every team starts with no icon.
--
-- Undo: services/supabase/rollbacks/20261210120000_team_icon.undo.sql

begin;

alter table public.organizations
  add column if not exists icon text;

comment on column public.organizations.icon is
  'Team icon on the Team page: a ready-made icon key or the https URL of an uploaded image. Set by a team admin.';

commit;
