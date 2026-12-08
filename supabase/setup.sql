-- =============================================================================
-- Bousla Summit — complete database setup (single file)
--
-- Run ONCE on a fresh Supabase project:
--   Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
--
-- Generated from supabase/migrations/*.sql (in order). The whole script runs
-- in one transaction: if anything fails, nothing is applied.
-- Then create your first admin with supabase/bootstrap-admin.sql
-- (after signing in once on the website).
-- =============================================================================

begin;


-- ---------------------------------------------------------------------------
-- 20261123000100_schema.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — core schema
-- Tables: profiles, user_roles, events, registrations, tickets, check_ins,
--         email_outbox, audit_logs, rate_limits
--
-- Conventions
--  * Every table has RLS enabled (see 20261123000300_rls.sql).
--  * Status columns use explicit CHECK constraints.
--  * Privileged writes happen only through SECURITY DEFINER functions that are
--    executable by service_role (see 20261123000200_functions.sql).

create schema if not exists private;
revoke all on schema private from public;

-- ---------------------------------------------------------------------------
-- Utility: updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function private.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- events
-- ---------------------------------------------------------------------------
create table public.events (
  id                      uuid primary key default gen_random_uuid(),
  slug                    text not null unique check (slug ~ '^[a-z0-9-]{3,64}$'),
  is_published            boolean not null default true,
  title_en                text not null check (char_length(title_en) between 1 and 120),
  title_ar                text not null check (char_length(title_ar) between 1 and 120),
  description_en          text not null default '' check (char_length(description_en) <= 2000),
  description_ar          text not null default '' check (char_length(description_ar) <= 2000),
  starts_at               timestamptz,
  ends_at                 timestamptz,
  -- false = only the date is confirmed; the UI hides the time of day.
  time_confirmed          boolean not null default false,
  venue_name_en           text check (char_length(venue_name_en) <= 160),
  venue_name_ar           text check (char_length(venue_name_ar) <= 160),
  venue_address_en        text check (char_length(venue_address_en) <= 300),
  venue_address_ar        text check (char_length(venue_address_ar) <= 300),
  map_url                 text check (map_url is null or (map_url ~ '^https://' and char_length(map_url) <= 600)),
  capacity                integer not null default 0 check (capacity between 0 and 100000),
  registration_open       boolean not null default false,
  registration_opens_at   timestamptz,
  registration_closes_at  timestamptz,
  checkin_opens_at        timestamptz,
  checkin_closes_at       timestamptz,
  contact_email           text check (contact_email is null or (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$' and char_length(contact_email) <= 254)),
  contact_phone           text check (contact_phone is null or contact_phone ~ '^\+?[0-9 ]{6,20}$'),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  constraint events_ends_after_start check (ends_at is null or starts_at is null or ends_at > starts_at),
  constraint events_registration_window check (registration_closes_at is null or registration_opens_at is null or registration_closes_at > registration_opens_at),
  constraint events_checkin_window check (checkin_closes_at is null or checkin_opens_at is null or checkin_closes_at > checkin_opens_at)
);

create trigger events_touch before update on public.events
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- profiles (one per auth user; created by register_for_event)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id                   uuid primary key references auth.users (id) on delete cascade,
  -- Copy of the verified auth email, maintained by trigger. Not editable by
  -- students or admins through the app.
  email                text not null check (char_length(email) <= 254),
  full_name            text not null check (char_length(btrim(full_name)) between 2 and 120),
  school_name          text not null check (char_length(btrim(school_name)) between 2 and 160),
  school_year          text not null check (school_year in ('grade_9', 'grade_10', 'grade_11', 'grade_12', 'other')),
  governorate          text not null check (governorate ~ '^[a-z_]{3,40}$'),
  phone                text check (phone is null or phone ~ '^\+?[0-9]{8,15}$'),
  preferred_locale     text not null default 'en' check (preferred_locale in ('en', 'ar')),
  marketing_opt_in     boolean not null default false,
  marketing_opt_in_at  timestamptz,
  privacy_ack_at       timestamptz not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index profiles_email_idx on public.profiles (lower(email));
create index profiles_school_year_idx on public.profiles (school_year);
create index profiles_governorate_idx on public.profiles (governorate);

create or replace function private.profiles_before_write()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'INSERT' then
    if new.marketing_opt_in then new.marketing_opt_in_at := now(); end if;
  elsif new.marketing_opt_in is distinct from old.marketing_opt_in then
    new.marketing_opt_in_at := case when new.marketing_opt_in then now() else null end;
  end if;
  return new;
end;
$$;

create trigger profiles_before_write before insert or update on public.profiles
  for each row execute function private.profiles_before_write();

-- Keep profiles.email in sync with the verified auth email.
create or replace function private.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.email is distinct from old.email and new.email is not null then
    update public.profiles set email = new.email where id = new.id;
  end if;
  return new;
end;
$$;
revoke all on function private.sync_profile_email() from public;

create trigger on_auth_user_email_change after update of email on auth.users
  for each row execute function private.sync_profile_email();

-- ---------------------------------------------------------------------------
-- user_roles (absence of a row = student)
-- ---------------------------------------------------------------------------
create table public.user_roles (
  user_id     uuid not null references auth.users (id) on delete cascade,
  role        text not null check (role in ('staff', 'admin')),
  granted_by  uuid references auth.users (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (user_id, role)
);

-- ---------------------------------------------------------------------------
-- registrations
-- ---------------------------------------------------------------------------
create table public.registrations (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.events (id) on delete restrict,
  user_id       uuid not null references auth.users (id) on delete cascade,
  status        text not null default 'confirmed' check (status in ('confirmed', 'cancelled')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint registrations_one_per_user_event unique (event_id, user_id)
);

create index registrations_user_idx on public.registrations (user_id);
create trigger registrations_touch before update on public.registrations
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- tickets
-- ---------------------------------------------------------------------------
create table public.tickets (
  id                 uuid primary key default gen_random_uuid(),
  registration_id    uuid not null unique references public.registrations (id) on delete cascade,
  event_id           uuid not null references public.events (id) on delete restrict,
  user_id            uuid not null references auth.users (id) on delete cascade,
  -- Human-readable staff lookup code, random (not sequential).
  reference          text not null unique check (reference ~ '^BSL-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$'),
  -- HMAC-SHA256 of the admission token (QR secret). Never the raw token.
  token_hash         bytea not null check (octet_length(token_hash) = 32),
  -- AES-256-GCM encrypted admission token so the owner can redisplay it.
  token_ciphertext   text not null check (char_length(token_ciphertext) <= 512),
  token_version      integer not null default 1 check (token_version >= 1),
  status             text not null default 'active' check (status in ('active', 'checked_in', 'cancelled', 'revoked')),
  status_reason      text check (char_length(status_reason) <= 300),
  status_changed_at  timestamptz,
  status_changed_by  uuid references auth.users (id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint tickets_token_hash_unique unique (token_hash)
);

create index tickets_event_status_idx on public.tickets (event_id, status);
create index tickets_user_idx on public.tickets (user_id);
create trigger tickets_touch before update on public.tickets
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- check_ins (at most one per ticket)
-- ---------------------------------------------------------------------------
create table public.check_ins (
  id             uuid primary key default gen_random_uuid(),
  ticket_id      uuid not null references public.tickets (id) on delete cascade,
  event_id       uuid not null references public.events (id) on delete restrict,
  staff_id       uuid references auth.users (id) on delete set null,
  method         text not null check (method in ('qr', 'manual')),
  checked_in_at  timestamptz not null default now(),
  constraint check_ins_one_per_ticket unique (ticket_id)
);

create index check_ins_event_idx on public.check_ins (event_id, checked_in_at desc);

-- ---------------------------------------------------------------------------
-- email_outbox (transactional outbox, delivered by the worker endpoint)
-- ---------------------------------------------------------------------------
create table public.email_outbox (
  id                   uuid primary key default gen_random_uuid(),
  kind                 text not null check (kind in ('registration_confirmation', 'ticket_resend')),
  user_id              uuid references auth.users (id) on delete cascade,
  ticket_id            uuid references public.tickets (id) on delete cascade,
  to_email             text not null check (char_length(to_email) <= 254),
  locale               text not null default 'en' check (locale in ('en', 'ar')),
  idempotency_key      text not null unique check (char_length(idempotency_key) <= 200),
  status               text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  attempts             integer not null default 0 check (attempts >= 0),
  max_attempts         integer not null default 6 check (max_attempts between 1 and 20),
  next_attempt_at      timestamptz not null default now(),
  locked_until         timestamptz,
  last_error           text check (char_length(last_error) <= 500),
  provider_message_id  text check (char_length(provider_message_id) <= 200),
  requested_by         uuid references auth.users (id) on delete set null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  sent_at              timestamptz
);

create index email_outbox_due_idx on public.email_outbox (next_attempt_at)
  where status in ('pending', 'sending');
create index email_outbox_ticket_idx on public.email_outbox (ticket_id, created_at desc);
create trigger email_outbox_touch before update on public.email_outbox
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- audit_logs (append-only record of privileged actions; no raw secrets)
-- ---------------------------------------------------------------------------
create table public.audit_logs (
  id           bigint generated always as identity primary key,
  actor_id     uuid references auth.users (id) on delete set null,
  action       text not null check (char_length(action) <= 80),
  target_type  text check (char_length(target_type) <= 40),
  target_id    text check (char_length(target_id) <= 80),
  details      jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now()
);

create index audit_logs_created_idx on public.audit_logs (created_at desc);
create index audit_logs_target_idx on public.audit_logs (target_type, target_id);

-- Block UPDATE/DELETE on audit logs for everyone except table owner maintenance.
create or replace function private.audit_logs_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Allow the FK "on delete set null" when an actor account is deleted.
  if tg_op = 'UPDATE'
     and new.actor_id is null and old.actor_id is not null
     and new.action = old.action
     and new.target_type is not distinct from old.target_type
     and new.target_id is not distinct from old.target_id
     and new.details = old.details
     and new.created_at = old.created_at then
    return new;
  end if;
  raise exception 'audit_logs is append-only';
end;
$$;
create trigger audit_logs_no_update before update or delete on public.audit_logs
  for each row execute function private.audit_logs_immutable();

-- ---------------------------------------------------------------------------
-- rate_limits (shared fixed-window counters for serverless deployments)
-- Keys are HMACs computed by the app; no raw IPs or emails are stored.
-- ---------------------------------------------------------------------------
create table public.rate_limits (
  key           text not null check (char_length(key) <= 200),
  window_start  timestamptz not null,
  count         integer not null default 0,
  primary key (key, window_start)
);
create index rate_limits_window_idx on public.rate_limits (window_start);

-- ---------------------------------------------------------------------------
-- 20261123000200_functions.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — business functions
--
-- Security model
--  * Every function here is SECURITY DEFINER with `search_path = ''` and
--    fully-qualified identifiers.
--  * EXECUTE is revoked from PUBLIC, anon and authenticated and granted only
--    to service_role (the Next.js server, after authenticating the caller).
--  * Functions still re-check the caller's role in the database
--    (defence in depth): actor IDs passed by the server are verified against
--    public.user_roles, never against editable user metadata.
--  * Functions return jsonb `{ "outcome": "<code>", ... }` for expected
--    business outcomes and raise only for malformed input.

-- ---------------------------------------------------------------------------
-- Role helper (internal)
-- ---------------------------------------------------------------------------
create or replace function private.has_role(p_user_id uuid, p_roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles r
    where r.user_id = p_user_id and r.role = any (p_roles)
  );
$$;
revoke all on function private.has_role(uuid, text[]) from public;

-- Seats currently allocated for an event (active + checked-in tickets).
create or replace function private.allocated_seats(p_event_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.tickets t
  where t.event_id = p_event_id and t.status in ('active', 'checked_in');
$$;
revoke all on function private.allocated_seats(uuid) from public;

-- ---------------------------------------------------------------------------
-- register_for_event
--   Transactional: profile upsert + registration + ticket + outbox row.
--   Capacity is protected by locking the event row (FOR UPDATE), which
--   serialises concurrent registrations for the same event.
--   Outcomes: registered | already_registered | closed | sold_out |
--             event_not_found | retry (reference/token collision)
-- ---------------------------------------------------------------------------
create or replace function public.register_for_event(
  p_user_id          uuid,
  p_email            text,
  p_event_id         uuid,
  p_full_name        text,
  p_school_name      text,
  p_school_year      text,
  p_governorate      text,
  p_phone            text,
  p_locale           text,
  p_marketing_opt_in boolean,
  p_privacy_ack      boolean,
  p_reference        text,
  p_token_hash       bytea,
  p_token_ciphertext text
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

    insert into public.registrations (event_id, user_id)
    values (p_event_id, p_user_id)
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
-- Ticket resolution for staff (shared by lookup + approval)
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
    'checked_in_at', c.checked_in_at
  )
  from public.tickets t
  join public.profiles p on p.id = t.user_id
  left join public.check_ins c on c.ticket_id = t.id
  where t.id = p_ticket_id;
$$;
revoke all on function private.ticket_summary(uuid) from public;

-- lookup_ticket: read-only validation for the scanner. NEVER records attendance.
-- Outcomes: valid | already_checked_in | cancelled | revoked | invalid |
--           wrong_event | forbidden
create or replace function public.lookup_ticket(
  p_staff_id    uuid,
  p_event_id    uuid,
  p_token_hash  bytea,
  p_reference   text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ticket public.tickets%rowtype;
begin
  if not private.has_role(p_staff_id, array['staff', 'admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if (p_token_hash is null) = (p_reference is null) then
    raise exception 'provide exactly one of token hash or reference' using errcode = '22023';
  end if;

  if p_token_hash is not null then
    select * into v_ticket from public.tickets t where t.token_hash = p_token_hash;
  else
    select * into v_ticket from public.tickets t where t.reference = upper(btrim(p_reference));
  end if;

  if not found then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  if v_ticket.event_id <> p_event_id then
    return jsonb_build_object('outcome', 'wrong_event');
  end if;

  return private.ticket_summary(v_ticket.id) || jsonb_build_object(
    'outcome',
    case v_ticket.status
      when 'active' then 'valid'
      when 'checked_in' then 'already_checked_in'
      else v_ticket.status
    end
  );
end;
$$;

-- approve_check_in: the ONLY way attendance is recorded.
-- Re-validates staff role, event, ticket status and check-in window at
-- approval time. Row lock + unique(ticket_id) guarantee exactly one check-in
-- even when several devices approve simultaneously; repeats are idempotent.
-- Outcomes: approved | already_checked_in | cancelled | revoked | invalid |
--           wrong_event | outside_window | forbidden
create or replace function public.approve_check_in(
  p_staff_id    uuid,
  p_event_id    uuid,
  p_token_hash  bytea,
  p_reference   text,
  p_method      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket   public.tickets%rowtype;
  v_event    public.events%rowtype;
  v_checkin  public.check_ins%rowtype;
begin
  if not private.has_role(p_staff_id, array['staff', 'admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if (p_token_hash is null) = (p_reference is null) then
    raise exception 'provide exactly one of token hash or reference' using errcode = '22023';
  end if;
  if p_method not in ('qr', 'manual') then
    raise exception 'invalid method' using errcode = '22023';
  end if;

  if p_token_hash is not null then
    select * into v_ticket from public.tickets t where t.token_hash = p_token_hash for update;
  else
    select * into v_ticket from public.tickets t where t.reference = upper(btrim(p_reference)) for update;
  end if;

  if not found then
    return jsonb_build_object('outcome', 'invalid');
  end if;
  if v_ticket.event_id <> p_event_id then
    return jsonb_build_object('outcome', 'wrong_event');
  end if;

  if v_ticket.status = 'checked_in' then
    return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'already_checked_in');
  end if;
  if v_ticket.status in ('cancelled', 'revoked') then
    return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', v_ticket.status);
  end if;

  select * into v_event from public.events e where e.id = v_ticket.event_id;
  if (v_event.checkin_opens_at is not null and now() < v_event.checkin_opens_at)
     or (v_event.checkin_closes_at is not null and now() >= v_event.checkin_closes_at) then
    return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'outside_window');
  end if;

  insert into public.check_ins (ticket_id, event_id, staff_id, method)
  values (v_ticket.id, v_ticket.event_id, p_staff_id, p_method)
  on conflict on constraint check_ins_one_per_ticket do nothing
  returning * into v_checkin;

  if v_checkin.id is null then
    return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'already_checked_in');
  end if;

  update public.tickets
     set status = 'checked_in', status_changed_at = now(), status_changed_by = p_staff_id
   where id = v_ticket.id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_staff_id, 'checkin.approve', 'ticket', v_ticket.id::text,
          jsonb_build_object('reference', v_ticket.reference, 'method', p_method));

  return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'approved');
end;
$$;

-- ---------------------------------------------------------------------------
-- set_ticket_status (admin): revoke | cancel | reactivate
-- Reactivation re-checks capacity under the event lock.
-- Outcomes: updated | forbidden | not_found | invalid_transition | sold_out
-- ---------------------------------------------------------------------------
create or replace function public.set_ticket_status(
  p_admin_id   uuid,
  p_ticket_id  uuid,
  p_action     text,
  p_reason     text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket     public.tickets%rowtype;
  v_event      public.events%rowtype;
  v_event_id   uuid;
  v_new_status text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_action not in ('revoke', 'cancel', 'reactivate') then
    raise exception 'invalid action' using errcode = '22023';
  end if;

  select t.event_id into v_event_id from public.tickets t where t.id = p_ticket_id;
  if v_event_id is null then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  -- Lock order: event, then ticket (same as registration) to avoid deadlocks.
  select * into v_event from public.events e where e.id = v_event_id for update;
  select * into v_ticket from public.tickets t where t.id = p_ticket_id for update;

  if p_action in ('revoke', 'cancel') then
    if v_ticket.status <> 'active' then
      return jsonb_build_object('outcome', 'invalid_transition', 'ticket_status', v_ticket.status);
    end if;
    v_new_status := case p_action when 'revoke' then 'revoked' else 'cancelled' end;
  else
    if v_ticket.status not in ('revoked', 'cancelled') then
      return jsonb_build_object('outcome', 'invalid_transition', 'ticket_status', v_ticket.status);
    end if;
    if private.allocated_seats(v_event.id) >= v_event.capacity then
      return jsonb_build_object('outcome', 'sold_out');
    end if;
    v_new_status := 'active';
  end if;

  update public.tickets
     set status = v_new_status,
         status_reason = nullif(btrim(coalesce(p_reason, '')), ''),
         status_changed_at = now(),
         status_changed_by = p_admin_id
   where id = v_ticket.id;

  update public.registrations
     set status = case when v_new_status = 'active' then 'confirmed' else 'cancelled' end
   where id = v_ticket.registration_id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'ticket.' || p_action, 'ticket', v_ticket.id::text,
          jsonb_build_object('reference', v_ticket.reference,
                             'from', v_ticket.status, 'to', v_new_status,
                             'reason', nullif(btrim(coalesce(p_reason, '')), '')));

  return jsonb_build_object('outcome', 'updated', 'ticket_status', v_new_status);
end;
$$;

-- ---------------------------------------------------------------------------
-- update_event_settings (admin)
-- p_settings is validated by the server (zod) and applied column-by-column.
-- Outcomes: updated | forbidden | not_found | capacity_below_allocated
-- ---------------------------------------------------------------------------
create or replace function public.update_event_settings(
  p_admin_id  uuid,
  p_event_id  uuid,
  p_settings  jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event      public.events%rowtype;
  v_allocated  integer;
  v_capacity   integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select * into v_event from public.events e where e.id = p_event_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  v_capacity := (p_settings ->> 'capacity')::integer;
  v_allocated := private.allocated_seats(p_event_id);
  if v_capacity is null then
    raise exception 'capacity is required' using errcode = '22023';
  end if;
  if v_capacity < v_allocated then
    return jsonb_build_object('outcome', 'capacity_below_allocated', 'allocated', v_allocated);
  end if;

  update public.events set
    title_en               = p_settings ->> 'title_en',
    title_ar               = p_settings ->> 'title_ar',
    description_en         = coalesce(p_settings ->> 'description_en', ''),
    description_ar         = coalesce(p_settings ->> 'description_ar', ''),
    starts_at              = (p_settings ->> 'starts_at')::timestamptz,
    ends_at                = (p_settings ->> 'ends_at')::timestamptz,
    time_confirmed         = coalesce((p_settings ->> 'time_confirmed')::boolean, false),
    venue_name_en          = p_settings ->> 'venue_name_en',
    venue_name_ar          = p_settings ->> 'venue_name_ar',
    venue_address_en       = p_settings ->> 'venue_address_en',
    venue_address_ar       = p_settings ->> 'venue_address_ar',
    map_url                = p_settings ->> 'map_url',
    capacity               = v_capacity,
    registration_open      = coalesce((p_settings ->> 'registration_open')::boolean, false),
    registration_opens_at  = (p_settings ->> 'registration_opens_at')::timestamptz,
    registration_closes_at = (p_settings ->> 'registration_closes_at')::timestamptz,
    checkin_opens_at       = (p_settings ->> 'checkin_opens_at')::timestamptz,
    checkin_closes_at      = (p_settings ->> 'checkin_closes_at')::timestamptz,
    contact_email          = p_settings ->> 'contact_email',
    contact_phone          = p_settings ->> 'contact_phone'
  where id = p_event_id;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'event.update_settings', 'event', p_event_id::text,
          jsonb_build_object('capacity_from', v_event.capacity, 'capacity_to', v_capacity,
                             'registration_open', coalesce((p_settings ->> 'registration_open')::boolean, false)));

  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- set_user_role (admin): grant/revoke staff or admin by verified email.
-- The person must have signed in at least once (auth user exists).
-- Outcomes: updated | unchanged | forbidden | user_not_found | cannot_demote_self
-- ---------------------------------------------------------------------------
create or replace function public.set_user_role(
  p_admin_id  uuid,
  p_email     text,
  p_role      text,
  p_grant     boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_rows     integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_role not in ('staff', 'admin') then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  select u.id into v_user_id from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if v_user_id is null then
    return jsonb_build_object('outcome', 'user_not_found');
  end if;

  if not p_grant and p_role = 'admin' and v_user_id = p_admin_id then
    return jsonb_build_object('outcome', 'cannot_demote_self');
  end if;

  if p_grant then
    insert into public.user_roles (user_id, role, granted_by)
    values (v_user_id, p_role, p_admin_id)
    on conflict do nothing;
  else
    delete from public.user_roles where user_id = v_user_id and role = p_role;
  end if;
  get diagnostics v_rows = row_count;

  if v_rows = 0 then
    return jsonb_build_object('outcome', 'unchanged', 'user_id', v_user_id);
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, case when p_grant then 'role.grant' else 'role.revoke' end,
          'user', v_user_id::text, jsonb_build_object('role', p_role));

  return jsonb_build_object('outcome', 'updated', 'user_id', v_user_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- enqueue_ticket_email: resend the confirmation with a server-side cooldown.
-- Students resend their own (p_actor_id = owner); admins may resend for any.
-- Never creates a new ticket.
-- Outcomes: queued | cooldown | no_ticket | forbidden
-- ---------------------------------------------------------------------------
create or replace function public.enqueue_ticket_email(
  p_actor_id          uuid,
  p_ticket_id         uuid,
  p_cooldown_seconds  integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket  public.tickets%rowtype;
  v_profile public.profiles%rowtype;
  v_last    timestamptz;
  v_id      uuid;
begin
  select * into v_ticket from public.tickets t where t.id = p_ticket_id for update;
  if not found then
    return jsonb_build_object('outcome', 'no_ticket');
  end if;

  if v_ticket.user_id <> p_actor_id and not private.has_role(p_actor_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if v_ticket.status not in ('active', 'checked_in') then
    return jsonb_build_object('outcome', 'no_ticket');
  end if;

  select max(o.created_at) into v_last from public.email_outbox o where o.ticket_id = v_ticket.id;
  if v_last is not null and v_last > now() - make_interval(secs => greatest(p_cooldown_seconds, 0)) then
    return jsonb_build_object(
      'outcome', 'cooldown',
      'retry_after_seconds',
      ceil(extract(epoch from (v_last + make_interval(secs => p_cooldown_seconds) - now())))::integer
    );
  end if;

  select * into v_profile from public.profiles p where p.id = v_ticket.user_id;

  insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key, requested_by)
  values ('ticket_resend', v_ticket.user_id, v_ticket.id, v_profile.email, v_profile.preferred_locale,
          'resend:' || v_ticket.id::text || ':' || gen_random_uuid()::text, p_actor_id)
  returning id into v_id;

  if p_actor_id <> v_ticket.user_id then
    insert into public.audit_logs (actor_id, action, target_type, target_id, details)
    values (p_actor_id, 'ticket.resend_email', 'ticket', v_ticket.id::text,
            jsonb_build_object('reference', v_ticket.reference));
  end if;

  return jsonb_build_object('outcome', 'queued', 'outbox_id', v_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Email outbox worker primitives
-- ---------------------------------------------------------------------------
-- Claims due messages using SKIP LOCKED so concurrent workers never pick the
-- same row; a crashed worker's claim expires after p_lock_seconds.
create or replace function public.claim_email_batch(p_limit integer, p_lock_seconds integer)
returns setof public.email_outbox
language plpgsql
security definer
set search_path = ''
as $$
begin
  return query
  update public.email_outbox o
     set status = 'sending',
         attempts = o.attempts + 1,
         locked_until = now() + make_interval(secs => p_lock_seconds)
   where o.id in (
     select i.id from public.email_outbox i
      where i.next_attempt_at <= now()
        and i.attempts < i.max_attempts
        and (i.status = 'pending' or (i.status = 'sending' and i.locked_until < now()))
      order by i.next_attempt_at
      limit greatest(least(p_limit, 100), 1)
      for update skip locked
   )
  returning o.*;
end;
$$;

-- Records the result of a delivery attempt. Failures back off exponentially
-- (1, 2, 4, 8 ... minutes, capped at 60) until max_attempts.
create or replace function public.complete_email(
  p_id                   uuid,
  p_success              boolean,
  p_provider_message_id  text,
  p_error                text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_success then
    update public.email_outbox
       set status = 'sent', sent_at = now(), locked_until = null,
           provider_message_id = left(p_provider_message_id, 200), last_error = null
     where id = p_id;
  else
    update public.email_outbox
       set status = case when attempts >= max_attempts then 'failed' else 'pending' end,
           locked_until = null,
           last_error = left(p_error, 500),
           next_attempt_at = now() + make_interval(mins => least(power(2, greatest(attempts - 1, 0))::integer, 60))
     where id = p_id;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- rate_limit_hit: shared fixed-window counter. Returns allowed + remaining.
-- ---------------------------------------------------------------------------
create or replace function public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_window timestamptz;
  v_count  integer;
begin
  if p_window_seconds < 1 or p_max < 1 then
    raise exception 'invalid rate limit' using errcode = '22023';
  end if;
  v_window := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);

  insert into public.rate_limits as rl (key, window_start, count)
  values (p_key, v_window, 1)
  on conflict (key, window_start) do update set count = rl.count + 1
  returning count into v_count;

  -- Opportunistic cleanup of stale windows (~1% of calls).
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '1 day';
  end if;

  return jsonb_build_object(
    'allowed', v_count <= p_max,
    'remaining', greatest(p_max - v_count, 0),
    'reset_at', v_window + make_interval(secs => p_window_seconds)
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- event_stats (admin dashboard summary)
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
    'capacity',      (select e.capacity from public.events e where e.id = p_event_id),
    'remaining',     greatest((select e.capacity from public.events e where e.id = p_event_id)
                              - count(*) filter (where t.status in ('active', 'checked_in')), 0),
    'email_failed',  (select count(*) from public.email_outbox o
                       join public.tickets t2 on t2.id = o.ticket_id
                      where t2.event_id = p_event_id and o.status = 'failed')
  )
  from public.tickets t
  where t.event_id = p_event_id;
$$;

-- ---------------------------------------------------------------------------
-- Admin student listing view (service_role only; see RLS migration)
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
  c.method            as checkin_method
from public.registrations r
join public.profiles p on p.id = r.user_id
join public.tickets t on t.registration_id = r.id
left join public.check_ins c on c.ticket_id = t.id;

-- ---------------------------------------------------------------------------
-- Grants: service_role only
-- ---------------------------------------------------------------------------
do $$
declare
  fn text;
begin
  foreach fn in array array[
    'public.register_for_event(uuid, text, uuid, text, text, text, text, text, text, boolean, boolean, text, bytea, text)',
    'public.lookup_ticket(uuid, uuid, bytea, text)',
    'public.approve_check_in(uuid, uuid, bytea, text, text)',
    'public.set_ticket_status(uuid, uuid, text, text)',
    'public.update_event_settings(uuid, uuid, jsonb)',
    'public.set_user_role(uuid, text, text, boolean)',
    'public.enqueue_ticket_email(uuid, uuid, integer)',
    'public.claim_email_batch(integer, integer)',
    'public.complete_email(uuid, boolean, text, text)',
    'public.rate_limit_hit(text, integer, integer)',
    'public.event_stats(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

revoke all on function private.touch_updated_at() from public;
revoke all on function private.profiles_before_write() from public;
revoke all on function private.audit_logs_immutable() from public;

-- ---------------------------------------------------------------------------
-- 20261123000300_rls.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — Row Level Security and least-privilege grants
--
-- Supabase grants broad default privileges on public tables to anon and
-- authenticated. We revoke everything and grant back only what each role
-- needs. Staff and admin operations run on the server with service_role
-- after explicit authorization checks, and the SECURITY DEFINER functions
-- re-check roles in the database.

alter table public.events        enable row level security;
alter table public.profiles      enable row level security;
alter table public.user_roles    enable row level security;
alter table public.registrations enable row level security;
alter table public.tickets       enable row level security;
alter table public.check_ins     enable row level security;
alter table public.email_outbox  enable row level security;
alter table public.audit_logs    enable row level security;
alter table public.rate_limits   enable row level security;

revoke all on table
  public.events, public.profiles, public.user_roles, public.registrations,
  public.tickets, public.check_ins, public.email_outbox, public.audit_logs,
  public.rate_limits, public.admin_students
from anon, authenticated;

revoke all on sequence public.audit_logs_id_seq from anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;

-- service_role (server only) keeps full table access; it bypasses RLS.
grant all on table
  public.events, public.profiles, public.user_roles, public.registrations,
  public.tickets, public.check_ins, public.email_outbox, public.audit_logs,
  public.rate_limits
to service_role;
grant select on public.admin_students to service_role;
grant usage, select on sequence public.audit_logs_id_seq to service_role;

-- ---------------------------------------------------------------------------
-- events: public read of published events
-- ---------------------------------------------------------------------------
grant select on public.events to anon, authenticated;

create policy "Published events are public"
  on public.events for select
  to anon, authenticated
  using (is_published);

-- ---------------------------------------------------------------------------
-- profiles: owner can read and update allowed, non-sensitive columns.
-- No INSERT (created by register_for_event); email/privacy_ack not editable.
-- ---------------------------------------------------------------------------
grant select on public.profiles to authenticated;
grant update (full_name, school_name, school_year, governorate, phone, preferred_locale, marketing_opt_in)
  on public.profiles to authenticated;

create policy "Students read own profile"
  on public.profiles for select
  to authenticated
  using (id = (select auth.uid()));

create policy "Students update own profile"
  on public.profiles for update
  to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- user_roles: users may see their own roles only. No writes.
-- ---------------------------------------------------------------------------
grant select on public.user_roles to authenticated;

create policy "Users read own roles"
  on public.user_roles for select
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- registrations: owner read-only
-- ---------------------------------------------------------------------------
grant select on public.registrations to authenticated;

create policy "Students read own registrations"
  on public.registrations for select
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- tickets: owner read-only, and NEVER the token hash or ciphertext
-- (column-level grant). Redisplay goes through the server.
-- ---------------------------------------------------------------------------
grant select (id, registration_id, event_id, user_id, reference, token_version, status,
              status_changed_at, created_at, updated_at)
  on public.tickets to authenticated;

create policy "Students read own tickets"
  on public.tickets for select
  to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- check_ins: owner can see when their own ticket was checked in.
-- ---------------------------------------------------------------------------
grant select (id, ticket_id, event_id, checked_in_at) on public.check_ins to authenticated;

create policy "Students read own check-in"
  on public.check_ins for select
  to authenticated
  using (exists (
    select 1 from public.tickets t
    where t.id = check_ins.ticket_id and t.user_id = (select auth.uid())
  ));

-- email_outbox, audit_logs, rate_limits: no policies => no access for
-- anon/authenticated even if a grant were added by mistake.

-- Make sure future functions are not executable by default by client roles.
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 20261123000400_seed_event.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — initial event row
--
-- Date and venue come from the supplied Bousla poster
-- ("Friday FEB. 5th 2027 AT SevenPillars International School").
-- The time of day is NOT confirmed (time_confirmed = false), so the site only
-- shows the date. Capacity is 0 and registration is closed until an admin
-- configures the event in /admin/settings — nothing here is invented.

insert into public.events (
  slug, title_en, title_ar, description_en, description_ar,
  starts_at, time_confirmed,
  venue_name_en, venue_name_ar, venue_address_en, venue_address_ar,
  capacity, registration_open
) values (
  'bousla-summit',
  'Bousla Summit',
  'قمة بوصلة',
  'A free summit for high-school students to explore universities, majors and careers — find your path, shape your future.',
  'قمة مجانية لطلاب المرحلة الثانوية لاستكشاف الجامعات والتخصصات والمسارات المهنية — اكتشف طريقك واصنع مستقبلك.',
  '2027-02-05 00:00:00+02', false,
  'Seven Pillars International School', 'مدرسة سفن بيلارز الدولية',
  'New Administrative Capital, Egypt', 'العاصمة الإدارية الجديدة، مصر',
  0, false
)
on conflict (slug) do nothing;


-- ---------------------------------------------------------------------------
-- 20261208000100_transport.sql
-- ---------------------------------------------------------------------------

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


-- ---------------------------------------------------------------------------
-- 20261208000200_event_time.sql
-- ---------------------------------------------------------------------------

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

-- Verify: should list the bousla-summit event (5 Feb 2027 2 PM Cairo, capacity 0, registration closed).
select slug, title_en, starts_at, capacity, registration_open from public.events;
