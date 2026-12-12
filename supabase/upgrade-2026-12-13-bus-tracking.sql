-- =============================================================================
-- Bousla Summit — one-time upgrade: live bus tracking (13 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds buses (one per bus per day, each with a moderator and an ordered list
-- of pickup checkpoints), the location trail, checkpoint map positions and
-- the automatic 'bus_moderator' role. Runs in one transaction: if anything
-- fails, nothing is applied.
--
-- Run it right BEFORE deploying the matching website version.
-- Requires supabase/upgrade-2026-12-12.sql to have been run.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — live bus tracking
--
-- * buses: one row per bus per day (event). Each bus has an optional
--   moderator (a signed-in account) who rides with it, shares the phone's
--   location and marks each pickup checkpoint as reached.
-- * bus_stops: the ordered pickup checkpoints (transport_points of the same
--   day) a bus goes through, and when it reached each one.
-- * bus_pings: the location trail (one row per accepted location update).
-- * transport_points.latitude/longitude: where a checkpoint is on the map.
--   Admins set it in /admin/buses; if it is still empty when a moderator
--   marks the checkpoint reached, the bus's position at that moment is used.
-- * user_roles 'bus_moderator': kept in sync automatically with
--   buses.moderator_id (so the site can show the moderator a "My bus" link).
--   It grants nothing by itself; every bus function re-checks that the user
--   is that bus's moderator (or an admin).
-- * Same security model as the earlier migrations: no client access to the
--   tables (RLS on, no policies, no grants); SECURITY DEFINER functions with
--   an empty search_path, executable by service_role only.

-- ---------------------------------------------------------------------------
-- user_roles: bus_moderator
-- ---------------------------------------------------------------------------
alter table public.user_roles drop constraint user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('staff', 'admin', 'bus_moderator'));

-- ---------------------------------------------------------------------------
-- transport_points: map position
-- ---------------------------------------------------------------------------
alter table public.transport_points
  add column latitude  double precision,
  add column longitude double precision,
  add constraint transport_points_coordinates check (
    (latitude is null and longitude is null)
    or (latitude between -90 and 90 and longitude between -180 and 180)
  );

-- ---------------------------------------------------------------------------
-- buses
-- ---------------------------------------------------------------------------
create table public.buses (
  id                uuid primary key default gen_random_uuid(),
  event_id          uuid not null references public.events (id) on delete cascade,
  name              text not null check (char_length(btrim(name)) between 1 and 60),
  plate             text check (plate is null or char_length(plate) <= 30),
  moderator_id      uuid references auth.users (id) on delete set null,
  sort_order        integer not null default 0 check (sort_order between 0 and 10000),
  -- First location update or checkpoint of the day.
  trip_started_at   timestamptz,
  -- The moderator pressed "Arrived at the venue".
  trip_finished_at  timestamptz,
  -- Latest position (server time in last_seen_at).
  last_lat          double precision,
  last_lng          double precision,
  last_accuracy_m   real check (last_accuracy_m is null or last_accuracy_m >= 0),
  last_heading      real,
  last_speed_mps    real,
  last_battery      smallint check (last_battery is null or last_battery between 0 and 100),
  last_seen_at      timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint buses_id_event_unique unique (id, event_id),
  -- One bus per moderator per day.
  constraint buses_one_bus_per_moderator unique (event_id, moderator_id),
  constraint buses_position_complete check (
    (last_lat is null) = (last_lng is null) and (last_lat is null) = (last_seen_at is null)
  ),
  constraint buses_position_range check (
    last_lat is null or (last_lat between -90 and 90 and last_lng between -180 and 180)
  )
);

create index buses_event_idx on public.buses (event_id, sort_order);
create index buses_moderator_idx on public.buses (moderator_id) where moderator_id is not null;
create trigger buses_touch before update on public.buses
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- bus_stops
-- ---------------------------------------------------------------------------
create table public.bus_stops (
  bus_id       uuid not null,
  event_id     uuid not null,
  point_id     uuid not null,
  position     integer not null check (position between 0 and 1000),
  reached_at   timestamptz,
  reached_lat  double precision,
  reached_lng  double precision,
  reached_by   uuid references auth.users (id) on delete set null,
  primary key (bus_id, point_id),
  -- The bus and the checkpoint must belong to the same day.
  constraint bus_stops_bus_fk foreign key (bus_id, event_id)
    references public.buses (id, event_id) on delete cascade,
  constraint bus_stops_point_fk foreign key (point_id, event_id)
    references public.transport_points (id, event_id) on delete cascade,
  constraint bus_stops_reached_position check (
    (reached_lat is null) = (reached_lng is null)
    and (reached_lat is null or (reached_lat between -90 and 90 and reached_lng between -180 and 180))
  )
);

create index bus_stops_point_idx on public.bus_stops (point_id);

-- ---------------------------------------------------------------------------
-- bus_pings (location trail)
-- ---------------------------------------------------------------------------
create table public.bus_pings (
  id           bigint generated always as identity primary key,
  bus_id       uuid not null references public.buses (id) on delete cascade,
  lat          double precision not null check (lat between -90 and 90),
  lng          double precision not null check (lng between -180 and 180),
  accuracy_m   real,
  recorded_at  timestamptz not null default now()
);

create index bus_pings_bus_time_idx on public.bus_pings (bus_id, recorded_at desc);

-- ---------------------------------------------------------------------------
-- RLS / grants: server (service_role) only
-- ---------------------------------------------------------------------------
alter table public.buses     enable row level security;
alter table public.bus_stops enable row level security;
alter table public.bus_pings enable row level security;

revoke all on table public.buses, public.bus_stops, public.bus_pings from anon, authenticated;
grant all on table public.buses, public.bus_stops, public.bus_pings to service_role;

-- ---------------------------------------------------------------------------
-- Keep the 'bus_moderator' role in step with buses.moderator_id
-- ---------------------------------------------------------------------------
create or replace function private.sync_bus_moderator_role(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    return;
  end if;
  if exists (select 1 from public.buses b where b.moderator_id = p_user_id) then
    insert into public.user_roles (user_id, role) values (p_user_id, 'bus_moderator')
    on conflict do nothing;
  else
    delete from public.user_roles where user_id = p_user_id and role = 'bus_moderator';
  end if;
end;
$$;
revoke all on function private.sync_bus_moderator_role(uuid) from public;

create or replace function private.buses_moderator_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform private.sync_bus_moderator_role(old.moderator_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform private.sync_bus_moderator_role(new.moderator_id);
  end if;
  return null;
end;
$$;
revoke all on function private.buses_moderator_changed() from public;

create trigger buses_moderator_role
  after insert or delete or update of moderator_id on public.buses
  for each row execute function private.buses_moderator_changed();

-- The bus's moderator, or any admin.
create or replace function private.can_operate_bus(p_user_id uuid, p_moderator_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id is not null
     and (p_user_id = p_moderator_id or private.has_role(p_user_id, array['admin']));
$$;
revoke all on function private.can_operate_bus(uuid, uuid) from public;

-- ---------------------------------------------------------------------------
-- save_bus (admin): create (p_bus_id null) or update a bus and its route.
-- p_data: { name, plate, sort_order, moderator_email, stops: [point ids in order] }
-- (validated by the server with zod).
-- Outcomes: created | updated | forbidden | not_found | user_not_found |
--           moderator_busy | invalid_stops
-- ---------------------------------------------------------------------------
create or replace function public.save_bus(
  p_admin_id  uuid,
  p_event_id  uuid,
  p_bus_id    uuid,
  p_data      jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id         uuid;
  v_moderator  uuid;
  v_email      text := nullif(btrim(coalesce(p_data ->> 'moderator_email', '')), '');
  v_stops      uuid[];
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if not exists (select 1 from public.events e where e.id = p_event_id) then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if v_email is not null then
    select u.id into v_moderator from auth.users u where lower(u.email) = lower(v_email) limit 1;
    if v_moderator is null then
      return jsonb_build_object('outcome', 'user_not_found');
    end if;
    if exists (
      select 1 from public.buses b
      where b.event_id = p_event_id and b.moderator_id = v_moderator
        and (p_bus_id is null or b.id <> p_bus_id)
    ) then
      return jsonb_build_object('outcome', 'moderator_busy');
    end if;
  end if;

  v_stops := coalesce(
    (select array_agg(s.value::uuid order by s.ord)
       from jsonb_array_elements_text(coalesce(p_data -> 'stops', '[]'::jsonb)) with ordinality as s (value, ord)),
    '{}'::uuid[]
  );
  if cardinality(v_stops) > 50
     or cardinality(v_stops) <> (select count(distinct x) from unnest(v_stops) x)
     or cardinality(v_stops) <> (
       select count(*) from public.transport_points tp
       where tp.event_id = p_event_id and tp.id = any (v_stops)
     ) then
    return jsonb_build_object('outcome', 'invalid_stops');
  end if;

  if p_bus_id is null then
    insert into public.buses (event_id, name, plate, moderator_id, sort_order)
    values (
      p_event_id,
      btrim(p_data ->> 'name'),
      nullif(btrim(coalesce(p_data ->> 'plate', '')), ''),
      v_moderator,
      coalesce((p_data ->> 'sort_order')::integer, 0)
    )
    returning id into v_id;
  else
    update public.buses set
      name         = btrim(p_data ->> 'name'),
      plate        = nullif(btrim(coalesce(p_data ->> 'plate', '')), ''),
      moderator_id = v_moderator,
      sort_order   = coalesce((p_data ->> 'sort_order')::integer, 0)
    where id = p_bus_id and event_id = p_event_id
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('outcome', 'not_found');
    end if;
  end if;

  -- Route: keep the reached times of checkpoints that stay on it.
  delete from public.bus_stops bs where bs.bus_id = v_id and not (bs.point_id = any (v_stops));
  insert into public.bus_stops (bus_id, event_id, point_id, position)
  select v_id, p_event_id, s.point_id, (s.ord - 1)::integer
  from unnest(v_stops) with ordinality as s (point_id, ord)
  on conflict (bus_id, point_id) do update set position = excluded.position;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, case when p_bus_id is null then 'bus.create' else 'bus.update' end,
          'bus', v_id::text,
          jsonb_build_object('name', btrim(p_data ->> 'name'), 'moderator', v_email,
                             'stops', cardinality(v_stops)));

  return jsonb_build_object('outcome', case when p_bus_id is null then 'created' else 'updated' end, 'id', v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_bus (admin). Outcomes: deleted | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.delete_bus(p_admin_id uuid, p_bus_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  delete from public.buses where id = p_bus_id returning name into v_name;
  if v_name is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'bus.delete', 'bus', p_bus_id::text, jsonb_build_object('name', v_name));
  return jsonb_build_object('outcome', 'deleted');
end;
$$;

-- ---------------------------------------------------------------------------
-- reset_bus_trip (admin): clears the trip (position, trail, reached
-- checkpoints), e.g. after a rehearsal. Outcomes: reset | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.reset_bus_trip(p_admin_id uuid, p_bus_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  update public.buses set
    trip_started_at = null, trip_finished_at = null,
    last_lat = null, last_lng = null, last_accuracy_m = null, last_heading = null,
    last_speed_mps = null, last_battery = null, last_seen_at = null
  where id = p_bus_id
  returning name into v_name;
  if v_name is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  update public.bus_stops set reached_at = null, reached_lat = null, reached_lng = null, reached_by = null
  where bus_id = p_bus_id;
  delete from public.bus_pings where bus_id = p_bus_id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'bus.reset_trip', 'bus', p_bus_id::text, jsonb_build_object('name', v_name));
  return jsonb_build_object('outcome', 'reset');
end;
$$;

-- ---------------------------------------------------------------------------
-- set_transport_point_location (admin): map position of a checkpoint
-- (both null clears it). Outcomes: updated | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.set_transport_point_location(
  p_admin_id  uuid,
  p_point_id  uuid,
  p_lat       double precision,
  p_lng       double precision
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'latitude and longitude go together' using errcode = '22023';
  end if;
  update public.transport_points set latitude = p_lat, longitude = p_lng
  where id = p_point_id
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'transport.set_location', 'transport_point', v_id::text,
          jsonb_build_object('lat', p_lat, 'lng', p_lng));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- bus_report_location (moderator or admin): the phone's latest position.
-- Updates closer together than 4 seconds are ignored.
-- Outcomes: ok | too_soon | finished | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.bus_report_location(
  p_user_id     uuid,
  p_bus_id      uuid,
  p_lat         double precision,
  p_lng         double precision,
  p_accuracy_m  double precision default null,
  p_heading     double precision default null,
  p_speed_mps   double precision default null,
  p_battery     integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus public.buses%rowtype;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;

  select * into v_bus from public.buses b where b.id = p_bus_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not private.can_operate_bus(p_user_id, v_bus.moderator_id) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if v_bus.trip_finished_at is not null then
    return jsonb_build_object('outcome', 'finished');
  end if;
  if v_bus.last_seen_at is not null and v_bus.last_seen_at > now() - interval '4 seconds' then
    return jsonb_build_object('outcome', 'too_soon');
  end if;

  update public.buses set
    last_lat        = p_lat,
    last_lng        = p_lng,
    last_accuracy_m = case when p_accuracy_m >= 0 then p_accuracy_m end,
    last_heading    = p_heading,
    last_speed_mps  = p_speed_mps,
    last_battery    = case when p_battery between 0 and 100 then p_battery end,
    last_seen_at    = now(),
    trip_started_at = coalesce(trip_started_at, now())
  where id = p_bus_id;

  insert into public.bus_pings (bus_id, lat, lng, accuracy_m)
  values (p_bus_id, p_lat, p_lng, case when p_accuracy_m >= 0 then p_accuracy_m end);

  return jsonb_build_object('outcome', 'ok');
end;
$$;

-- ---------------------------------------------------------------------------
-- bus_mark_stop (moderator or admin): checkpoint reached (or undo).
-- If the checkpoint has no map position yet, the reported one is saved.
-- Outcomes: updated | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.bus_mark_stop(
  p_user_id   uuid,
  p_bus_id    uuid,
  p_point_id  uuid,
  p_reached   boolean,
  p_lat       double precision default null,
  p_lng       double precision default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus   public.buses%rowtype;
  v_lat   double precision;
  v_lng   double precision;
begin
  select * into v_bus from public.buses b where b.id = p_bus_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not private.can_operate_bus(p_user_id, v_bus.moderator_id) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if not exists (select 1 from public.bus_stops bs where bs.bus_id = p_bus_id and bs.point_id = p_point_id) then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_reached then
    if p_lat is not null and p_lng is not null and p_lat between -90 and 90 and p_lng between -180 and 180 then
      v_lat := p_lat;
      v_lng := p_lng;
    end if;
    update public.bus_stops set
      reached_at  = coalesce(reached_at, now()),
      reached_lat = coalesce(reached_lat, v_lat),
      reached_lng = coalesce(reached_lng, v_lng),
      reached_by  = coalesce(reached_by, p_user_id)
    where bus_id = p_bus_id and point_id = p_point_id;
    update public.buses set trip_started_at = coalesce(trip_started_at, now()) where id = p_bus_id;
    if v_lat is not null then
      update public.transport_points set latitude = v_lat, longitude = v_lng
      where id = p_point_id and latitude is null;
    end if;
  else
    update public.bus_stops set reached_at = null, reached_lat = null, reached_lng = null, reached_by = null
    where bus_id = p_bus_id and point_id = p_point_id;
  end if;

  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- bus_finish_trip (moderator or admin): "Arrived at the venue" (or undo).
-- Outcomes: updated | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.bus_finish_trip(p_user_id uuid, p_bus_id uuid, p_finished boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus public.buses%rowtype;
begin
  select * into v_bus from public.buses b where b.id = p_bus_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not private.can_operate_bus(p_user_id, v_bus.moderator_id) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  update public.buses set
    trip_finished_at = case when p_finished then coalesce(trip_finished_at, now()) end,
    trip_started_at  = case when p_finished then coalesce(trip_started_at, now()) else trip_started_at end
  where id = p_bus_id;
  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.save_bus(uuid, uuid, uuid, jsonb)',
    'public.delete_bus(uuid, uuid)',
    'public.reset_bus_trip(uuid, uuid)',
    'public.set_transport_point_location(uuid, uuid, double precision, double precision)',
    'public.bus_report_location(uuid, uuid, double precision, double precision, double precision, double precision, double precision, integer)',
    'public.bus_mark_stop(uuid, uuid, uuid, boolean, double precision, double precision)',
    'public.bus_finish_trip(uuid, uuid, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

commit;

-- Verify: should list the three new tables.
select table_name from information_schema.tables
where table_schema = 'public' and table_name in ('buses', 'bus_stops', 'bus_pings') order by table_name;
