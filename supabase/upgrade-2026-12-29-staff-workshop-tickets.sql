-- =============================================================================
-- Bousla Summit — one-time upgrade: free workshop tickets for staff (29 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Lets admins add staff to the workshop day for free, paying only for the bus
-- (50 EGP, editable in Admin → Payments). Runs in one transaction. Safe to run
-- again. Safe before or after deploying: until it is run, the "Staff" tab says
-- it needs this file and everything else keeps working.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — free workshop tickets for staff
--
-- Organisers add event staff to the workshop day from the admin panel. The
-- workshop is free for them; only the bus is paid, at its own price.
--
-- * profiles.attendee_type = 'staff'. Staff have no school, grade or
--   governorate: only a name, an email and an optional phone.
--   This says what kind of ticket someone holds. It gives no access to the
--   scanner or the admin panel (that stays in user_roles).
-- * payment_settings.staff_bus_price_egp: what staff pay for the bus (50).
-- * book_staff_ticket: admins only, workshop day only. Works while public
--   registration is closed. A staff ticket uses one seat of the workshop's
--   capacity, and one of the faculty and the pickup point when chosen.
-- * Without the bus (or with a bus price of 0) the ticket is active at once.
--   With it, the usual InstaPay payment and seat hold apply.
-- * While someone holds a staff ticket, the public form can't turn them into
--   a student or parent (which would also give them a bundle discount).
-- * Same security model as before: SECURITY DEFINER, empty search_path,
--   service_role only, roles re-checked in the database.

-- ---------------------------------------------------------------------------
-- profiles: staff
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_attendee_type_check;
alter table public.profiles add constraint profiles_attendee_type_check
  check (attendee_type in ('student', 'parent', 'staff'));

alter table public.profiles alter column governorate drop not null;
alter table public.profiles drop constraint if exists profiles_attendee_fields;
alter table public.profiles add constraint profiles_attendee_fields check (
  case attendee_type
    when 'student' then school_name is not null and school_year is not null and governorate is not null
    when 'parent' then relation is not null and child_name is not null and phone is not null and governorate is not null
    else true
  end
);

create or replace function private.profiles_staff_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.attendee_type = 'staff' and new.attendee_type <> 'staff' and exists (
    select 1 from public.tickets t
     where t.user_id = new.id and t.status in ('active', 'checked_in', 'pending_payment')
  ) then
    raise exception 'staff_ticket_held' using errcode = 'P0001',
      hint = 'This person holds a staff ticket. Cancel it first.';
  end if;
  return new;
end;
$$;
revoke all on function private.profiles_staff_guard() from public;

drop trigger if exists profiles_staff_guard on public.profiles;
create trigger profiles_staff_guard before update of attendee_type on public.profiles
  for each row execute function private.profiles_staff_guard();

-- ---------------------------------------------------------------------------
-- The staff bus price
-- ---------------------------------------------------------------------------
alter table public.payment_settings
  add column if not exists staff_bus_price_egp integer not null default 50
    check (staff_bus_price_egp between 0 and 100000);
insert into public.payment_settings (id) values (true) on conflict do nothing;

-- A new price applies to staff added from now on.
-- Outcomes: updated | forbidden | invalid
create or replace function public.save_staff_bus_price(p_admin_id uuid, p_price integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_price is null or p_price < 0 or p_price > 100000 then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  select ps.staff_bus_price_egp into v_before from public.payment_settings ps where ps.id for update;
  update public.payment_settings set staff_bus_price_egp = p_price where id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'payments.update_staff_bus_price', 'payment_settings', null,
          jsonb_build_object('before', v_before, 'after', p_price));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- book_staff_ticket: an admin gives one person a free workshop ticket.
--
-- Outcomes: booked | forbidden | event_not_found | pending_order |
--   already_registered | wrong_audience | sold_out | transport_required |
--   invalid_transport | transport_full | invalid_faculty | faculty_full | retry
-- ---------------------------------------------------------------------------
create or replace function public.book_staff_ticket(
  p_admin_id           uuid,
  p_user_id            uuid,
  p_email              text,
  p_workshop_event_id  uuid,
  p_full_name          text,
  p_phone              text,
  p_locale             text,
  p_bus                boolean,
  p_point_id           uuid,
  p_faculty_id         uuid,
  p_reference          text,
  p_token_hash         bytea,
  p_token_ciphertext   text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event     public.events%rowtype;
  v_existing  record;
  v_faculty   public.faculties%rowtype;
  v_check     text;
  v_needs     boolean;
  v_point     uuid;
  v_amount    integer := 0;
  v_hold      integer;
  v_order     uuid;
  v_reg       uuid;
  v_expires   timestamptz;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_user_id is null or p_email is null or p_workshop_event_id is null then
    raise exception 'missing required argument' using errcode = '22023';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'unknown user' using errcode = '22023';
  end if;

  perform private.expire_order_holds();

  select * into v_event from public.events e
   where e.id = p_workshop_event_id and e.kind = 'workshop' and e.is_published
   for update;
  if not found then
    return jsonb_build_object('outcome', 'event_not_found', 'day', 'workshop');
  end if;

  if exists (select 1 from public.orders o where o.user_id = p_user_id and o.status in ('awaiting_payment', 'in_review')) then
    return jsonb_build_object('outcome', 'pending_order');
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
    return jsonb_build_object('outcome', 'already_registered', 'day', 'workshop', 'ticket_status', v_existing.status);
  end if;

  -- One account is one kind of attendee: someone with a student or parent
  -- ticket for the summit keeps it.
  if exists (
    select 1 from public.tickets t where t.user_id = p_user_id and t.status in ('active', 'checked_in', 'pending_payment')
  ) then
    return jsonb_build_object('outcome', 'wrong_audience');
  end if;

  if private.allocated_seats(v_event.id) >= v_event.capacity then
    return jsonb_build_object('outcome', 'sold_out', 'day', 'workshop');
  end if;

  -- Transport: asked only when the day has active pickup points.
  if exists (select 1 from public.transport_points tp where tp.event_id = v_event.id and tp.is_active) then
    v_check := private.check_transport_choice(v_event.id, p_bus, p_point_id);
    if v_check = 'required' then
      return jsonb_build_object('outcome', 'transport_required', 'day', 'workshop');
    elsif v_check = 'invalid' then
      return jsonb_build_object('outcome', 'invalid_transport', 'day', 'workshop');
    elsif v_check = 'full' then
      return jsonb_build_object('outcome', 'transport_full', 'day', 'workshop');
    end if;
    v_needs := p_bus;
    v_point := case when p_bus then p_point_id end;
  end if;

  -- Faculty: optional for staff.
  if p_faculty_id is not null then
    select * into v_faculty from public.faculties f
     where f.id = p_faculty_id and f.event_id = v_event.id and f.is_active;
    if not found then
      return jsonb_build_object('outcome', 'invalid_faculty', 'day', 'workshop');
    end if;
    if v_faculty.capacity is not null and private.faculty_seats(v_faculty.id) >= v_faculty.capacity then
      return jsonb_build_object('outcome', 'faculty_full', 'day', 'workshop');
    end if;
  end if;

  insert into public.payment_settings (id) values (true) on conflict do nothing;
  select ps.hold_hours, case when v_needs then ps.staff_bus_price_egp else 0 end
    into v_hold, v_amount
    from public.payment_settings ps where ps.id;
  v_expires := case when v_amount = 0 then null else now() + make_interval(hours => v_hold) end;

  begin
    insert into public.profiles as p (id, email, attendee_type, full_name, phone, preferred_locale, privacy_ack_at)
    values (p_user_id, p_email, 'staff', btrim(p_full_name), nullif(btrim(coalesce(p_phone, '')), ''),
            coalesce(p_locale, 'en'), now())
    on conflict (id) do update set
      email            = excluded.email,
      attendee_type    = 'staff',
      full_name        = excluded.full_name,
      phone            = excluded.phone,
      school_name      = null,
      school_year      = null,
      certificate_type = null,
      governorate      = null,
      relation         = null,
      child_name       = null,
      child_school     = null,
      child_grade      = null,
      occupation       = null,
      education_level  = null,
      heard_from       = null,
      interests        = null,
      preferred_locale = excluded.preferred_locale;

    insert into public.orders (user_id, includes_summit, summit_bus, includes_workshop, workshop_bus,
                               amount_egp, status, hold_expires_at, paid_at)
    values (p_user_id, false, false, true, coalesce(v_needs, false),
            v_amount, case when v_amount = 0 then 'paid' else 'awaiting_payment' end, v_expires,
            case when v_amount = 0 then now() end)
    returning id into v_order;

    insert into public.registrations (event_id, user_id, order_id, faculty_id, needs_transport, transport_point_id, transport_updated_at)
    values (v_event.id, p_user_id, v_order, p_faculty_id, v_needs, v_point, case when v_needs is null then null else now() end)
    returning id into v_reg;

    insert into public.tickets (registration_id, event_id, user_id, reference, token_hash, token_ciphertext, status)
    values (v_reg, v_event.id, p_user_id, p_reference, p_token_hash, p_token_ciphertext,
            case when v_amount = 0 then 'active' else 'pending_payment' end);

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
-- Grants: service_role only
-- ---------------------------------------------------------------------------
revoke all on function public.save_staff_bus_price(uuid, integer) from public, anon, authenticated;
grant execute on function public.save_staff_bus_price(uuid, integer) to service_role;
revoke all on function public.book_staff_ticket(uuid, uuid, text, uuid, text, text, text, boolean, uuid, uuid, text, bytea, text) from public, anon, authenticated;
grant execute on function public.book_staff_ticket(uuid, uuid, text, uuid, text, text, text, boolean, uuid, uuid, text, bytea, text) to service_role;

commit;

-- Verify: should return 50 (the staff bus price in EGP).
select staff_bus_price_egp from public.payment_settings;
