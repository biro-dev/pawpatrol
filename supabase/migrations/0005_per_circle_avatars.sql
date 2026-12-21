-- =============================================================================
-- PawPing v3: Per-circle animal avatars on group_members so each Friend Circle
-- has its own distinct floating mascot widget and synced map pin.
-- =============================================================================

alter table public.group_members
  add column if not exists avatar_animal text
    check (
      avatar_animal is null
      or avatar_animal in ('bunny','cat','shiba','bear','duck','frog','fox','panda','cow','dragon')
    ),
  add column if not exists avatar_color text;

-- Allow members to update ONLY their own per-circle avatar columns.
drop policy if exists group_members_update_self on public.group_members;
create policy group_members_update_self on public.group_members
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

revoke update on public.group_members from authenticated, anon;
grant update (avatar_animal, avatar_color) on public.group_members to authenticated;
