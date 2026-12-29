-- =============================================================================
-- Bousla Summit — one-time upgrade: staff promo codes (29 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Needs upgrade-2026-12-29-staff-workshop-tickets.sql first. Lets you make promo
-- codes for staff, each with its own bus price, so staff register themselves.
-- Runs in one transaction. Safe to run again. Run it just before or after
-- deploying: school codes, bookings and staff tickets keep working either way.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — staff register themselves with a staff promo code
--
-- Replaces the admin's "Add staff" form (20261229000100). An organiser makes a
-- promo code for staff and shares it; staff open the register page, enter the
-- code and sign themselves up for the workshop day.
--
-- * promo_batches.kind: 'discount' (school codes, as before) or 'staff'.
--   A code's kind never changes.
-- * promo_batches.bus_price_egp: what staff pay for the bus with this code.
--   The workshop itself is free. Editable; applies to people who register
--   from then on. (discount_kind / discount_value are not used for staff.)
-- * A staff code never works in the student form (it would otherwise give a
--   discount there): the answer is 'staff_code', so the form can point to the
--   staff one. A school code never works in the staff form.
-- * register_staff: the staff member's own registration. The code is what lets
--   them in, so it works while public registration is closed. Uses, expiry and
--   on/off are the same as for school codes. Everything else is as before: one
--   workshop seat each, bus and faculty limits, InstaPay hold when the bus
--   costs something, no scanner or admin access.
-- * Removed: book_staff_ticket, save_staff_bus_price and
--   payment_settings.staff_bus_price_egp. Staff already added keep their tickets.
-- * Same security model as before: SECURITY DEFINER, empty search_path,
--   service_role only.

alter table public.promo_batches
  add column if not exists kind text not null default 'discount',
  add column if not exists bus_price_egp integer;
alter table public.promo_batches drop constraint if exists promo_batches_kind_check;
alter table public.promo_batches add constraint promo_batches_kind_check check (
  (kind = 'discount' and bus_price_egp is null)
  or (kind = 'staff' and bus_price_egp is not null and bus_price_egp between 0 and 100000)
);

-- ---------------------------------------------------------------------------
-- Checking a code, for one kind of form
-- Outcomes: valid | invalid | expired | used_up | already_used | staff_code
-- ---------------------------------------------------------------------------
create or replace function private.check_promo_kind(p_user_id uuid, p_code text, p_lock boolean, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code   text := private.normalize_promo_code(p_code);
  v_row    record;
begin
  if v_code is null then
    return jsonb_build_object('outcome', 'invalid');
  end if;

  if p_lock then
    perform 1 from public.promo_codes c where c.code = v_code for update;
  end if;

  select c.id, c.code, c.is_active as code_active, b.is_active as batch_active, b.expires_at,
         b.discount_kind, b.discount_value, b.uses_per_code, b.kind, b.bus_price_egp
    into v_row
    from public.promo_codes c
    join public.promo_batches b on b.id = c.batch_id
   where c.code = v_code;

  if not found or not v_row.code_active or not v_row.batch_active then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  if v_row.kind <> p_kind then
    return jsonb_build_object('outcome', case when v_row.kind = 'staff' then 'staff_code' else 'invalid' end);
  end if;
  if v_row.expires_at is not null and now() >= v_row.expires_at then
    return jsonb_build_object('outcome', 'expired');
  end if;
  if p_user_id is not null and exists (
    select 1 from public.orders o
     where o.promo_code_id = v_row.id and o.user_id = p_user_id
       and o.status in ('awaiting_payment', 'in_review', 'paid')
  ) then
    return jsonb_build_object('outcome', 'already_used');
  end if;
  if private.promo_uses(v_row.id) >= v_row.uses_per_code then
    return jsonb_build_object('outcome', 'used_up');
  end if;

  return jsonb_build_object(
    'outcome', 'valid',
    'code_id', v_row.id,
    'code', v_row.code,
    'discount_kind', v_row.discount_kind,
    'discount_value', v_row.discount_value,
    'bus_price_egp', v_row.bus_price_egp
  );
end;
$$;
revoke all on function private.check_promo_kind(uuid, text, boolean, text) from public;

-- The student form (book_tickets and "Apply") keeps calling this one.
create or replace function private.check_promo(p_user_id uuid, p_code text, p_lock boolean)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.check_promo_kind(p_user_id, p_code, p_lock, 'discount') - 'bus_price_egp';
$$;
revoke all on function private.check_promo(uuid, text, boolean) from public;

-- The staff form's "Continue". Outcomes: valid (+ code, bus_price_egp) |
-- invalid | expired | used_up | already_used
create or replace function public.check_staff_code(p_user_id uuid, p_code text)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select private.check_promo_kind(p_user_id, p_code, false, 'staff') - 'code_id' - 'discount_kind' - 'discount_value';
$$;

-- ---------------------------------------------------------------------------
-- Admin: lists carry a kind and a bus price
-- ---------------------------------------------------------------------------
create or replace function private.promo_batch_problem(p_data jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_kind  text := p_data ->> 'discount_kind';
  v_value integer;
  v_uses  integer;
  v_bus   integer;
begin
  if char_length(btrim(coalesce(p_data ->> 'name', ''))) not between 2 and 120 then
    return 'name';
  end if;
  if v_kind is null or v_kind not in ('percent', 'amount') then
    return 'discount_kind';
  end if;
  begin
    v_value := (p_data ->> 'discount_value')::integer;
    v_uses := coalesce((p_data ->> 'uses_per_code')::integer, 1);
  exception when others then
    return 'discount_value';
  end;
  if v_value is null or v_value < 1 or v_value > 100000 or (v_kind = 'percent' and v_value > 100) then
    return 'discount_value';
  end if;
  if v_uses < 1 or v_uses > 10000 then
    return 'uses_per_code';
  end if;
  if coalesce(p_data ->> 'kind', 'discount') not in ('discount', 'staff') then
    return 'kind';
  end if;
  if p_data ->> 'kind' = 'staff' then
    begin
      v_bus := (p_data ->> 'bus_price_egp')::integer;
    exception when others then
      return 'bus_price_egp';
    end;
    if v_bus is null or v_bus < 0 or v_bus > 100000 then
      return 'bus_price_egp';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function private.promo_batch_problem(jsonb) from public;

create or replace function public.create_promo_batch(p_admin_id uuid, p_data jsonb, p_codes text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problem text;
  v_codes   text[];
  v_taken   text[];
  v_id      uuid;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  v_problem := private.promo_batch_problem(p_data);
  if v_problem is not null then
    return jsonb_build_object('outcome', 'invalid', 'field', v_problem);
  end if;

  select coalesce(array_agg(distinct c), array[]::text[]) into v_codes
    from (select private.normalize_promo_code(x) as c from unnest(coalesce(p_codes, array[]::text[])) x) s
   where c is not null;
  if cardinality(v_codes) = 0 or cardinality(v_codes) > 1000
     or exists (select 1 from unnest(v_codes) c where c !~ '^[A-Z0-9][A-Z0-9-]{2,38}[A-Z0-9]$') then
    return jsonb_build_object('outcome', 'invalid', 'field', 'codes');
  end if;

  select coalesce(array_agg(c.code order by c.code), array[]::text[]) into v_taken
    from public.promo_codes c where c.code = any (v_codes);
  if cardinality(v_taken) > 0 then
    return jsonb_build_object('outcome', 'code_taken', 'codes', to_jsonb(v_taken));
  end if;

  insert into public.promo_batches (name, discount_kind, discount_value, uses_per_code, expires_at, is_active, created_by, kind, bus_price_egp)
  values (
    btrim(p_data ->> 'name'),
    p_data ->> 'discount_kind',
    (p_data ->> 'discount_value')::integer,
    coalesce((p_data ->> 'uses_per_code')::integer, 1),
    nullif(p_data ->> 'expires_at', '')::timestamptz,
    coalesce((p_data ->> 'is_active')::boolean, true),
    p_admin_id,
    coalesce(p_data ->> 'kind', 'discount'),
    case when p_data ->> 'kind' = 'staff' then (p_data ->> 'bus_price_egp')::integer end
  )
  returning id into v_id;

  insert into public.promo_codes (batch_id, code)
  select v_id, c from unnest(v_codes) c;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_batch.create', 'promo_batch', v_id::text,
          jsonb_build_object('name', btrim(p_data ->> 'name'), 'discount_kind', p_data ->> 'discount_kind',
                             'discount_value', (p_data ->> 'discount_value')::integer,
                             'uses_per_code', coalesce((p_data ->> 'uses_per_code')::integer, 1),
                             'kind', coalesce(p_data ->> 'kind', 'discount'),
                             'bus_price_egp', case when p_data ->> 'kind' = 'staff' then (p_data ->> 'bus_price_egp')::integer end,
                             'count', cardinality(v_codes)));

  return jsonb_build_object('outcome', 'created', 'id', v_id, 'count', cardinality(v_codes));
end;
$$;

create or replace function public.update_promo_batch(p_admin_id uuid, p_batch_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problem text;
  v_kind    text;
  v_data    jsonb;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  -- What a code is for never changes: students may already have used it.
  select b.kind into v_kind from public.promo_batches b where b.id = p_batch_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  v_data := p_data || jsonb_build_object('kind', v_kind);
  v_problem := private.promo_batch_problem(v_data);
  if v_problem is not null then
    return jsonb_build_object('outcome', 'invalid', 'field', v_problem);
  end if;

  update public.promo_batches set
    name           = btrim(p_data ->> 'name'),
    discount_kind  = p_data ->> 'discount_kind',
    discount_value = (p_data ->> 'discount_value')::integer,
    uses_per_code  = coalesce((p_data ->> 'uses_per_code')::integer, 1),
    expires_at     = nullif(p_data ->> 'expires_at', '')::timestamptz,
    is_active      = coalesce((p_data ->> 'is_active')::boolean, true),
    bus_price_egp  = case when v_kind = 'staff' then (p_data ->> 'bus_price_egp')::integer end,
    updated_at     = now()
  where id = p_batch_id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_batch.update', 'promo_batch', p_batch_id::text,
          jsonb_build_object('name', btrim(p_data ->> 'name'), 'discount_kind', p_data ->> 'discount_kind',
                             'discount_value', (p_data ->> 'discount_value')::integer,
                             'uses_per_code', coalesce((p_data ->> 'uses_per_code')::integer, 1),
                             'bus_price_egp', case when v_kind = 'staff' then (p_data ->> 'bus_price_egp')::integer end,
                             'expires_at', nullif(p_data ->> 'expires_at', ''),
                             'is_active', coalesce((p_data ->> 'is_active')::boolean, true)));

  return jsonb_build_object('outcome', 'updated');
end;
$$;

create or replace view public.admin_promo_batches
with (security_invoker = true)
as
select
  b.id,
  b.name,
  b.discount_kind,
  b.discount_value,
  b.uses_per_code,
  b.expires_at,
  b.is_active,
  b.created_at,
  (select count(*) from public.promo_codes c where c.batch_id = b.id)::integer as code_count,
  (select count(*) from public.orders o join public.promo_codes c on c.id = o.promo_code_id
    where c.batch_id = b.id and o.status in ('awaiting_payment', 'in_review', 'paid'))::integer as use_count,
  (select count(*) from public.orders o join public.promo_codes c on c.id = o.promo_code_id
    where c.batch_id = b.id and o.status = 'paid')::integer as paid_count,
  (select coalesce(sum(o.discount_egp), 0) from public.orders o join public.promo_codes c on c.id = o.promo_code_id
    where c.batch_id = b.id and o.status = 'paid')::integer as discount_given_egp,
  (select count(*) from public.orders o join public.promo_codes c on c.id = o.promo_code_id
    where c.batch_id = b.id)::integer as ever_used_count,
  (b.expires_at is not null and b.expires_at <= now()) as is_expired,
  b.kind,
  b.bus_price_egp
from public.promo_batches b;

revoke all on public.admin_promo_batches from anon, authenticated;
grant select on public.admin_promo_batches to service_role;

-- ---------------------------------------------------------------------------
-- register_staff
--
-- Outcomes: booked | event_not_found | pending_order | already_registered |
--   wrong_audience | promo_invalid | promo_expired | promo_used_up |
--   promo_already_used | sold_out | transport_required | invalid_transport |
--   transport_full | invalid_faculty | faculty_full | retry
-- ---------------------------------------------------------------------------
create or replace function public.register_staff(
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
  p_token_ciphertext   text,
  p_promo_code         text,
  p_privacy_ack        boolean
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
  v_promo     jsonb;
begin
  if p_user_id is null or p_email is null or p_workshop_event_id is null then
    raise exception 'missing required argument' using errcode = '22023';
  end if;
  if p_privacy_ack is not true then
    raise exception 'privacy acknowledgement required' using errcode = '22023';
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

  -- The staff code is what lets someone in. Checked under a row lock so two
  -- people can't share its last use.
  v_promo := private.check_promo_kind(p_user_id, p_promo_code, true, 'staff');
  if v_promo ->> 'outcome' <> 'valid' then
    return jsonb_build_object('outcome', 'promo_' || (v_promo ->> 'outcome'));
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
  select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
  v_amount := case when v_needs then (v_promo ->> 'bus_price_egp')::integer else 0 end;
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
      preferred_locale = excluded.preferred_locale,
      privacy_ack_at   = excluded.privacy_ack_at;

    insert into public.orders (user_id, includes_summit, summit_bus, includes_workshop, workshop_bus,
                               amount_egp, status, hold_expires_at, paid_at, promo_code_id)
    values (p_user_id, false, false, true, coalesce(v_needs, false),
            v_amount, case when v_amount = 0 then 'paid' else 'awaiting_payment' end, v_expires,
            case when v_amount = 0 then now() end, (v_promo ->> 'code_id')::uuid)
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

drop function if exists public.book_staff_ticket(uuid, uuid, text, uuid, text, text, text, boolean, uuid, uuid, text, bytea, text);
drop function if exists public.save_staff_bus_price(uuid, integer);
alter table public.payment_settings drop column if exists staff_bus_price_egp;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
do $$
declare
  f text;
begin
  foreach f in array array[
    'public.check_staff_code(uuid, text)',
    'public.create_promo_batch(uuid, jsonb, text[])',
    'public.update_promo_batch(uuid, uuid, jsonb)',
    'public.register_staff(uuid, text, uuid, text, text, text, boolean, uuid, uuid, text, bytea, text, text, boolean)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

commit;

-- Verify: should return "staff codes ready".
select 'staff codes ready' as result from pg_proc where proname = 'register_staff';
