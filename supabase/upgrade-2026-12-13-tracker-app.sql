-- =============================================================================
-- Bousla Summit — one-time upgrade: bus tracking from the Traccar Client app.
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Lets each bus's moderator use the free Traccar Client app, which keeps
-- sending the location when the phone is locked, in another app or on a
-- call. Runs in one transaction: if anything fails, nothing is applied.
--
-- Run it right BEFORE deploying the matching website version.
-- Requires supabase/upgrade-2026-12-13-bus-tracking.sql to have been run.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — live bus tracking from a background tracker app
--
-- A web page can't send its location while the phone is locked, in another
-- app or on a call. Moderators can instead run the free Traccar Client app
-- (Android / iPhone), which keeps sending in the background to
-- /api/track. Each bus gets its own secret tracker token: the app sends it
-- as its "device identifier"; only its SHA-256 hash is stored.
--
-- * buses.tracker_token_hash: hash of the bus's current token (null = none).
-- * buses.last_source: where the latest position came from ('web' | 'app').
-- * set_bus_tracker_token (moderator or admin): set a new token / revoke it.
-- * bus_report_location_by_token (the tracker endpoint): the bus is found by
--   the token hash; positions older than the latest one only extend the trail.
-- * bus_report_location (the web page) now records last_source = 'web'.

alter table public.buses
  add column tracker_token_hash        bytea unique check (tracker_token_hash is null or octet_length(tracker_token_hash) = 32),
  add column tracker_token_created_at  timestamptz,
  add column last_source               text check (last_source is null or last_source in ('web', 'app'));

-- ---------------------------------------------------------------------------
-- Shared: store one position for a bus (caller locked the row and checked
-- access). Returns ok | too_soon | finished | stale.
-- ---------------------------------------------------------------------------
create or replace function private.apply_bus_location(
  p_bus_id       uuid,
  p_source       text,
  p_lat          double precision,
  p_lng          double precision,
  p_accuracy_m   double precision,
  p_heading      double precision,
  p_speed_mps    double precision,
  p_battery      integer,
  p_recorded_at  timestamptz
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus  public.buses%rowtype;
  v_at   timestamptz := least(coalesce(p_recorded_at, now()), now());
  v_acc  real := case when p_accuracy_m >= 0 then p_accuracy_m end;
begin
  if p_lat is null or p_lng is null or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;
  select * into v_bus from public.buses b where b.id = p_bus_id;
  if v_bus.trip_finished_at is not null then
    return 'finished';
  end if;
  -- An older position (sent late from the app's offline buffer): trail only.
  if v_bus.last_seen_at is not null and v_at < v_bus.last_seen_at - interval '5 seconds' then
    if v_at > now() - interval '12 hours' then
      insert into public.bus_pings (bus_id, lat, lng, accuracy_m, recorded_at) values (p_bus_id, p_lat, p_lng, v_acc, v_at);
    end if;
    return 'stale';
  end if;
  if v_bus.last_seen_at is not null and v_bus.last_seen_at > now() - interval '4 seconds' then
    return 'too_soon';
  end if;

  update public.buses set
    last_lat        = p_lat,
    last_lng        = p_lng,
    last_accuracy_m = v_acc,
    last_heading    = case when p_heading between 0 and 360 then p_heading end,
    last_speed_mps  = case when p_speed_mps >= 0 then p_speed_mps end,
    last_battery    = case when p_battery between 0 and 100 then p_battery end,
    last_seen_at    = v_at,
    last_source     = p_source,
    trip_started_at = coalesce(trip_started_at, now())
  where id = p_bus_id;

  insert into public.bus_pings (bus_id, lat, lng, accuracy_m, recorded_at) values (p_bus_id, p_lat, p_lng, v_acc, v_at);
  return 'ok';
end;
$$;
revoke all on function private.apply_bus_location(uuid, text, double precision, double precision, double precision, double precision, double precision, integer, timestamptz) from public;

-- ---------------------------------------------------------------------------
-- bus_report_location (web page), now through the shared function.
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
  v_bus     public.buses%rowtype;
  v_result  text;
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
  v_result := private.apply_bus_location(p_bus_id, 'web', p_lat, p_lng, p_accuracy_m, p_heading, p_speed_mps, p_battery, null);
  return jsonb_build_object('outcome', case when v_result = 'stale' then 'ok' else v_result end);
end;
$$;

-- ---------------------------------------------------------------------------
-- bus_report_location_by_token (tracker app endpoint, no user session).
-- Outcomes: ok | too_soon | finished | stale | not_found
-- ---------------------------------------------------------------------------
create or replace function public.bus_report_location_by_token(
  p_token_hash   bytea,
  p_lat          double precision,
  p_lng          double precision,
  p_accuracy_m   double precision default null,
  p_heading      double precision default null,
  p_speed_mps    double precision default null,
  p_battery      integer default null,
  p_recorded_at  timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus_id uuid;
begin
  if p_token_hash is null or octet_length(p_token_hash) <> 32 then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select b.id into v_bus_id from public.buses b where b.tracker_token_hash = p_token_hash for update;
  if v_bus_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  return jsonb_build_object(
    'outcome', private.apply_bus_location(v_bus_id, 'app', p_lat, p_lng, p_accuracy_m, p_heading, p_speed_mps, p_battery, p_recorded_at)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- set_bus_tracker_token (moderator or admin): p_token_hash = SHA-256 of a
-- new random token, or null to switch the tracker app off. The old token
-- stops working immediately. Outcomes: updated | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.set_bus_tracker_token(p_user_id uuid, p_bus_id uuid, p_token_hash bytea)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bus public.buses%rowtype;
begin
  if p_token_hash is not null and octet_length(p_token_hash) <> 32 then
    raise exception 'invalid token hash' using errcode = '22023';
  end if;
  select * into v_bus from public.buses b where b.id = p_bus_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if not private.can_operate_bus(p_user_id, v_bus.moderator_id) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  update public.buses set
    tracker_token_hash = p_token_hash,
    tracker_token_created_at = case when p_token_hash is null then null else now() end
  where id = p_bus_id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_user_id, case when p_token_hash is null then 'bus.tracker_off' else 'bus.tracker_link' end,
          'bus', p_bus_id::text, jsonb_build_object('name', v_bus.name));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- reset_bus_trip also forgets where the last position came from.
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
    last_speed_mps = null, last_battery = null, last_seen_at = null, last_source = null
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

do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.bus_report_location(uuid, uuid, double precision, double precision, double precision, double precision, double precision, integer)',
    'public.bus_report_location_by_token(bytea, double precision, double precision, double precision, double precision, double precision, integer, timestamptz)',
    'public.set_bus_tracker_token(uuid, uuid, bytea)',
    'public.reset_bus_trip(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

commit;

-- Verify: should return one row, 'bus_report_location_by_token'.
select proname from pg_proc where proname = 'bus_report_location_by_token';
