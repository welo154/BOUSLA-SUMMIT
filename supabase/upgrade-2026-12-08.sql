-- =============================================================================
-- Bousla Summit — one-time upgrade for a database set up BEFORE 8 Dec 2026.
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds transportation (pickup points + the registration question) and sets
-- the confirmed summit time (5 Feb 2027, 2–10 PM). Runs in one transaction.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — transportation (pickup checkpoints)
--
-- * transport_points: bilingual pickup checkpoints per event, managed by
--   admins in /admin/transport. Students only ever see active points.
-- * registrations.needs_transport / transport_point_id: the student's answer
--   to the registration question "Do you need transportation?".
--   NULL needs_transport = the question was not asked (no active points at
--   the time, or the registration predates this feature).
-- * Same security model as 20261123000200_functions.sql: SECURITY DEFINER,
--   empty search_path, service_role only, roles re-checked in the database.

-- ---------------------------------------------------------------------------
-- transport_points
-- ---------------------------------------------------------------------------
create table public.transport_points (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references public.events (id) on delete cascade,
  name_en      text not null check (char_length(btrim(name_en)) between 2 and 120),
  name_ar      text not null check (char_length(btrim(name_ar)) between 2 and 120),
  -- Optional landmark / meeting spot description.
  details_en   text check (details_en is null or char_length(details_en) <= 300),
  details_ar   text check (details_ar is null or char_length(details_ar) <= 300),
  -- Cairo wall-clock pickup time on the event day (optional).
  pickup_time  time,
  sort_order   integer not null default 0 check (sort_order between 0 and 10000),
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  -- Target of the composite FK below (a registration's point must belong to
  -- the same event).
  constraint transport_points_id_event_unique unique (id, event_id)
);

create index transport_points_event_idx on public.transport_points (event_id, is_active, sort_order);
create trigger transport_points_touch before update on public.transport_points
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- registrations: transport answer
-- ---------------------------------------------------------------------------
alter table public.registrations
  add column needs_transport       boolean,
  add column transport_point_id    uuid,
  add column transport_updated_at  timestamptz,
  add constraint registrations_transport_point_fk
    foreign key (transport_point_id, event_id)
    references public.transport_points (id, event_id) on delete restrict,
  add constraint registrations_transport_consistent check (
    (needs_transport is true and transport_point_id is not null)
    or (needs_transport is not true and transport_point_id is null)
  );

create index registrations_transport_point_idx on public.registrations (transport_point_id)
  where transport_point_id is not null;

-- ---------------------------------------------------------------------------
-- RLS / grants for transport_points
-- ---------------------------------------------------------------------------
alter table public.transport_points enable row level security;
revoke all on table public.transport_points from anon, authenticated;
grant all on table public.transport_points to service_role;
grant select on public.transport_points to anon, authenticated;

create policy "Active pickup points of published events are public"
  on public.transport_points for select
  to anon, authenticated
  using (
    is_active
    and exists (select 1 from public.events e where e.id = transport_points.event_id and e.is_published)
  );

-- ---------------------------------------------------------------------------
-- Internal: validates a transport answer for an event.
-- Returns: ok | required | invalid
-- ---------------------------------------------------------------------------
create or replace function private.check_transport_choice(
  p_event_id            uuid,
  p_needs_transport     boolean,
  p_transport_point_id  uuid
)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_needs_transport is null then
    return 'required';
  end if;
  if not p_needs_transport then
    return 'ok';
  end if;
  if p_transport_point_id is null then
    return 'required';
  end if;
  if not exists (
    select 1 from public.transport_points tp
    where tp.id = p_transport_point_id and tp.event_id = p_event_id and tp.is_active
  ) then
    return 'invalid';
  end if;
  return 'ok';
end;
$$;
revoke all on function private.check_transport_choice(uuid, boolean, uuid) from public;

-- ---------------------------------------------------------------------------
-- register_for_event (v2): adds the transport answer.
-- When the event has at least one active pickup point the answer is
-- required. New outcomes: transport_required | invalid_transport.
-- ---------------------------------------------------------------------------
drop function public.register_for_event(uuid, text, uuid, text, text, text, text, text, text, boolean, boolean, text, bytea, text);

create or replace function public.register_for_event(
  p_user_id             uuid,
  p_email               text,
  p_event_id            uuid,
  p_full_name           text,
  p_school_name         text,
  p_school_year         text,
  p_governorate         text,
  p_phone               text,
  p_locale              text,
  p_marketing_opt_in    boolean,
  p_privacy_ack         boolean,
  p_reference           text,
  p_token_hash          bytea,
  p_token_ciphertext    text,
  p_needs_transport     boolean default null,
  p_transport_point_id  uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event         public.events%rowtype;
  v_existing      record;
  v_registration  uuid;
  v_ticket        uuid;
  v_needs         boolean;
  v_point         uuid;
  v_check         text;
begin
  if p_user_id is null or p_email is null or p_event_id is null then
    raise exception 'missing required argument' using errcode = '22023';
  end if;
  if p_privacy_ack is not true then
    raise exception 'privacy acknowledgement required' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;

  select * into v_event from public.events e
  where e.id = p_event_id and e.is_published
  for update;

  if not found then
    return jsonb_build_object('outcome', 'event_not_found');
  end if;

  -- Idempotent: an existing registration returns its ticket.
  select r.id as registration_id, t.id as ticket_id, t.reference, t.status
    into v_existing
  from public.registrations r
  join public.tickets t on t.registration_id = r.id
  where r.event_id = p_event_id and r.user_id = p_user_id;

  if found then
    return jsonb_build_object(
      'outcome', 'already_registered',
      'registration_id', v_existing.registration_id,
      'ticket_id', v_existing.ticket_id,
      'reference', v_existing.reference,
      'ticket_status', v_existing.status
    );
  end if;

  if not v_event.registration_open
     or (v_event.registration_opens_at is not null and now() < v_event.registration_opens_at)
     or (v_event.registration_closes_at is not null and now() >= v_event.registration_closes_at) then
    return jsonb_build_object('outcome', 'closed');
  end if;

  if private.allocated_seats(p_event_id) >= v_event.capacity then
    return jsonb_build_object('outcome', 'sold_out');
  end if;

  -- Transport: required only when the event offers pickup points.
  if exists (select 1 from public.transport_points tp where tp.event_id = p_event_id and tp.is_active) then
    v_check := private.check_transport_choice(p_event_id, p_needs_transport, p_transport_point_id);
    if v_check = 'required' then
      return jsonb_build_object('outcome', 'transport_required');
    elsif v_check = 'invalid' then
      return jsonb_build_object('outcome', 'invalid_transport');
    end if;
    v_needs := p_needs_transport;
    v_point := case when p_needs_transport then p_transport_point_id else null end;
  else
    v_needs := null;
    v_point := null;
  end if;

  begin
    insert into public.profiles as p (
      id, email, full_name, school_name, school_year, governorate, phone,
      preferred_locale, marketing_opt_in, privacy_ack_at
    ) values (
      p_user_id, p_email, btrim(p_full_name), btrim(p_school_name), p_school_year,
      p_governorate, nullif(btrim(coalesce(p_phone, '')), ''),
      coalesce(p_locale, 'en'), coalesce(p_marketing_opt_in, false), now()
    )
    on conflict (id) do update set
      email            = excluded.email,
      full_name        = excluded.full_name,
      school_name      = excluded.school_name,
      school_year      = excluded.school_year,
      governorate      = excluded.governorate,
      phone            = excluded.phone,
      preferred_locale = excluded.preferred_locale,
      marketing_opt_in = excluded.marketing_opt_in,
      privacy_ack_at   = now();

    insert into public.registrations (event_id, user_id, needs_transport, transport_point_id, transport_updated_at)
    values (p_event_id, p_user_id, v_needs, v_point, case when v_needs is null then null else now() end)
    returning id into v_registration;

    insert into public.tickets (registration_id, event_id, user_id, reference, token_hash, token_ciphertext)
    values (v_registration, p_event_id, p_user_id, p_reference, p_token_hash, p_token_ciphertext)
    returning id into v_ticket;

    insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key)
    values ('registration_confirmation', p_user_id, v_ticket, p_email,
            coalesce(p_locale, 'en'), 'confirmation:' || v_ticket::text);
  exception
    when unique_violation then
      -- Only reference/token collisions can reach here (the event lock
      -- serialises same-user requests). The caller retries with new values.
      return jsonb_build_object('outcome', 'retry');
  end;

  return jsonb_build_object(
    'outcome', 'registered',
    'registration_id', v_registration,
    'ticket_id', v_ticket,
    'reference', p_reference,
    'ticket_status', 'active'
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- set_transport_choice: the owner (before check-in/event start, while the
-- ticket is active) or an admin (any time) changes the transport answer.
-- Outcomes: updated | forbidden | not_found | locked | transport_required |
--           invalid_transport
-- ---------------------------------------------------------------------------
create or replace function public.set_transport_choice(
  p_actor_id            uuid,
  p_registration_id     uuid,
  p_needs_transport     boolean,
  p_transport_point_id  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reg       public.registrations%rowtype;
  v_event     public.events%rowtype;
  v_status    text;
  v_is_admin  boolean;
  v_check     text;
  v_point     uuid;
begin
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_is_admin := private.has_role(p_actor_id, array['admin']);
  if v_reg.user_id <> p_actor_id and not v_is_admin then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select * into v_event from public.events e where e.id = v_reg.event_id;
  select t.status into v_status from public.tickets t where t.registration_id = v_reg.id;

  if not v_is_admin and (
       v_status is distinct from 'active'
       or (v_event.checkin_opens_at is not null and now() >= v_event.checkin_opens_at)
       or (v_event.starts_at is not null and now() >= v_event.starts_at)
     ) then
    return jsonb_build_object('outcome', 'locked');
  end if;

  v_check := private.check_transport_choice(v_reg.event_id, p_needs_transport, p_transport_point_id);
  -- Keeping a point that was since hidden is allowed (no change for the bus).
  if v_check = 'invalid' and p_needs_transport and p_transport_point_id = v_reg.transport_point_id then
    v_check := 'ok';
  end if;
  if v_check = 'required' then
    return jsonb_build_object('outcome', 'transport_required');
  elsif v_check = 'invalid' then
    return jsonb_build_object('outcome', 'invalid_transport');
  end if;
  v_point := case when p_needs_transport then p_transport_point_id else null end;

  update public.registrations
     set needs_transport = p_needs_transport,
         transport_point_id = v_point,
         transport_updated_at = now()
   where id = v_reg.id;

  if p_actor_id <> v_reg.user_id then
    insert into public.audit_logs (actor_id, action, target_type, target_id, details)
    values (p_actor_id, 'transport.set_choice', 'registration', v_reg.id::text,
            jsonb_build_object('from_point', v_reg.transport_point_id, 'to_point', v_point,
                               'needs_transport', p_needs_transport));
  end if;

  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- save_transport_point (admin): create (p_point_id null) or update.
-- p_data is validated by the server (zod).
-- Outcomes: created | updated | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.save_transport_point(
  p_admin_id  uuid,
  p_event_id  uuid,
  p_point_id  uuid,
  p_data      jsonb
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
  if not exists (select 1 from public.events e where e.id = p_event_id) then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_point_id is null then
    insert into public.transport_points (event_id, name_en, name_ar, details_en, details_ar, pickup_time, sort_order, is_active)
    values (
      p_event_id,
      btrim(p_data ->> 'name_en'),
      btrim(p_data ->> 'name_ar'),
      nullif(btrim(coalesce(p_data ->> 'details_en', '')), ''),
      nullif(btrim(coalesce(p_data ->> 'details_ar', '')), ''),
      nullif(p_data ->> 'pickup_time', '')::time,
      coalesce((p_data ->> 'sort_order')::integer, 0),
      coalesce((p_data ->> 'is_active')::boolean, true)
    )
    returning id into v_id;
  else
    update public.transport_points set
      name_en     = btrim(p_data ->> 'name_en'),
      name_ar     = btrim(p_data ->> 'name_ar'),
      details_en  = nullif(btrim(coalesce(p_data ->> 'details_en', '')), ''),
      details_ar  = nullif(btrim(coalesce(p_data ->> 'details_ar', '')), ''),
      pickup_time = nullif(p_data ->> 'pickup_time', '')::time,
      sort_order  = coalesce((p_data ->> 'sort_order')::integer, 0),
      is_active   = coalesce((p_data ->> 'is_active')::boolean, true)
    where id = p_point_id and event_id = p_event_id
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('outcome', 'not_found');
    end if;
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, case when p_point_id is null then 'transport.create_point' else 'transport.update_point' end,
          'transport_point', v_id::text,
          jsonb_build_object('name_en', btrim(p_data ->> 'name_en'),
                             'is_active', coalesce((p_data ->> 'is_active')::boolean, true)));

  return jsonb_build_object('outcome', case when p_point_id is null then 'created' else 'updated' end, 'id', v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- delete_transport_point (admin). Points chosen by any student can't be
-- deleted (hide them instead) so no registration silently loses its pickup.
-- Outcomes: deleted | in_use | forbidden | not_found
-- ---------------------------------------------------------------------------
create or replace function public.delete_transport_point(
  p_admin_id  uuid,
  p_point_id  uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_point  public.transport_points%rowtype;
  v_count  integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  select * into v_point from public.transport_points tp where tp.id = p_point_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select count(*)::integer into v_count from public.registrations r where r.transport_point_id = p_point_id;
  if v_count > 0 then
    return jsonb_build_object('outcome', 'in_use', 'count', v_count);
  end if;

  delete from public.transport_points where id = p_point_id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'transport.delete_point', 'transport_point', p_point_id::text,
          jsonb_build_object('name_en', v_point.name_en));

  return jsonb_build_object('outcome', 'deleted');
end;
$$;

-- ---------------------------------------------------------------------------
-- transport_summary (admin): riders per pickup point, counting only tickets
-- that hold a seat (active + checked in).
-- ---------------------------------------------------------------------------
create or replace function public.transport_summary(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with seats as (
    select r.needs_transport, r.transport_point_id
    from public.registrations r
    join public.tickets t on t.registration_id = r.id
    where r.event_id = p_event_id and t.status in ('active', 'checked_in')
  )
  select jsonb_build_object(
    'needs_transport', (select count(*) from seats where needs_transport is true),
    'own_transport',   (select count(*) from seats where needs_transport is false),
    'unanswered',      (select count(*) from seats where needs_transport is null),
    'points', coalesce((
      select jsonb_object_agg(s.transport_point_id::text, s.n)
      from (select transport_point_id, count(*) as n from seats
            where transport_point_id is not null group by transport_point_id) s
    ), '{}'::jsonb)
  );
$$;

-- ---------------------------------------------------------------------------
-- admin_students: add transport columns (appended, so existing columns keep
-- their positions).
-- ---------------------------------------------------------------------------
create or replace view public.admin_students
with (security_invoker = true)
as
select
  r.id                as registration_id,
  r.event_id,
  r.user_id,
  r.status            as registration_status,
  r.created_at        as registered_at,
  p.email,
  p.full_name,
  p.school_name,
  p.school_year,
  p.governorate,
  p.phone,
  p.preferred_locale,
  p.marketing_opt_in,
  t.id                as ticket_id,
  t.reference,
  t.status            as ticket_status,
  t.status_reason,
  t.status_changed_at,
  c.checked_in_at,
  c.staff_id          as checked_in_by,
  c.method            as checkin_method,
  r.needs_transport,
  r.transport_point_id,
  tp.name_en          as transport_name_en,
  tp.name_ar          as transport_name_ar,
  tp.pickup_time      as transport_pickup_time
from public.registrations r
join public.profiles p on p.id = r.user_id
join public.tickets t on t.registration_id = r.id
left join public.check_ins c on c.ticket_id = t.id
left join public.transport_points tp on tp.id = r.transport_point_id;

revoke all on public.admin_students from anon, authenticated;
grant select on public.admin_students to service_role;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.register_for_event(uuid, text, uuid, text, text, text, text, text, text, boolean, boolean, text, bytea, text, boolean, uuid)',
    'public.set_transport_choice(uuid, uuid, boolean, uuid)',
    'public.save_transport_point(uuid, uuid, uuid, jsonb)',
    'public.delete_transport_point(uuid, uuid)',
    'public.transport_summary(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Pickup points supplied by the organisers (8 checkpoints). Order follows
-- their list; admins can edit, reorder, add times or hide them in
-- /admin/transport.
-- ---------------------------------------------------------------------------
insert into public.transport_points (event_id, name_en, name_ar, sort_order, is_active)
select e.id, v.name_en, v.name_ar, v.sort_order, true
from public.events e
cross join (values
  ('First Settlement', 'التجمع الأول', 10),
  ('Fifth Settlement', 'التجمع الخامس', 20),
  ('Madinaty', 'مدينتي', 30),
  ('El Shorouk', 'الشروق', 40),
  ('El Obour', 'العبور', 50),
  ('Nasr City', 'مدينة نصر', 60),
  ('Heliopolis', 'مصر الجديدة', 70),
  ('Maadi', 'المعادي', 80)
) as v (name_en, name_ar, sort_order)
where e.slug = 'bousla-summit'
  and not exists (select 1 from public.transport_points tp where tp.event_id = e.id);
-- Bousla Summit — confirmed summit time (portfolio, Dec 2026)
--
-- Friday 5 February 2027, 2:00 PM – 10:00 PM (Africa/Cairo) at Seven Pillars
-- International School. Only updates the seeded row while its time is still
-- unconfirmed, so a time an admin already set in /admin/settings is kept.

update public.events
   set starts_at      = '2027-02-05 14:00:00+02',
       ends_at        = '2027-02-05 22:00:00+02',
       time_confirmed = true
 where slug = 'bousla-summit'
   and time_confirmed = false;

commit;

-- Verify: should list 8 pickup points and the 2 PM start.
select name_en, name_ar from public.transport_points order by sort_order;
select slug, starts_at, ends_at, time_confirmed from public.events;
