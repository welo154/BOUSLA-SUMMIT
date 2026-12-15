-- =============================================================================
-- Bousla Summit — one-time upgrade: grade 9, parent tickets, bus seat limits.
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Lets grade 9 book the summit (the workshop day stays grades 10–12), adds
-- parent tickets for the summit (with or without the bus), and an optional
-- seat limit per pickup point. Runs in one transaction: if anything fails,
-- nothing is applied.
--
-- Run it right BEFORE deploying the matching website version. (The site
-- keeps working on a database without it, but the parent form and seat
-- limits only work after it.)
-- Requires every earlier upgrade-*.sql file to have been run.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — grade 9 for the summit, parent tickets, bus seat limits
--
-- * Grade 9 can book the summit; the workshop day stays grades 10–12.
--   A student can't change their grade to one a day they hold doesn't allow
--   (e.g. grade 9 while holding a workshop ticket): organisers fix that.
-- * Parents: profiles.attendee_type = 'parent'. A parent books the summit
--   only (with or without the bus) through book_parent_ticket, at the same
--   prices as students, from the summit's shared capacity. At most two
--   parents per child (counted by the child's email). Parents have no
--   school fields; they give their relation, their child's name and a few
--   optional demographics.
-- * transport_points.seat_limit: optional seat limit per pickup point, for
--   everyone. Seats held = active, checked-in or waiting-for-payment tickets
--   on the bus at that point. Admins may still move riders past the limit.
-- * Same security model as before: SECURITY DEFINER, empty search_path,
--   service_role only, roles re-checked in the database.

-- ---------------------------------------------------------------------------
-- profiles: attendee type + parent fields
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column attendee_type   text not null default 'student' check (attendee_type in ('student', 'parent')),
  add column relation        text check (relation is null or relation in ('father', 'mother', 'guardian', 'other')),
  add column child_name      text check (child_name is null or char_length(btrim(child_name)) between 2 and 120),
  add column child_email     text check (child_email is null or char_length(child_email) <= 254),
  add column child_school    text check (child_school is null or char_length(btrim(child_school)) between 2 and 160),
  add column child_grade     text check (child_grade is null or child_grade in ('grade_9', 'grade_10', 'grade_11', 'grade_12', 'other')),
  add column occupation      text check (occupation is null or char_length(btrim(occupation)) between 2 and 120),
  add column education_level text check (education_level is null or education_level in ('secondary', 'diploma', 'bachelor', 'postgraduate', 'other')),
  add column heard_from      text check (heard_from is null or heard_from in ('social_media', 'school', 'friends_family', 'search', 'child', 'other')),
  add column interests       text[] check (interests is null or interests <@ array['admissions', 'fees', 'majors', 'careers', 'study_abroad']::text[]);

-- Parents have no school of their own.
alter table public.profiles alter column school_name drop not null;
alter table public.profiles alter column school_year drop not null;
alter table public.profiles add constraint profiles_attendee_fields check (
  case attendee_type
    when 'student' then school_name is not null and school_year is not null
    else relation is not null and child_name is not null and child_email is not null and phone is not null
  end
);

create index profiles_attendee_type_idx on public.profiles (attendee_type);
create index profiles_child_email_idx on public.profiles (lower(child_email)) where child_email is not null;

-- Parents edit their own details like students do (not their type or the
-- child email the parent limit was counted on).
grant update (relation, child_name, child_school, child_grade, occupation, education_level, heard_from, interests)
  on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- Grades: the summit now welcomes grade 9; the workshop stays 10–12.
-- ---------------------------------------------------------------------------
update public.events
   set allowed_school_years = array['grade_9', 'grade_10', 'grade_11', 'grade_12']
 where kind = 'summit';

-- A student can't change their grade to one a held day doesn't allow.
create or replace function private.profiles_grade_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.attendee_type = 'student' and new.school_year is distinct from old.school_year and exists (
    select 1 from public.tickets t
     where t.user_id = new.id and t.status in ('active', 'checked_in', 'pending_payment')
       and not private.school_year_allowed(t.event_id, new.school_year)
  ) then
    raise exception 'grade_locked' using errcode = 'P0001',
      hint = 'A day this student holds does not allow that grade.';
  end if;
  return new;
end;
$$;
revoke all on function private.profiles_grade_guard() from public;

create trigger profiles_grade_guard before update of school_year on public.profiles
  for each row execute function private.profiles_grade_guard();

-- ---------------------------------------------------------------------------
-- transport_points: optional seat limit
-- ---------------------------------------------------------------------------
alter table public.transport_points
  add column seat_limit integer check (seat_limit is null or seat_limit between 1 and 10000);

-- Seats taken at a pickup point: riders whose ticket holds a seat.
create or replace function private.point_seats(p_point_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.registrations r
  join public.tickets t on t.registration_id = r.id
  where r.transport_point_id = p_point_id and r.needs_transport is true
    and t.status in ('active', 'checked_in', 'pending_payment');
$$;
revoke all on function private.point_seats(uuid) from public;

-- check_transport_choice (v2). Returns: ok | required | invalid | full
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
declare
  v_limit integer;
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
  select tp.seat_limit into v_limit from public.transport_points tp
   where tp.id = p_transport_point_id and tp.event_id = p_event_id and tp.is_active;
  if not found then
    return 'invalid';
  end if;
  if v_limit is not null and private.point_seats(p_transport_point_id) >= v_limit then
    return 'full';
  end if;
  return 'ok';
end;
$$;
revoke all on function private.check_transport_choice(uuid, boolean, uuid) from public;

-- ---------------------------------------------------------------------------
-- book_tickets (v2): students only. New outcomes: wrong_audience (a parent
-- account holding a ticket), grade_locked (the grade isn't allowed on a day
-- already held), transport_full (the pickup point has no seats left).
-- Pickup-point seats are counted under the event row lock taken below.
-- ---------------------------------------------------------------------------
create or replace function public.book_tickets(
  p_user_id             uuid,
  p_email               text,
  p_summit_event_id     uuid,
  p_workshop_event_id   uuid,
  p_want_summit         boolean,
  p_want_workshop       boolean,
  p_full_name           text,
  p_school_name         text,
  p_school_year         text,
  p_certificate_type    text,
  p_governorate         text,
  p_phone               text,
  p_locale              text,
  p_marketing_opt_in    boolean,
  p_privacy_ack         boolean,
  p_summit_bus          boolean,
  p_summit_point_id     uuid,
  p_workshop_bus        boolean,
  p_workshop_point_id   uuid,
  p_faculty_id          uuid,
  p_reference           text,
  p_token_hash          bytea,
  p_token_ciphertext    text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_want_s     boolean := coalesce(p_want_summit, false);
  v_want_w     boolean := coalesce(p_want_workshop, false);
  v_day        text;
  v_event      public.events%rowtype;
  v_event_id   uuid;
  v_open       record;
  v_existing   record;
  v_has_s      boolean := false;
  v_has_w      boolean := false;
  v_has_s_bus  boolean := false;
  v_has_w_bus  boolean := false;
  v_s_needs    boolean;
  v_s_point    uuid;
  v_w_needs    boolean;
  v_w_point    uuid;
  v_check      text;
  v_faculty    public.faculties%rowtype;
  v_new_price  integer;
  v_old_price  integer;
  v_amount     integer;
  v_hold       integer;
  v_order      uuid;
  v_reg        uuid;
  v_ticket     uuid;
  v_ref        text := p_reference;
  v_hash       bytea := p_token_hash;
  v_cipher     text := p_token_ciphertext;
  v_status     text;
  v_expires    timestamptz;
  v_type       text;
begin
  if p_user_id is null or p_email is null then
    raise exception 'missing required argument' using errcode = '22023';
  end if;
  if p_privacy_ack is not true then
    raise exception 'privacy acknowledgement required' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  if not (v_want_s or v_want_w) then
    return jsonb_build_object('outcome', 'nothing_selected');
  end if;
  if (v_want_s and p_summit_event_id is null) or (v_want_w and p_workshop_event_id is null) then
    return jsonb_build_object('outcome', 'event_not_found', 'day', case when v_want_s and p_summit_event_id is null then 'summit' else 'workshop' end);
  end if;

  perform private.expire_order_holds();

  -- Lock the event rows in a fixed order (same order everywhere) so
  -- concurrent bookings for either day serialise without deadlocks.
  perform 1 from public.events e
   where e.id in (p_summit_event_id, p_workshop_event_id)
   order by e.id
   for update;

  if exists (select 1 from public.orders o where o.user_id = p_user_id and o.status in ('awaiting_payment', 'in_review')) then
    return jsonb_build_object('outcome', 'pending_order',
      'order_id', (select o.id from public.orders o where o.user_id = p_user_id and o.status in ('awaiting_payment', 'in_review') limit 1));
  end if;

  -- A parent account can't book student tickets while it holds a live one.
  select p.attendee_type into v_type from public.profiles p where p.id = p_user_id;
  if v_type = 'parent' and exists (
    select 1 from public.tickets t where t.user_id = p_user_id and t.status in ('active', 'checked_in', 'pending_payment')
  ) then
    return jsonb_build_object('outcome', 'wrong_audience', 'attendee_type', 'parent');
  end if;

  -- The grade can't change to one a held day doesn't allow (e.g. grade 9
  -- while holding a workshop ticket).
  if exists (
    select 1 from public.tickets t
     where t.user_id = p_user_id and t.status in ('active', 'checked_in', 'pending_payment')
       and not private.school_year_allowed(t.event_id, p_school_year)
  ) then
    return jsonb_build_object('outcome', 'grade_locked');
  end if;

  -- What the student already holds, per day. Registrations whose unpaid
  -- order expired or was cancelled are cleared so the day can be booked again.
  foreach v_day in array array['summit', 'workshop'] loop
    v_event_id := case v_day when 'summit' then p_summit_event_id else p_workshop_event_id end;
    continue when v_event_id is null;

    delete from public.registrations r
     using public.orders o
     where r.event_id = v_event_id and r.user_id = p_user_id
       and o.id = r.order_id and o.status in ('expired', 'cancelled');

    select r.id, r.needs_transport, t.status, t.reference, t.token_hash, t.token_ciphertext
      into v_existing
      from public.registrations r
      join public.tickets t on t.registration_id = r.id
     where r.event_id = v_event_id and r.user_id = p_user_id;

    if found then
      if (v_day = 'summit' and v_want_s) or (v_day = 'workshop' and v_want_w) then
        return jsonb_build_object('outcome', 'already_registered', 'day', v_day, 'ticket_status', v_existing.status);
      end if;
      if v_existing.status in ('active', 'checked_in') then
        if v_day = 'summit' then
          v_has_s := true;
          v_has_s_bus := coalesce(v_existing.needs_transport, false);
        else
          v_has_w := true;
          v_has_w_bus := coalesce(v_existing.needs_transport, false);
        end if;
        -- Reuse the existing ticket's reference and admission token: one QR.
        v_ref := v_existing.reference;
        v_hash := v_existing.token_hash;
        v_cipher := v_existing.token_ciphertext;
      end if;
    end if;
  end loop;

  -- Per-day checks.
  foreach v_day in array array['summit', 'workshop'] loop
    continue when (v_day = 'summit' and not v_want_s) or (v_day = 'workshop' and not v_want_w);
    v_event_id := case v_day when 'summit' then p_summit_event_id else p_workshop_event_id end;

    select * into v_event from public.events e where e.id = v_event_id and e.is_published;
    if not found then
      return jsonb_build_object('outcome', 'event_not_found', 'day', v_day);
    end if;
    if not v_event.registration_open
       or (v_event.registration_opens_at is not null and now() < v_event.registration_opens_at)
       or (v_event.registration_closes_at is not null and now() >= v_event.registration_closes_at) then
      return jsonb_build_object('outcome', 'closed', 'day', v_day);
    end if;
    if not private.school_year_allowed(v_event_id, p_school_year) then
      return jsonb_build_object('outcome', 'grade_not_allowed', 'day', v_day);
    end if;
    if private.allocated_seats(v_event_id) >= v_event.capacity then
      return jsonb_build_object('outcome', 'sold_out', 'day', v_day);
    end if;

    -- Transport: asked only when the day has active pickup points.
    if exists (select 1 from public.transport_points tp where tp.event_id = v_event_id and tp.is_active) then
      v_check := private.check_transport_choice(
        v_event_id,
        case v_day when 'summit' then p_summit_bus else p_workshop_bus end,
        case v_day when 'summit' then p_summit_point_id else p_workshop_point_id end);
      if v_check = 'required' then
        return jsonb_build_object('outcome', 'transport_required', 'day', v_day);
      elsif v_check = 'invalid' then
        return jsonb_build_object('outcome', 'invalid_transport', 'day', v_day);
      elsif v_check = 'full' then
        return jsonb_build_object('outcome', 'transport_full', 'day', v_day);
      end if;
      if v_day = 'summit' then
        v_s_needs := p_summit_bus;
        v_s_point := case when p_summit_bus then p_summit_point_id end;
      else
        v_w_needs := p_workshop_bus;
        v_w_point := case when p_workshop_bus then p_workshop_point_id end;
      end if;
    end if;

    -- Faculty: required on a day that offers faculties.
    if exists (select 1 from public.faculties f where f.event_id = v_event_id and f.is_active) then
      if p_faculty_id is null then
        return jsonb_build_object('outcome', 'faculty_required', 'day', v_day);
      end if;
      select * into v_faculty from public.faculties f
       where f.id = p_faculty_id and f.event_id = v_event_id and f.is_active;
      if not found then
        return jsonb_build_object('outcome', 'invalid_faculty', 'day', v_day);
      end if;
      if v_faculty.capacity is not null and private.faculty_seats(v_faculty.id) >= v_faculty.capacity then
        return jsonb_build_object('outcome', 'faculty_full', 'day', v_day);
      end if;
    end if;
  end loop;

  -- Price: the combined package minus what the student already holds.
  v_new_price := private.package_price(
    v_has_s or v_want_s, case when v_want_s then coalesce(v_s_needs, false) else v_has_s_bus end,
    v_has_w or v_want_w, case when v_want_w then coalesce(v_w_needs, false) else v_has_w_bus end);
  v_old_price := private.package_price(v_has_s, v_has_s_bus, v_has_w, v_has_w_bus);
  if v_new_price is null or v_old_price is null then
    return jsonb_build_object('outcome', 'package_unavailable');
  end if;
  v_amount := greatest(v_new_price - v_old_price, 0);

  select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
  v_hold := coalesce(v_hold, 48);
  v_status := case when v_amount = 0 then 'active' else 'pending_payment' end;
  v_expires := case when v_amount = 0 then null else now() + make_interval(hours => v_hold) end;

  begin
    insert into public.profiles as p (
      id, email, attendee_type, full_name, school_name, school_year, certificate_type, governorate, phone,
      preferred_locale, marketing_opt_in, privacy_ack_at
    ) values (
      p_user_id, p_email, 'student', btrim(p_full_name), btrim(p_school_name), p_school_year, p_certificate_type,
      p_governorate, nullif(btrim(coalesce(p_phone, '')), ''),
      coalesce(p_locale, 'en'), coalesce(p_marketing_opt_in, false), now()
    )
    on conflict (id) do update set
      email            = excluded.email,
      attendee_type    = 'student',
      relation         = null,
      child_name       = null,
      child_email      = null,
      child_school     = null,
      child_grade      = null,
      occupation       = null,
      education_level  = null,
      heard_from       = null,
      interests        = null,
      full_name        = excluded.full_name,
      school_name      = excluded.school_name,
      school_year      = excluded.school_year,
      certificate_type = excluded.certificate_type,
      governorate      = excluded.governorate,
      phone            = excluded.phone,
      preferred_locale = excluded.preferred_locale,
      marketing_opt_in = excluded.marketing_opt_in,
      privacy_ack_at   = now();

    insert into public.orders (user_id, includes_summit, summit_bus, includes_workshop, workshop_bus,
                               amount_egp, status, hold_expires_at, paid_at)
    values (p_user_id, v_want_s, v_want_s and coalesce(v_s_needs, false), v_want_w, v_want_w and coalesce(v_w_needs, false),
            v_amount, case when v_amount = 0 then 'paid' else 'awaiting_payment' end, v_expires,
            case when v_amount = 0 then now() end)
    returning id into v_order;

    foreach v_day in array array['summit', 'workshop'] loop
      continue when (v_day = 'summit' and not v_want_s) or (v_day = 'workshop' and not v_want_w);
      v_event_id := case v_day when 'summit' then p_summit_event_id else p_workshop_event_id end;

      insert into public.registrations (event_id, user_id, order_id, faculty_id,
                                        needs_transport, transport_point_id, transport_updated_at)
      values (
        v_event_id, p_user_id, v_order,
        case when v_day = 'workshop' and exists (select 1 from public.faculties f where f.event_id = v_event_id and f.is_active)
             then p_faculty_id end,
        case v_day when 'summit' then v_s_needs else v_w_needs end,
        case v_day when 'summit' then v_s_point else v_w_point end,
        case when (case v_day when 'summit' then v_s_needs else v_w_needs end) is null then null else now() end
      )
      returning id into v_reg;

      insert into public.tickets (registration_id, event_id, user_id, reference, token_hash, token_ciphertext, status)
      values (v_reg, v_event_id, p_user_id, v_ref, v_hash, v_cipher, v_status)
      returning id into v_ticket;
    end loop;

    if v_amount = 0 then
      perform private.enqueue_order_confirmations(v_order);
    else
      insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key)
      values ('payment_pending', p_user_id, private.order_primary_ticket(v_order), p_email,
              coalesce(p_locale, 'en'), 'payment_pending:' || v_order::text);
    end if;
  exception
    when unique_violation then
      -- Reference/token collisions (fresh values only); the caller retries.
      return jsonb_build_object('outcome', 'retry');
  end;

  return jsonb_build_object(
    'outcome', 'booked',
    'order_id', v_order,
    'amount_egp', v_amount,
    'order_status', case when v_amount = 0 then 'paid' else 'awaiting_payment' end,
    'reference', v_ref,
    'hold_expires_at', v_expires
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- book_parent_ticket: a parent books the summit (optionally with the bus).
--
-- Same flow as book_tickets for one day: expires stale holds, locks the
-- summit row, checks the window, capacity (shared with students), the
-- two-parents-per-child limit and the bus, prices it like a student's
-- summit ticket, and creates the order, registration, ticket and email.
--
-- Outcomes: booked | already_registered | pending_order | wrong_audience |
--   closed | sold_out | parent_limit | own_email | transport_required |
--   invalid_transport | transport_full | package_unavailable |
--   event_not_found | retry
-- ---------------------------------------------------------------------------
create or replace function public.book_parent_ticket(
  p_user_id             uuid,
  p_email               text,
  p_summit_event_id     uuid,
  p_full_name           text,
  p_phone               text,
  p_governorate         text,
  p_relation            text,
  p_child_name          text,
  p_child_email         text,
  p_child_school        text,
  p_child_grade         text,
  p_occupation          text,
  p_education_level     text,
  p_heard_from          text,
  p_interests           text[],
  p_locale              text,
  p_marketing_opt_in    boolean,
  p_privacy_ack         boolean,
  p_bus                 boolean,
  p_point_id            uuid,
  p_reference           text,
  p_token_hash          bytea,
  p_token_ciphertext    text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event      public.events%rowtype;
  v_type       text;
  v_child      text := lower(btrim(coalesce(p_child_email, '')));
  v_existing   record;
  v_check      text;
  v_needs      boolean;
  v_point      uuid;
  v_amount     integer;
  v_hold       integer;
  v_order      uuid;
  v_reg        uuid;
  v_status     text;
  v_expires    timestamptz;
begin
  if p_user_id is null or p_email is null or p_summit_event_id is null then
    raise exception 'missing required argument' using errcode = '22023';
  end if;
  if p_privacy_ack is not true then
    raise exception 'privacy acknowledgement required' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;
  if v_child = '' or nullif(btrim(coalesce(p_phone, '')), '') is null then
    raise exception 'missing parent details' using errcode = '22023';
  end if;
  if v_child = lower(btrim(p_email)) then
    return jsonb_build_object('outcome', 'own_email');
  end if;

  perform private.expire_order_holds();

  select * into v_event from public.events e
   where e.id = p_summit_event_id and e.kind = 'summit' and e.is_published
   for update;
  if not found then
    return jsonb_build_object('outcome', 'event_not_found');
  end if;

  if exists (select 1 from public.orders o where o.user_id = p_user_id and o.status in ('awaiting_payment', 'in_review')) then
    return jsonb_build_object('outcome', 'pending_order',
      'order_id', (select o.id from public.orders o where o.user_id = p_user_id and o.status in ('awaiting_payment', 'in_review') limit 1));
  end if;

  -- A student account holding a ticket can't become a parent.
  select p.attendee_type into v_type from public.profiles p where p.id = p_user_id;
  if v_type = 'student' and exists (
    select 1 from public.tickets t where t.user_id = p_user_id and t.status in ('active', 'checked_in', 'pending_payment')
  ) then
    return jsonb_build_object('outcome', 'wrong_audience', 'attendee_type', 'student');
  end if;

  -- Clear a registration whose unpaid order expired or was cancelled.
  delete from public.registrations r
   using public.orders o
   where r.event_id = v_event.id and r.user_id = p_user_id
     and o.id = r.order_id and o.status in ('expired', 'cancelled');

  select r.id, t.status into v_existing
    from public.registrations r
    join public.tickets t on t.registration_id = r.id
   where r.event_id = v_event.id and r.user_id = p_user_id;
  if found then
    return jsonb_build_object('outcome', 'already_registered', 'day', 'summit', 'ticket_status', v_existing.status);
  end if;

  if not v_event.registration_open
     or (v_event.registration_opens_at is not null and now() < v_event.registration_opens_at)
     or (v_event.registration_closes_at is not null and now() >= v_event.registration_closes_at) then
    return jsonb_build_object('outcome', 'closed', 'day', 'summit');
  end if;
  if private.allocated_seats(v_event.id) >= v_event.capacity then
    return jsonb_build_object('outcome', 'sold_out', 'day', 'summit');
  end if;

  -- Two parents per child at most (seats held, counted by the child's email).
  if (
    select count(*) from public.profiles p
      join public.tickets t on t.user_id = p.id and t.event_id = v_event.id
     where p.attendee_type = 'parent' and lower(p.child_email) = v_child and p.id <> p_user_id
       and t.status in ('active', 'checked_in', 'pending_payment')
  ) >= 2 then
    return jsonb_build_object('outcome', 'parent_limit');
  end if;

  -- Transport: asked only when the summit has active pickup points.
  if exists (select 1 from public.transport_points tp where tp.event_id = v_event.id and tp.is_active) then
    v_check := private.check_transport_choice(v_event.id, p_bus, p_point_id);
    if v_check = 'required' then
      return jsonb_build_object('outcome', 'transport_required', 'day', 'summit');
    elsif v_check = 'invalid' then
      return jsonb_build_object('outcome', 'invalid_transport', 'day', 'summit');
    elsif v_check = 'full' then
      return jsonb_build_object('outcome', 'transport_full', 'day', 'summit');
    end if;
    v_needs := p_bus;
    v_point := case when p_bus then p_point_id end;
  end if;

  v_amount := private.package_price(true, coalesce(v_needs, false), false, false);
  if v_amount is null then
    return jsonb_build_object('outcome', 'package_unavailable');
  end if;

  select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
  v_hold := coalesce(v_hold, 48);
  v_status := case when v_amount = 0 then 'active' else 'pending_payment' end;
  v_expires := case when v_amount = 0 then null else now() + make_interval(hours => v_hold) end;

  begin
    insert into public.profiles as p (
      id, email, attendee_type, full_name, school_name, school_year, certificate_type, governorate, phone,
      relation, child_name, child_email, child_school, child_grade, occupation, education_level, heard_from, interests,
      preferred_locale, marketing_opt_in, privacy_ack_at
    ) values (
      p_user_id, p_email, 'parent', btrim(p_full_name), null, null, null, p_governorate, btrim(p_phone),
      p_relation, btrim(p_child_name), v_child, nullif(btrim(coalesce(p_child_school, '')), ''), p_child_grade,
      nullif(btrim(coalesce(p_occupation, '')), ''), p_education_level, p_heard_from,
      nullif(p_interests, '{}'::text[]),
      coalesce(p_locale, 'en'), coalesce(p_marketing_opt_in, false), now()
    )
    on conflict (id) do update set
      email            = excluded.email,
      attendee_type    = 'parent',
      full_name        = excluded.full_name,
      school_name      = null,
      school_year      = null,
      certificate_type = null,
      governorate      = excluded.governorate,
      phone            = excluded.phone,
      relation         = excluded.relation,
      child_name       = excluded.child_name,
      child_email      = excluded.child_email,
      child_school     = excluded.child_school,
      child_grade      = excluded.child_grade,
      occupation       = excluded.occupation,
      education_level  = excluded.education_level,
      heard_from       = excluded.heard_from,
      interests        = excluded.interests,
      preferred_locale = excluded.preferred_locale,
      marketing_opt_in = excluded.marketing_opt_in,
      privacy_ack_at   = now();

    insert into public.orders (user_id, includes_summit, summit_bus, includes_workshop, workshop_bus,
                               amount_egp, status, hold_expires_at, paid_at)
    values (p_user_id, true, coalesce(v_needs, false), false, false,
            v_amount, case when v_amount = 0 then 'paid' else 'awaiting_payment' end, v_expires,
            case when v_amount = 0 then now() end)
    returning id into v_order;

    insert into public.registrations (event_id, user_id, order_id, needs_transport, transport_point_id, transport_updated_at)
    values (v_event.id, p_user_id, v_order, v_needs, v_point, case when v_needs is null then null else now() end)
    returning id into v_reg;

    insert into public.tickets (registration_id, event_id, user_id, reference, token_hash, token_ciphertext, status)
    values (v_reg, v_event.id, p_user_id, p_reference, p_token_hash, p_token_ciphertext, v_status);

    if v_amount = 0 then
      perform private.enqueue_order_confirmations(v_order);
    else
      insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key)
      values ('payment_pending', p_user_id, private.order_primary_ticket(v_order), p_email,
              coalesce(p_locale, 'en'), 'payment_pending:' || v_order::text);
    end if;
  exception
    when unique_violation then
      return jsonb_build_object('outcome', 'retry');
  end;

  return jsonb_build_object(
    'outcome', 'booked',
    'order_id', v_order,
    'amount_egp', v_amount,
    'order_status', case when v_amount = 0 then 'paid' else 'awaiting_payment' end,
    'reference', p_reference,
    'hold_expires_at', v_expires
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- set_transport_choice (v4): respects pickup-point seat limits for students
-- (keeping one's own point is always fine). Admins may exceed a limit.
-- New outcome: transport_full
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
  select * into v_reg from public.registrations r where r.id = p_registration_id;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- Same lock order as bookings (event, then registration): seat counts
  -- are serialised with them.
  select * into v_event from public.events e where e.id = v_reg.event_id for update;
  select * into v_reg from public.registrations r where r.id = p_registration_id for update;

  v_is_admin := private.has_role(p_actor_id, array['admin']);
  if v_reg.user_id <> p_actor_id and not v_is_admin then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select t.status into v_status from public.tickets t where t.registration_id = v_reg.id;

  if not v_is_admin and (
       v_status not in ('active', 'pending_payment')
       or (v_event.checkin_opens_at is not null and now() >= v_event.checkin_opens_at)
       or (v_event.starts_at is not null and now() >= v_event.starts_at)
     ) then
    return jsonb_build_object('outcome', 'locked');
  end if;
  if not v_is_admin and (v_reg.needs_transport is not true or p_needs_transport is not true) then
    return jsonb_build_object('outcome', 'bus_locked');
  end if;

  v_check := private.check_transport_choice(v_reg.event_id, p_needs_transport, p_transport_point_id);
  -- Staying at one's own point is always fine (even if hidden or full since).
  if v_check in ('invalid', 'full') and p_needs_transport and v_reg.needs_transport is true
     and p_transport_point_id = v_reg.transport_point_id then
    v_check := 'ok';
  end if;
  if v_check = 'full' and v_is_admin then
    v_check := 'ok';
  end if;
  if v_check = 'required' then
    return jsonb_build_object('outcome', 'transport_required');
  elsif v_check = 'invalid' then
    return jsonb_build_object('outcome', 'invalid_transport');
  elsif v_check = 'full' then
    return jsonb_build_object('outcome', 'transport_full');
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
-- save_transport_point (v2): seat_limit (null = no limit).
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
    insert into public.transport_points (event_id, name_en, name_ar, details_en, details_ar, pickup_time, sort_order, is_active, seat_limit)
    values (
      p_event_id,
      btrim(p_data ->> 'name_en'),
      btrim(p_data ->> 'name_ar'),
      nullif(btrim(coalesce(p_data ->> 'details_en', '')), ''),
      nullif(btrim(coalesce(p_data ->> 'details_ar', '')), ''),
      nullif(p_data ->> 'pickup_time', '')::time,
      coalesce((p_data ->> 'sort_order')::integer, 0),
      coalesce((p_data ->> 'is_active')::boolean, true),
      nullif(p_data ->> 'seat_limit', '')::integer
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
      is_active   = coalesce((p_data ->> 'is_active')::boolean, true),
      seat_limit  = nullif(p_data ->> 'seat_limit', '')::integer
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
                             'is_active', coalesce((p_data ->> 'is_active')::boolean, true),
                             'seat_limit', nullif(p_data ->> 'seat_limit', '')::integer));

  return jsonb_build_object('outcome', case when p_point_id is null then 'created' else 'updated' end, 'id', v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- transport_summary (v2): adds riders who are parents and, per point, the
-- seats held (including tickets waiting for payment) that seat limits use.
-- ---------------------------------------------------------------------------
create or replace function public.transport_summary(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with seats as (
    select r.needs_transport, r.transport_point_id, t.status, p.attendee_type
    from public.registrations r
    join public.tickets t on t.registration_id = r.id
    join public.profiles p on p.id = r.user_id
    where r.event_id = p_event_id and t.status in ('active', 'checked_in', 'pending_payment')
  )
  select jsonb_build_object(
    'needs_transport', (select count(*) from seats where status <> 'pending_payment' and needs_transport is true),
    'own_transport',   (select count(*) from seats where status <> 'pending_payment' and needs_transport is false),
    'unanswered',      (select count(*) from seats where status <> 'pending_payment' and needs_transport is null),
    'parents_on_bus',  (select count(*) from seats where status <> 'pending_payment' and needs_transport is true and attendee_type = 'parent'),
    'points', coalesce((
      select jsonb_object_agg(s.transport_point_id::text, s.n)
      from (select transport_point_id, count(*) as n from seats
            where status <> 'pending_payment' and transport_point_id is not null group by transport_point_id) s
    ), '{}'::jsonb),
    'held', coalesce((
      select jsonb_object_agg(s.transport_point_id::text, s.n)
      from (select transport_point_id, count(*) as n from seats
            where needs_transport is true and transport_point_id is not null group by transport_point_id) s
    ), '{}'::jsonb)
  );
$$;

-- Seats taken per active pickup point of an event (for the booking form).
create or replace function public.transport_point_seats(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(tp.id::text, private.point_seats(tp.id)), '{}'::jsonb)
  from public.transport_points tp
  where tp.event_id = p_event_id and tp.is_active and tp.seat_limit is not null;
$$;

-- ---------------------------------------------------------------------------
-- ticket_summary (v3): the scanner shows parents as such.
-- ---------------------------------------------------------------------------
create or replace function private.ticket_summary(p_ticket_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'ticket_id', t.id,
    'reference', t.reference,
    'ticket_status', t.status,
    'full_name', p.full_name,
    'school_year', p.school_year,
    'attendee_type', p.attendee_type,
    'relation', p.relation,
    'child_name', p.child_name,
    'checked_in_at', c.checked_in_at,
    'faculty_en', f.name_en,
    'faculty_ar', f.name_ar,
    'needs_transport', r.needs_transport,
    'pickup_en', tp.name_en,
    'pickup_ar', tp.name_ar,
    'days', (
      select coalesce(jsonb_agg(e2.kind order by e2.starts_at nulls last), '[]'::jsonb)
      from public.tickets t2
      join public.events e2 on e2.id = t2.event_id
      where t2.user_id = t.user_id and t2.token_hash = t.token_hash
        and t2.status in ('active', 'checked_in')
    )
  )
  from public.tickets t
  join public.profiles p on p.id = t.user_id
  join public.registrations r on r.id = t.registration_id
  left join public.faculties f on f.id = r.faculty_id
  left join public.transport_points tp on tp.id = r.transport_point_id
  left join public.check_ins c on c.ticket_id = t.id
  where t.id = p_ticket_id;
$$;
revoke all on function private.ticket_summary(uuid) from public;

-- ---------------------------------------------------------------------------
-- event_stats (v3): seats held by parents.
-- ---------------------------------------------------------------------------
create or replace function public.event_stats(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'registrations', (select count(*) from public.registrations r where r.event_id = p_event_id),
    'active',        count(*) filter (where t.status = 'active'),
    'checked_in',    count(*) filter (where t.status = 'checked_in'),
    'cancelled',     count(*) filter (where t.status = 'cancelled'),
    'revoked',       count(*) filter (where t.status = 'revoked'),
    'pending_payment', count(*) filter (where t.status = 'pending_payment'),
    'parents',       count(*) filter (where t.status in ('active', 'checked_in', 'pending_payment') and p.attendee_type = 'parent'),
    'capacity',      (select e.capacity from public.events e where e.id = p_event_id),
    'remaining',     greatest((select e.capacity from public.events e where e.id = p_event_id)
                              - count(*) filter (where t.status in ('active', 'checked_in', 'pending_payment')), 0),
    'email_failed',  (select count(*) from public.email_outbox o
                       join public.tickets t2 on t2.id = o.ticket_id
                      where t2.event_id = p_event_id and o.status = 'failed')
  )
  from public.tickets t
  left join public.profiles p on p.id = t.user_id
  where t.event_id = p_event_id;
$$;

-- ---------------------------------------------------------------------------
-- admin_students / admin_orders: attendee type and parent fields (appended,
-- so existing columns keep their positions).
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
  tp.pickup_time      as transport_pickup_time,
  p.certificate_type,
  r.faculty_id,
  f.name_en           as faculty_name_en,
  f.name_ar           as faculty_name_ar,
  r.order_id,
  o.status            as order_status,
  o.amount_egp,
  p.attendee_type,
  p.relation,
  p.child_name,
  p.child_email,
  p.child_school,
  p.child_grade,
  p.occupation,
  p.education_level,
  p.heard_from,
  p.interests
from public.registrations r
join public.profiles p on p.id = r.user_id
join public.tickets t on t.registration_id = r.id
left join public.check_ins c on c.ticket_id = t.id
left join public.transport_points tp on tp.id = r.transport_point_id
left join public.faculties f on f.id = r.faculty_id
left join public.orders o on o.id = r.order_id;

revoke all on public.admin_students from anon, authenticated;
grant select on public.admin_students to service_role;

create or replace view public.admin_orders
with (security_invoker = true)
as
select
  o.id                as order_id,
  o.user_id,
  o.includes_summit,
  o.summit_bus,
  o.includes_workshop,
  o.workshop_bus,
  o.amount_egp,
  o.status,
  o.hold_expires_at,
  o.receipt_path,
  o.receipt_uploaded_at,
  o.payer_note,
  o.review_note,
  o.reviewed_at,
  o.paid_at,
  o.created_at,
  p.full_name,
  p.email,
  p.phone,
  p.school_name,
  p.school_year,
  (select t.reference from public.registrations r join public.tickets t on t.registration_id = r.id
    where r.order_id = o.id limit 1) as reference,
  p.attendee_type
from public.orders o
join public.profiles p on p.id = o.user_id;

revoke all on public.admin_orders from anon, authenticated;
grant select on public.admin_orders to service_role;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.book_parent_ticket(uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, text, text[], text, boolean, boolean, boolean, uuid, text, bytea, text)',
    'public.transport_point_seats(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

commit;

-- Verify: should return one row, 'book_parent_ticket'.
select proname from pg_proc where proname = 'book_parent_ticket';
