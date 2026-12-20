-- =============================================================================
-- Bousla Summit — one-time upgrade: school promo codes (21 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds promo code lists (admin → Promo codes), lets students type a code in
-- the booking form, and shows the code and discount on the payments screen.
-- Runs in one transaction: if anything fails, nothing is applied. Run it
-- BEFORE deploying the matching website version (the booking form sends the
-- code to book_tickets). The current website keeps working after it runs.
-- Run it once.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — school promo codes
--
-- Organisers make lists of promo codes (for example one list per school) and
-- send them out. A student types a code in the booking form and gets the
-- list's discount: a percentage (100% = free entry) or a fixed amount in EGP.
--
-- * promo_batches: one list. Holds the discount, how many bookings each code
--   may be used for, an optional expiry and an on/off switch.
-- * promo_codes: the codes of a list. Codes are unique (stored upper-case)
--   and can be switched off one by one.
-- * orders.promo_code_id / orders.discount_egp: the code a booking used and
--   what it took off. amount_egp stays the amount the student pays.
-- * A code is "in use" while a booking that used it is waiting for payment,
--   in review or paid. Expired or cancelled bookings give the use back.
-- * A student can use the same code once (codes with several uses are for
--   several students).
-- * A booking that comes to 0 EGP after the discount is paid at once: the
--   ticket is active and there is no InstaPay step.
-- * Parents' summit tickets don't take codes (codes go to schools).
-- * Same security model as before: SECURITY DEFINER, empty search_path,
--   service_role only, roles re-checked in the database.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.promo_batches (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(btrim(name)) between 2 and 120),
  discount_kind   text not null check (discount_kind in ('percent', 'amount')),
  discount_value  integer not null check (
    discount_value between 1 and 100000 and (discount_kind <> 'percent' or discount_value <= 100)
  ),
  uses_per_code   integer not null default 1 check (uses_per_code between 1 and 10000),
  expires_at      timestamptz,
  is_active       boolean not null default true,
  created_by      uuid references auth.users (id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table public.promo_codes (
  id          uuid primary key default gen_random_uuid(),
  batch_id    uuid not null references public.promo_batches (id) on delete cascade,
  code        text not null check (code ~ '^[A-Z0-9][A-Z0-9-]{2,38}[A-Z0-9]$'),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create unique index promo_codes_code_key on public.promo_codes (code);
create index promo_codes_batch_idx on public.promo_codes (batch_id);

alter table public.orders
  add column promo_code_id uuid references public.promo_codes (id) on delete restrict,
  add column discount_egp  integer not null default 0 check (discount_egp between 0 and 100000);

create index orders_promo_code_idx on public.orders (promo_code_id) where promo_code_id is not null;

alter table public.promo_batches enable row level security;
alter table public.promo_codes   enable row level security;
revoke all on public.promo_batches from anon, authenticated;
revoke all on public.promo_codes   from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Bookings currently using a code (waiting for payment, in review or paid).
create or replace function private.promo_uses(p_code_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.orders o
   where o.promo_code_id = p_code_id and o.status in ('awaiting_payment', 'in_review', 'paid');
$$;
revoke all on function private.promo_uses(uuid) from public;

-- What a discount takes off an amount (never more than the amount).
create or replace function private.promo_discount(p_kind text, p_value integer, p_amount integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select least(
    greatest(p_amount, 0),
    case p_kind
      when 'percent' then round(greatest(p_amount, 0) * least(greatest(p_value, 0), 100) / 100.0)::integer
      else greatest(p_value, 0)
    end);
$$;
revoke all on function private.promo_discount(text, integer, integer) from public;

-- Upper-case, no spaces: "nile 2027" and "NILE2027" are the same code.
create or replace function private.normalize_promo_code(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select nullif(upper(regexp_replace(coalesce(p_code, ''), '\s+', '', 'g')), '');
$$;
revoke all on function private.normalize_promo_code(text) from public;

-- Checks a code for one student (p_user_id may be null before an account
-- exists). With p_lock, locks the code row so concurrent bookings serialise.
-- Outcomes: valid | invalid | expired | used_up | already_used
create or replace function private.check_promo(p_user_id uuid, p_code text, p_lock boolean)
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
         b.discount_kind, b.discount_value, b.uses_per_code
    into v_row
    from public.promo_codes c
    join public.promo_batches b on b.id = c.batch_id
   where c.code = v_code;

  if not found or not v_row.code_active or not v_row.batch_active then
    return jsonb_build_object('outcome', 'invalid');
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
    'discount_value', v_row.discount_value
  );
end;
$$;
revoke all on function private.check_promo(uuid, text, boolean) from public;

-- ---------------------------------------------------------------------------
-- check_promo_code: the booking form's "Apply" button. Never reveals which
-- list a code belongs to.
-- Outcomes: valid (+ code, discount_kind, discount_value) | invalid |
--   expired | used_up | already_used
-- ---------------------------------------------------------------------------
create or replace function public.check_promo_code(p_user_id uuid, p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r jsonb := private.check_promo(p_user_id, p_code, false);
begin
  return r - 'code_id';
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: lists and codes
-- ---------------------------------------------------------------------------

-- Validates a list's fields; null when fine, else the field that's wrong.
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
  return null;
end;
$$;
revoke all on function private.promo_batch_problem(jsonb) from public;

-- create_promo_batch(admin, data, codes)
-- data: name, discount_kind, discount_value, uses_per_code, expires_at, is_active
-- codes: the codes to create (already generated or typed by the organiser).
-- Outcomes: created (+ id, count) | forbidden | invalid (+ field) |
--   code_taken (+ codes: the ones that already exist)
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

  insert into public.promo_batches (name, discount_kind, discount_value, uses_per_code, expires_at, is_active, created_by)
  values (
    btrim(p_data ->> 'name'),
    p_data ->> 'discount_kind',
    (p_data ->> 'discount_value')::integer,
    coalesce((p_data ->> 'uses_per_code')::integer, 1),
    nullif(p_data ->> 'expires_at', '')::timestamptz,
    coalesce((p_data ->> 'is_active')::boolean, true),
    p_admin_id
  )
  returning id into v_id;

  insert into public.promo_codes (batch_id, code)
  select v_id, c from unnest(v_codes) c;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_batch.create', 'promo_batch', v_id::text,
          jsonb_build_object('name', btrim(p_data ->> 'name'), 'discount_kind', p_data ->> 'discount_kind',
                             'discount_value', (p_data ->> 'discount_value')::integer,
                             'uses_per_code', coalesce((p_data ->> 'uses_per_code')::integer, 1),
                             'count', cardinality(v_codes)));

  return jsonb_build_object('outcome', 'created', 'id', v_id, 'count', cardinality(v_codes));
end;
$$;

-- add_promo_codes(admin, batch, codes): more codes for an existing list.
-- Outcomes: created (+ count) | forbidden | not_found | invalid | code_taken
create or replace function public.add_promo_codes(p_admin_id uuid, p_batch_id uuid, p_codes text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_codes text[];
  v_taken text[];
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  perform 1 from public.promo_batches b where b.id = p_batch_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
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

  insert into public.promo_codes (batch_id, code) select p_batch_id, c from unnest(v_codes) c;
  update public.promo_batches set updated_at = now() where id = p_batch_id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_batch.add_codes', 'promo_batch', p_batch_id::text,
          jsonb_build_object('count', cardinality(v_codes)));

  return jsonb_build_object('outcome', 'created', 'count', cardinality(v_codes));
end;
$$;

-- update_promo_batch(admin, batch, data): name, discount, uses, expiry, on/off.
-- A new discount applies to bookings made from now on; earlier bookings keep
-- what they were charged.
-- Outcomes: updated | forbidden | not_found | invalid (+ field)
create or replace function public.update_promo_batch(p_admin_id uuid, p_batch_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_problem text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  v_problem := private.promo_batch_problem(p_data);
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
    updated_at     = now()
  where id = p_batch_id;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_batch.update', 'promo_batch', p_batch_id::text,
          jsonb_build_object('name', btrim(p_data ->> 'name'), 'discount_kind', p_data ->> 'discount_kind',
                             'discount_value', (p_data ->> 'discount_value')::integer,
                             'uses_per_code', coalesce((p_data ->> 'uses_per_code')::integer, 1),
                             'expires_at', nullif(p_data ->> 'expires_at', ''),
                             'is_active', coalesce((p_data ->> 'is_active')::boolean, true)));

  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- delete_promo_batch: only while none of its codes was ever used on a booking
-- (switch the list off instead).
-- Outcomes: deleted | forbidden | not_found | in_use (+ count)
create or replace function public.delete_promo_batch(p_admin_id uuid, p_batch_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name  text;
  v_used  integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  select b.name into v_name from public.promo_batches b where b.id = p_batch_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select count(*) into v_used from public.orders o
    join public.promo_codes c on c.id = o.promo_code_id
   where c.batch_id = p_batch_id;
  if v_used > 0 then
    return jsonb_build_object('outcome', 'in_use', 'count', v_used);
  end if;

  delete from public.promo_batches where id = p_batch_id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_batch.delete', 'promo_batch', p_batch_id::text, jsonb_build_object('name', v_name));

  return jsonb_build_object('outcome', 'deleted');
end;
$$;

-- set_promo_code_active: switch one code on or off.
-- Outcomes: updated | forbidden | not_found
create or replace function public.set_promo_code_active(p_admin_id uuid, p_code_id uuid, p_active boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  update public.promo_codes set is_active = coalesce(p_active, false)
   where id = p_code_id
  returning code into v_code;
  if v_code is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, case when p_active then 'promo_code.enable' else 'promo_code.disable' end,
          'promo_code', p_code_id::text, jsonb_build_object('code', v_code));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- delete_promo_code: only a code no booking ever used.
-- Outcomes: deleted | forbidden | not_found | in_use
create or replace function public.delete_promo_code(p_admin_id uuid, p_code_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  select c.code into v_code from public.promo_codes c where c.id = p_code_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if exists (select 1 from public.orders o where o.promo_code_id = p_code_id) then
    return jsonb_build_object('outcome', 'in_use');
  end if;
  delete from public.promo_codes where id = p_code_id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'promo_code.delete', 'promo_code', p_code_id::text, jsonb_build_object('code', v_code));
  return jsonb_build_object('outcome', 'deleted');
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin views
-- ---------------------------------------------------------------------------

-- One row per list, with totals.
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
  (b.expires_at is not null and b.expires_at <= now()) as is_expired
from public.promo_batches b;

revoke all on public.admin_promo_batches from anon, authenticated;
grant select on public.admin_promo_batches to service_role;

-- One row per code, with who is using it.
create or replace view public.admin_promo_codes
with (security_invoker = true)
as
select
  c.id,
  c.batch_id,
  c.code,
  c.is_active,
  c.created_at,
  (select count(*) from public.orders o
    where o.promo_code_id = c.id and o.status in ('awaiting_payment', 'in_review', 'paid'))::integer as use_count,
  (select count(*) from public.orders o where o.promo_code_id = c.id)::integer as ever_used_count,
  (select string_agg(p.full_name, ', ' order by o.created_at)
     from public.orders o join public.profiles p on p.id = o.user_id
    where o.promo_code_id = c.id and o.status in ('awaiting_payment', 'in_review', 'paid')) as used_by
from public.promo_codes c;

revoke all on public.admin_promo_codes from anon, authenticated;
grant select on public.admin_promo_codes to service_role;

-- Payments: show the code and discount next to each booking.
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
  p.attendee_type,
  (select c.code from public.promo_codes c where c.id = o.promo_code_id) as promo_code,
  o.discount_egp
from public.orders o
join public.profiles p on p.id = o.user_id;

revoke all on public.admin_orders from anon, authenticated;
grant select on public.admin_orders to service_role;

-- ---------------------------------------------------------------------------
-- book_tickets (v3): takes an optional promo code (last argument).
-- New outcomes: promo_invalid | promo_expired | promo_used_up |
--   promo_already_used. The result carries discount_egp.
-- ---------------------------------------------------------------------------
drop function if exists public.book_tickets(uuid, text, uuid, uuid, boolean, boolean, text, text, text, text, text, text, text, boolean, boolean, boolean, uuid, boolean, uuid, uuid, text, bytea, text);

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
  p_token_ciphertext    text,
  p_promo_code          text default null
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
  v_promo      jsonb;
  v_promo_id   uuid;
  v_discount   integer := 0;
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

  -- Promo code: checked (and its row locked) only when there is something
  -- to pay. A booking that comes to 0 after the discount is paid at once.
  if private.normalize_promo_code(p_promo_code) is not null and v_amount > 0 then
    v_promo := private.check_promo(p_user_id, p_promo_code, true);
    if v_promo ->> 'outcome' <> 'valid' then
      return jsonb_build_object('outcome', 'promo_' || (v_promo ->> 'outcome'));
    end if;
    v_promo_id := (v_promo ->> 'code_id')::uuid;
    v_discount := private.promo_discount(v_promo ->> 'discount_kind', (v_promo ->> 'discount_value')::integer, v_amount);
    v_amount := v_amount - v_discount;
  end if;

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
                               amount_egp, status, hold_expires_at, paid_at, promo_code_id, discount_egp)
    values (p_user_id, v_want_s, v_want_s and coalesce(v_s_needs, false), v_want_w, v_want_w and coalesce(v_w_needs, false),
            v_amount, case when v_amount = 0 then 'paid' else 'awaiting_payment' end, v_expires,
            case when v_amount = 0 then now() end, v_promo_id, v_discount)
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
    'hold_expires_at', v_expires,
    'discount_egp', v_discount
  );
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
    'public.book_tickets(uuid, text, uuid, uuid, boolean, boolean, text, text, text, text, text, text, text, boolean, boolean, boolean, uuid, boolean, uuid, uuid, text, bytea, text, text)',
    'public.check_promo_code(uuid, text)',
    'public.create_promo_batch(uuid, jsonb, text[])',
    'public.add_promo_codes(uuid, uuid, text[])',
    'public.update_promo_batch(uuid, uuid, jsonb)',
    'public.delete_promo_batch(uuid, uuid)',
    'public.set_promo_code_active(uuid, uuid, boolean)',
    'public.delete_promo_code(uuid, uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

commit;

-- Verify: should show the two new tables.
select table_name from information_schema.tables
 where table_schema = 'public' and table_name in ('promo_batches', 'promo_codes') order by 1;
