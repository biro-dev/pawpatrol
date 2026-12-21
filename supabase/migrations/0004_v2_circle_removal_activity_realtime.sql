-- =============================================================================
-- PawPing v2: Circle member removal RPC, expanded live activity states,
-- creator transfer on circle leave, and Realtime publication on profiles.
-- =============================================================================

-- 1. Expand locations.movement_state to support rich live activity indicators
--    (keeps 'stationary' for full backward compatibility with older APKs).
alter table public.locations drop constraint if exists locations_movement_state_check;
alter table public.locations add constraint locations_movement_state_check
  check (movement_state in (
    'stationary', 'walking', 'running', 'driving', 'sleeping', 'using_phone', 'gaming'
  ));

-- 2. Creator-only RPC to remove another member from a Friend Circle.
create or replace function public.remove_circle_member(
  p_group_id uuid,
  p_target_user_id uuid
)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups;
begin
  if v_uid is null then
    raise exception 'not_authenticated';
  end if;

  select * into v_group from public.groups where id = p_group_id for update;
  if not found or v_group.type <> 'circle' then
    raise exception 'not_a_member';
  end if;

  if v_group.created_by is distinct from v_uid or not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception 'not_group_creator';
  end if;

  if p_target_user_id = v_uid then
    raise exception 'cannot_remove_self';
  end if;

  if not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = p_target_user_id
  ) then
    raise exception 'member_not_found';
  end if;

  delete from public.locations where group_id = p_group_id and user_id = p_target_user_id;
  delete from public.statuses  where group_id = p_group_id and user_id = p_target_user_id;
  delete from public.group_members where group_id = p_group_id and user_id = p_target_user_id;
end;
$$;

revoke all on function public.remove_circle_member(uuid, uuid) from public, anon;
grant execute on function public.remove_circle_member(uuid, uuid) to authenticated;

-- 3. Enhance leave_group: if a circle creator leaves while members remain,
--    transfer created_by to the earliest-joined remaining member.
create or replace function public.leave_group(p_group_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups;
  v_next_owner uuid;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_group from public.groups where id = p_group_id for update;
  if not found or not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception 'not_a_member';
  end if;

  if v_group.type = 'partner' then
    delete from public.groups where id = p_group_id;
  else
    delete from public.locations where group_id = p_group_id and user_id = v_uid;
    delete from public.statuses  where group_id = p_group_id and user_id = v_uid;
    delete from public.group_members where group_id = p_group_id and user_id = v_uid;

    select user_id into v_next_owner
    from public.group_members
    where group_id = p_group_id
    order by joined_at asc
    limit 1;

    if v_next_owner is null then
      delete from public.groups where id = p_group_id;
    elsif v_group.created_by = v_uid then
      update public.groups set created_by = v_next_owner where id = p_group_id;
    end if;
  end if;
end;
$$;

-- 4. Enable Realtime on profiles so avatar/color/name updates sync live across devices.
alter table public.profiles replica identity full;
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles'
  ) then
    alter publication supabase_realtime add table public.profiles;
  end if;
end $$;
