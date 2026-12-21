-- =============================================================================
-- PawPing v5 Audit Hardening:
-- 1. Fix group_members_select RLS so Realtime delivers a kicked/unpaired user's
--    own DELETE WAL event immediately (old.user_id = (select auth.uid())).
-- 2. Wrap auth.uid() in (select auth.uid()) across all 14 RLS policies to
--    eliminate per-row initplan re-evaluation overhead.
-- 3. Add covering indexes on the 9 unindexed foreign keys flagged by Supabase.
-- =============================================================================

-- profiles
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.shares_group_with(id));

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = (select auth.uid()));

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- group_members (user_id = (select auth.uid()) enables Realtime DELETE delivery on kick/unpair)
drop policy if exists group_members_select on public.group_members;
create policy group_members_select on public.group_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_group_member(group_id));

drop policy if exists group_members_delete_self on public.group_members;
create policy group_members_delete_self on public.group_members for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists group_members_update_self on public.group_members;
create policy group_members_update_self on public.group_members
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- locations
drop policy if exists locations_insert on public.locations;
create policy locations_insert on public.locations for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_group_member(group_id));

drop policy if exists locations_update on public.locations;
create policy locations_update on public.locations for update to authenticated
  using (user_id = (select auth.uid()) and public.is_group_member(group_id))
  with check (user_id = (select auth.uid()) and public.is_group_member(group_id));

drop policy if exists locations_delete on public.locations;
create policy locations_delete on public.locations for delete to authenticated
  using (user_id = (select auth.uid()));

-- statuses
drop policy if exists statuses_insert on public.statuses;
create policy statuses_insert on public.statuses for insert to authenticated
  with check (user_id = (select auth.uid()) and public.is_group_member(group_id));

drop policy if exists statuses_update on public.statuses;
create policy statuses_update on public.statuses for update to authenticated
  using (user_id = (select auth.uid()) and public.is_group_member(group_id))
  with check (user_id = (select auth.uid()) and public.is_group_member(group_id));

drop policy if exists statuses_delete on public.statuses;
create policy statuses_delete on public.statuses for delete to authenticated
  using (user_id = (select auth.uid()));

-- buzzes
drop policy if exists buzzes_insert on public.buzzes;
create policy buzzes_insert on public.buzzes for insert to authenticated
  with check (
    from_user_id = (select auth.uid())
    and public.is_group_member(group_id)
    and not (from_user_id = any (to_user_ids))
    and public.all_in_group(group_id, to_user_ids)
    and push_sent_at is null
  );

-- places
drop policy if exists places_insert on public.places;
create policy places_insert on public.places for insert to authenticated
  with check (created_by = (select auth.uid()) and public.is_group_member(group_id));

-- place_events
drop policy if exists place_events_insert on public.place_events;
create policy place_events_insert on public.place_events for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and public.is_group_member(group_id)
    and exists (select 1 from public.places p where p.id = place_id and p.group_id = place_events.group_id)
  );

-- Covering indexes for foreign keys
create index if not exists buzzes_from_user_idx       on public.buzzes (from_user_id);
create index if not exists groups_created_by_idx      on public.groups (created_by);
create index if not exists invite_codes_created_idx   on public.invite_codes (created_by);
create index if not exists invite_codes_used_by_idx   on public.invite_codes (used_by);
create index if not exists locations_user_idx         on public.locations (user_id);
create index if not exists place_events_place_idx     on public.place_events (place_id);
create index if not exists place_events_user_idx      on public.place_events (user_id);
create index if not exists places_created_by_idx      on public.places (created_by);
create index if not exists statuses_user_idx          on public.statuses (user_id);
