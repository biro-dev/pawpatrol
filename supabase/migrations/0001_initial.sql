-- =============================================================================
-- PawPing — initial schema
-- Profiles, groups (partner / friend circle), invites, live locations, statuses,
-- buzzes, saved places + place events. Strict RLS everywhere, atomic RPCs for
-- creating / joining groups, Realtime publication.
--
-- Error codes raised by RPCs (message text, SQLSTATE P0001):
--   not_authenticated, invalid_group_type, invalid_code, code_expired,
--   code_used, group_full, already_paired, already_member, not_a_member,
--   code_generation_failed
-- =============================================================================

-- -----------------------------------------------------------------------------
-- profiles
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id                         uuid primary key references auth.users (id) on delete cascade,
  display_name               text not null default 'Friend'
                               check (char_length(display_name) between 1 and 40),
  partner_animal             text not null default 'bunny'
                               check (partner_animal in ('bunny','cat','shiba','bear','duck','frog','fox','panda')),
  partner_color              text not null default '#FF9EBB',
  friend_animal              text not null default 'cat'
                               check (friend_animal in ('bunny','cat','shiba','bear','duck','frog','fox','panda')),
  friend_color               text not null default '#7ED9C3',
  floating_partner_enabled   boolean not null default true,
  floating_friends_enabled   boolean not null default true,
  push_token                 text,
  share_with_partner         boolean not null default true,
  share_with_friends         boolean not null default true,
  distance_unit              text not null default 'km' check (distance_unit in ('km','mi')),
  created_at                 timestamptz not null default now(),
  -- Partner and Friend Circle avatars must be visually distinct.
  constraint profiles_distinct_animals check (partner_animal <> friend_animal)
);

-- -----------------------------------------------------------------------------
-- groups / group_members / invite_codes
-- -----------------------------------------------------------------------------
create table if not exists public.groups (
  id           uuid primary key default gen_random_uuid(),
  type         text not null check (type in ('partner','circle')),
  name         text check (name is null or char_length(name) <= 60),
  max_members  int  not null,
  created_by   uuid references auth.users (id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint groups_max_members_by_type check (
    (type = 'partner' and max_members = 2) or (type = 'circle' and max_members = 12)
  )
);

create table if not exists public.group_members (
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  joined_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);
create index if not exists group_members_user_idx on public.group_members (user_id);

create table if not exists public.invite_codes (
  code        text primary key check (code ~ '^[A-Z0-9]{6}$'),
  group_id    uuid not null references public.groups (id) on delete cascade,
  type        text not null check (type in ('partner','circle')),
  created_by  uuid not null references auth.users (id) on delete cascade,
  expires_at  timestamptz not null,
  used        boolean not null default false,
  used_by     uuid references auth.users (id) on delete set null,
  used_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists invite_codes_group_idx on public.invite_codes (group_id);

-- -----------------------------------------------------------------------------
-- locations (one live row per user per group) / statuses
-- -----------------------------------------------------------------------------
create table if not exists public.locations (
  group_id        uuid not null references public.groups (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  lat             double precision not null check (lat between -90 and 90),
  lng             double precision not null check (lng between -180 and 180),
  accuracy        double precision not null default 0,
  speed_mps       double precision,
  movement_state  text not null default 'stationary'
                    check (movement_state in ('stationary','walking','driving')),
  battery_level   int  not null default 100 check (battery_level between 0 and 100),
  is_charging     boolean not null default false,
  updated_at      timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.statuses (
  group_id    uuid not null references public.groups (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  preset_key  text,
  emoji       text,
  message     text check (message is null or char_length(message) <= 80),
  expires_at  timestamptz not null,
  updated_at  timestamptz not null default now(),
  primary key (group_id, user_id)
);

-- -----------------------------------------------------------------------------
-- buzzes
-- -----------------------------------------------------------------------------
create table if not exists public.buzzes (
  id             uuid primary key default gen_random_uuid(),
  group_id       uuid not null references public.groups (id) on delete cascade,
  from_user_id   uuid not null references public.profiles (id) on delete cascade,
  to_user_ids    uuid[] not null check (cardinality(to_user_ids) between 1 and 11),
  pattern        text not null check (pattern in ('short','double','heartbeat','sos')),
  message        text check (message is null or char_length(message) <= 80),
  push_sent_at   timestamptz,   -- set by the send-buzz-push Edge Function (dedupe)
  created_at     timestamptz not null default now()
);
create index if not exists buzzes_group_created_idx on public.buzzes (group_id, created_at desc);

-- -----------------------------------------------------------------------------
-- places / place_events
-- -----------------------------------------------------------------------------
create table if not exists public.places (
  id              uuid primary key default gen_random_uuid(),
  group_id        uuid not null references public.groups (id) on delete cascade,
  name            text not null check (char_length(name) between 1 and 60),
  icon            text not null default '📍',
  lat             double precision not null check (lat between -90 and 90),
  lng             double precision not null check (lng between -180 and 180),
  radius_meters   int  not null default 150 check (radius_meters between 50 and 500),
  alerts_enabled  boolean not null default true,
  created_by      uuid not null references public.profiles (id) on delete cascade,
  created_at      timestamptz not null default now()
);
create index if not exists places_group_idx on public.places (group_id);

create table if not exists public.place_events (
  id          uuid primary key default gen_random_uuid(),
  place_id    uuid not null references public.places (id) on delete cascade,
  group_id    uuid not null references public.groups (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  event_type  text not null check (event_type in ('enter','exit')),
  created_at  timestamptz not null default now()
);
create index if not exists place_events_group_created_idx on public.place_events (group_id, created_at desc);

-- =============================================================================
-- Helper functions (SECURITY DEFINER so RLS policies never recurse)
-- =============================================================================
create or replace function public.is_group_member(p_group_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.group_members
    where group_id = p_group_id and user_id = auth.uid()
  );
$$;

create or replace function public.shares_group_with(p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.group_members me
    join public.group_members other on other.group_id = me.group_id
    where me.user_id = auth.uid() and other.user_id = p_user_id
  );
$$;

-- True when every id in p_user_ids is a member of p_group_id.
create or replace function public.all_in_group(p_group_id uuid, p_user_ids uuid[])
returns boolean
language sql stable security definer set search_path = public
as $$
  select not exists (
    select u
    from unnest(p_user_ids) as u
    where u not in (select user_id from public.group_members where group_id = p_group_id)
  );
$$;

-- =============================================================================
-- Triggers
-- =============================================================================
-- Auto-create a profile for every new auth user (anonymous or otherwise).
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, display_name)
  values (
    new.id,
    coalesce(nullif(left(new.raw_user_meta_data ->> 'display_name', 40), ''), 'Friend')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Safety net: enforce max_members + single partner pairing even for direct inserts.
create or replace function public.enforce_group_member_rules()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_group public.groups;
  v_count int;
begin
  select * into v_group from public.groups where id = new.group_id for update;
  if not found then
    raise exception 'invalid_code';
  end if;

  select count(*) into v_count from public.group_members where group_id = new.group_id;
  if v_count >= v_group.max_members then
    raise exception 'group_full';
  end if;

  if v_group.type = 'partner' and exists (
    select 1
    from public.group_members gm
    join public.groups g on g.id = gm.group_id
    where gm.user_id = new.user_id and g.type = 'partner' and g.id <> new.group_id
      and (select count(*) from public.group_members x where x.group_id = g.id) >= 2
  ) then
    raise exception 'already_paired';
  end if;
  return new;
end;
$$;

drop trigger if exists group_members_rules on public.group_members;
create trigger group_members_rules
  before insert on public.group_members
  for each row execute function public.enforce_group_member_rules();

-- =============================================================================
-- Row Level Security
-- =============================================================================
alter table public.profiles      enable row level security;
alter table public.groups        enable row level security;
alter table public.group_members enable row level security;
alter table public.invite_codes  enable row level security;
alter table public.locations     enable row level security;
alter table public.statuses      enable row level security;
alter table public.buzzes        enable row level security;
alter table public.places        enable row level security;
alter table public.place_events  enable row level security;

-- profiles: read self + people who share a group with me; write only self.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or public.shares_group_with(id));

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Never expose other people's push tokens to clients (Edge Function uses service role).
revoke select on public.profiles from authenticated, anon;
grant select (id, display_name, partner_animal, partner_color, friend_animal, friend_color,
              floating_partner_enabled, floating_friends_enabled, share_with_partner,
              share_with_friends, distance_unit, created_at)
  on public.profiles to authenticated;
revoke update on public.profiles from authenticated, anon;
grant update (display_name, partner_animal, partner_color, friend_animal, friend_color,
              floating_partner_enabled, floating_friends_enabled, push_token,
              share_with_partner, share_with_friends, distance_unit)
  on public.profiles to authenticated;

-- groups: members read; creation/joining only through SECURITY DEFINER RPCs.
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to authenticated
  using (public.is_group_member(id));

-- group_members: members see co-members; a user can only remove themself.
drop policy if exists group_members_select on public.group_members;
create policy group_members_select on public.group_members for select to authenticated
  using (public.is_group_member(group_id));

drop policy if exists group_members_delete_self on public.group_members;
create policy group_members_delete_self on public.group_members for delete to authenticated
  using (user_id = auth.uid());

-- invite_codes: members of the group can read; all writes through RPCs.
drop policy if exists invite_codes_select on public.invite_codes;
create policy invite_codes_select on public.invite_codes for select to authenticated
  using (public.is_group_member(group_id));

-- locations: members read; users write ONLY their own row inside their groups.
drop policy if exists locations_select on public.locations;
create policy locations_select on public.locations for select to authenticated
  using (public.is_group_member(group_id));

drop policy if exists locations_insert on public.locations;
create policy locations_insert on public.locations for insert to authenticated
  with check (user_id = auth.uid() and public.is_group_member(group_id));

drop policy if exists locations_update on public.locations;
create policy locations_update on public.locations for update to authenticated
  using (user_id = auth.uid() and public.is_group_member(group_id))
  with check (user_id = auth.uid() and public.is_group_member(group_id));

drop policy if exists locations_delete on public.locations;
create policy locations_delete on public.locations for delete to authenticated
  using (user_id = auth.uid());

-- statuses: same shape as locations.
drop policy if exists statuses_select on public.statuses;
create policy statuses_select on public.statuses for select to authenticated
  using (public.is_group_member(group_id));

drop policy if exists statuses_insert on public.statuses;
create policy statuses_insert on public.statuses for insert to authenticated
  with check (user_id = auth.uid() and public.is_group_member(group_id));

drop policy if exists statuses_update on public.statuses;
create policy statuses_update on public.statuses for update to authenticated
  using (user_id = auth.uid() and public.is_group_member(group_id))
  with check (user_id = auth.uid() and public.is_group_member(group_id));

drop policy if exists statuses_delete on public.statuses;
create policy statuses_delete on public.statuses for delete to authenticated
  using (user_id = auth.uid());

-- buzzes: sender must be me, a member, and every recipient in the same group.
drop policy if exists buzzes_select on public.buzzes;
create policy buzzes_select on public.buzzes for select to authenticated
  using (public.is_group_member(group_id));

drop policy if exists buzzes_insert on public.buzzes;
create policy buzzes_insert on public.buzzes for insert to authenticated
  with check (
    from_user_id = auth.uid()
    and public.is_group_member(group_id)
    and not (from_user_id = any (to_user_ids))
    and public.all_in_group(group_id, to_user_ids)
    and push_sent_at is null
  );

-- places: any member can read / manage the group's places.
drop policy if exists places_select on public.places;
create policy places_select on public.places for select to authenticated
  using (public.is_group_member(group_id));

drop policy if exists places_insert on public.places;
create policy places_insert on public.places for insert to authenticated
  with check (created_by = auth.uid() and public.is_group_member(group_id));

drop policy if exists places_update on public.places;
create policy places_update on public.places for update to authenticated
  using (public.is_group_member(group_id))
  with check (public.is_group_member(group_id));

drop policy if exists places_delete on public.places;
create policy places_delete on public.places for delete to authenticated
  using (public.is_group_member(group_id));

-- place_events: members read; users record only their own events for places in the group.
drop policy if exists place_events_select on public.place_events;
create policy place_events_select on public.place_events for select to authenticated
  using (public.is_group_member(group_id));

drop policy if exists place_events_insert on public.place_events;
create policy place_events_insert on public.place_events for insert to authenticated
  with check (
    user_id = auth.uid()
    and public.is_group_member(group_id)
    and exists (select 1 from public.places p where p.id = place_id and p.group_id = place_events.group_id)
  );

-- =============================================================================
-- RPCs
-- =============================================================================
create or replace function public._generate_invite_code()
returns text
language plpgsql volatile
as $$
declare
  -- Uppercase alphanumeric, ambiguous glyphs (0/O, 1/I) omitted for readability.
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code text := '';
  i int;
begin
  for i in 1..6 loop
    v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
  end loop;
  return v_code;
end;
$$;

-- Insert a fresh 15-minute code for a group (internal).
create or replace function public._issue_invite_code(p_group_id uuid, p_type text, p_user uuid)
returns public.invite_codes
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.invite_codes;
  v_try int := 0;
begin
  delete from public.invite_codes where expires_at < now() - interval '1 day';
  loop
    v_try := v_try + 1;
    begin
      insert into public.invite_codes (code, group_id, type, created_by, expires_at)
      values (public._generate_invite_code(), p_group_id, p_type, p_user, now() + interval '15 minutes')
      returning * into v_row;
      return v_row;
    exception when unique_violation then
      if v_try >= 10 then
        raise exception 'code_generation_failed';
      end if;
    end;
  end loop;
end;
$$;

-- Create a partner / circle group, add the caller as first member, return group + invite.
create or replace function public.create_group_with_invite(p_type text, p_name text default null)
returns table (
  group_id uuid, type text, name text, max_members int, group_created_at timestamptz,
  code text, expires_at timestamptz
)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  v_uid uuid := auth.uid();
  v_group public.groups;
  v_invite public.invite_codes;
  v_existing public.groups;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  if p_type not in ('partner','circle') then raise exception 'invalid_group_type'; end if;

  if p_type = 'partner' then
    -- Serialise concurrent pairing attempts for this user.
    perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
    for v_existing in
      select g.* from public.groups g
      join public.group_members gm on gm.group_id = g.id
      where gm.user_id = v_uid and g.type = 'partner'
    loop
      if (select count(*) from public.group_members where group_id = v_existing.id) >= 2 then
        raise exception 'already_paired';
      end if;
      -- Pending (solo) partner group: discard and start a fresh one.
      delete from public.groups where id = v_existing.id;
    end loop;
  end if;

  insert into public.groups (type, name, max_members, created_by)
  values (p_type, nullif(left(trim(coalesce(p_name, '')), 60), ''),
          case when p_type = 'partner' then 2 else 12 end, v_uid)
  returning * into v_group;

  insert into public.group_members (group_id, user_id) values (v_group.id, v_uid);
  v_invite := public._issue_invite_code(v_group.id, p_type, v_uid);

  return query select v_group.id, v_group.type, v_group.name, v_group.max_members,
                      v_group.created_at, v_invite.code, v_invite.expires_at;
end;
$$;

-- Issue another invite code for an existing group the caller belongs to.
create or replace function public.create_invite_code(p_group_id uuid)
returns public.invite_codes
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_group from public.groups where id = p_group_id;
  if not found or not exists (
    select 1 from public.group_members where group_id = p_group_id and user_id = v_uid
  ) then
    raise exception 'not_a_member';
  end if;
  if (select count(*) from public.group_members where group_id = p_group_id) >= v_group.max_members then
    raise exception 'group_full';
  end if;
  return public._issue_invite_code(p_group_id, v_group.type, v_uid);
end;
$$;

-- Atomically redeem an invite code.
create or replace function public.redeem_invite_code(p_code text)
returns public.groups
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_code text := upper(trim(coalesce(p_code, '')));
  v_invite public.invite_codes;
  v_group public.groups;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;

  select * into v_invite from public.invite_codes where code = v_code for update;
  if not found then raise exception 'invalid_code'; end if;
  if v_invite.expires_at < now() then raise exception 'code_expired'; end if;

  select * into v_group from public.groups where id = v_invite.group_id for update;
  if not found then raise exception 'invalid_code'; end if;

  if v_group.type = 'partner' and v_invite.used then raise exception 'code_used'; end if;

  if exists (select 1 from public.group_members where group_id = v_group.id and user_id = v_uid) then
    raise exception 'already_member';
  end if;

  if v_group.type = 'partner' then
    perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));
    -- A user may only be paired with one partner at a time.
    if exists (
      select 1
      from public.group_members gm
      join public.groups g on g.id = gm.group_id
      where gm.user_id = v_uid and g.type = 'partner'
        and (select count(*) from public.group_members x where x.group_id = g.id) >= 2
    ) then
      raise exception 'already_paired';
    end if;
    -- Drop the caller's own pending (solo) partner group, if any.
    delete from public.groups g
    where g.type = 'partner'
      and exists (select 1 from public.group_members gm where gm.group_id = g.id and gm.user_id = v_uid)
      and (select count(*) from public.group_members x where x.group_id = g.id) = 1;
  end if;

  if (select count(*) from public.group_members where group_id = v_group.id) >= v_group.max_members then
    raise exception 'group_full';
  end if;

  insert into public.group_members (group_id, user_id) values (v_group.id, v_uid);

  if v_group.type = 'partner' then
    update public.invite_codes
       set used = true, used_by = v_uid, used_at = now()
     where code = v_invite.code;
  end if;

  return v_group;
end;
$$;

-- Leave a group. Unpairing a partner group removes it for both people;
-- circles are deleted once the last member leaves.
create or replace function public.leave_group(p_group_id uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_group public.groups;
begin
  if v_uid is null then raise exception 'not_authenticated'; end if;
  select * into v_group from public.groups where id = p_group_id;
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
    if not exists (select 1 from public.group_members where group_id = p_group_id) then
      delete from public.groups where id = p_group_id;
    end if;
  end if;
end;
$$;

revoke all on function public.create_group_with_invite(text, text) from public, anon;
revoke all on function public.create_invite_code(uuid) from public, anon;
revoke all on function public.redeem_invite_code(text) from public, anon;
revoke all on function public.leave_group(uuid) from public, anon;
revoke all on function public._issue_invite_code(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public._generate_invite_code() from public, anon;
grant execute on function public.create_group_with_invite(text, text) to authenticated;
grant execute on function public.create_invite_code(uuid) to authenticated;
grant execute on function public.redeem_invite_code(text) to authenticated;
grant execute on function public.leave_group(uuid) to authenticated;
grant execute on function public.is_group_member(uuid) to authenticated;
grant execute on function public.shares_group_with(uuid) to authenticated;
grant execute on function public.all_in_group(uuid, uuid[]) to authenticated;

-- =============================================================================
-- Realtime
-- =============================================================================
-- Full replica identity so DELETE / filtered events carry group_id.
alter table public.statuses      replica identity full;
alter table public.places        replica identity full;
alter table public.group_members replica identity full;
alter table public.locations     replica identity full;

do $$
declare
  t text;
begin
  foreach t in array array['locations','statuses','buzzes','places','place_events','group_members']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
