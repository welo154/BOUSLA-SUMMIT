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


-- ---------------------------------------------------------------------------
-- 20261212000100_workshop_and_payments.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — workshop day, paid tickets and InstaPay payments
--
-- * A second event row (kind 'workshop', 30 Jan 2027 at UH-GAF) next to the
--   summit (kind 'summit', 5 Feb 2027). Each day keeps its own capacity,
--   windows, pickup points, check-ins and stats.
-- * One QR for both days: a student's tickets for the two days share the same
--   reference and admission token. Uniqueness is now per event, and the
--   scanner resolves a token within the day being scanned.
-- * faculties: the 7 workshop faculties; each workshop student picks one.
-- * ticket_packages: the price list (8 combinations of days and buses).
-- * orders: one booking = one order. Paid orders start "awaiting_payment"
--   with a seat hold (48 h by default); the student uploads an InstaPay
--   receipt ("in_review"); an admin approves ("paid", tickets become active)
--   or rejects (back to awaiting payment with a fresh hold). Unpaid holds
--   expire and release their seats.
-- * Tickets waiting for payment have status 'pending_payment': they hold a
--   seat but can't be scanned and show no QR.
-- * Same security model as the earlier migrations: SECURITY DEFINER, empty
--   search_path, service_role only, roles re-checked in the database.

-- ---------------------------------------------------------------------------
-- events: kind + allowed school years
-- ---------------------------------------------------------------------------
alter table public.events
  add column kind text not null default 'summit' check (kind in ('summit', 'workshop')),
  add column allowed_school_years text[];

-- ---------------------------------------------------------------------------
-- profiles: certificate type (nullable for profiles created before this)
-- ---------------------------------------------------------------------------
alter table public.profiles
  add column certificate_type text
    check (certificate_type is null or certificate_type in ('american', 'igcse', 'ib', 'thanaweya_amma', 'azhar'));

grant update (certificate_type) on public.profiles to authenticated;

-- ---------------------------------------------------------------------------
-- tickets: pending_payment status, per-event uniqueness of reference/token
-- ---------------------------------------------------------------------------
alter table public.tickets drop constraint tickets_status_check;
alter table public.tickets add constraint tickets_status_check
  check (status in ('active', 'checked_in', 'cancelled', 'revoked', 'pending_payment'));

alter table public.tickets drop constraint tickets_reference_key;
alter table public.tickets add constraint tickets_event_reference_unique unique (event_id, reference);
alter table public.tickets drop constraint tickets_token_hash_unique;
alter table public.tickets add constraint tickets_event_token_hash_unique unique (event_id, token_hash);
create index tickets_reference_idx on public.tickets (reference);
create index tickets_token_hash_idx on public.tickets (token_hash);

-- Seats held: active, checked in, or waiting for payment.
create or replace function private.allocated_seats(p_event_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer from public.tickets t
  where t.event_id = p_event_id and t.status in ('active', 'checked_in', 'pending_payment');
$$;
revoke all on function private.allocated_seats(uuid) from public;

-- ---------------------------------------------------------------------------
-- email_outbox: payment emails
-- ---------------------------------------------------------------------------
alter table public.email_outbox drop constraint email_outbox_kind_check;
alter table public.email_outbox add constraint email_outbox_kind_check
  check (kind in ('registration_confirmation', 'ticket_resend', 'payment_pending', 'payment_rejected'));

-- ---------------------------------------------------------------------------
-- faculties (workshop day)
-- ---------------------------------------------------------------------------
create table public.faculties (
  id                 uuid primary key default gen_random_uuid(),
  event_id           uuid not null references public.events (id) on delete cascade,
  name_en            text not null check (char_length(btrim(name_en)) between 2 and 120),
  name_ar            text not null check (char_length(btrim(name_ar)) between 2 and 120),
  description_en     text check (description_en is null or char_length(description_en) <= 400),
  description_ar     text check (description_ar is null or char_length(description_ar) <= 400),
  -- One specialisation per line.
  specialisations_en text check (specialisations_en is null or char_length(specialisations_en) <= 1000),
  specialisations_ar text check (specialisations_ar is null or char_length(specialisations_ar) <= 1000),
  -- Seat limit; null = no limit beyond the event capacity.
  capacity           integer check (capacity is null or capacity between 0 and 100000),
  sort_order         integer not null default 0 check (sort_order between 0 and 10000),
  is_active          boolean not null default true,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint faculties_id_event_unique unique (id, event_id)
);

create index faculties_event_idx on public.faculties (event_id, is_active, sort_order);
create trigger faculties_touch before update on public.faculties
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- ticket_packages (price list)
-- ---------------------------------------------------------------------------
create table public.ticket_packages (
  code               text primary key check (code ~ '^[a-z_]{3,40}$'),
  includes_summit    boolean not null,
  summit_bus         boolean not null,
  includes_workshop  boolean not null,
  workshop_bus       boolean not null,
  price_egp          integer not null check (price_egp between 0 and 100000),
  updated_at         timestamptz not null default now(),
  constraint ticket_packages_combo_unique unique (includes_summit, summit_bus, includes_workshop, workshop_bus),
  constraint ticket_packages_consistent check (
    (includes_summit or includes_workshop)
    and (includes_summit or not summit_bus)
    and (includes_workshop or not workshop_bus)
  )
);
create trigger ticket_packages_touch before update on public.ticket_packages
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- payment_settings (singleton): where students send InstaPay transfers
-- ---------------------------------------------------------------------------
create table public.payment_settings (
  id                 boolean primary key default true check (id),
  instapay_address   text check (instapay_address is null or char_length(instapay_address) <= 120),
  account_name       text check (account_name is null or char_length(account_name) <= 120),
  phone              text check (phone is null or phone ~ '^\+?[0-9 ]{6,20}$'),
  notes_en           text check (notes_en is null or char_length(notes_en) <= 500),
  notes_ar           text check (notes_ar is null or char_length(notes_ar) <= 500),
  hold_hours         integer not null default 48 check (hold_hours between 1 and 336),
  updated_at         timestamptz not null default now()
);
create trigger payment_settings_touch before update on public.payment_settings
  for each row execute function private.touch_updated_at();
insert into public.payment_settings (id) values (true) on conflict do nothing;

-- ---------------------------------------------------------------------------
-- orders
-- ---------------------------------------------------------------------------
create table public.orders (
  id                   uuid primary key default gen_random_uuid(),
  user_id              uuid not null references auth.users (id) on delete cascade,
  -- What this order adds (a later order can add the other day).
  includes_summit      boolean not null,
  summit_bus           boolean not null,
  includes_workshop    boolean not null,
  workshop_bus         boolean not null,
  amount_egp           integer not null check (amount_egp between 0 and 100000),
  status               text not null check (status in ('awaiting_payment', 'in_review', 'paid', 'expired', 'cancelled')),
  hold_expires_at      timestamptz,
  receipt_path         text check (receipt_path is null or char_length(receipt_path) <= 300),
  receipt_uploaded_at  timestamptz,
  payer_note           text check (payer_note is null or char_length(payer_note) <= 200),
  review_note          text check (review_note is null or char_length(review_note) <= 300),
  reviewed_by          uuid references auth.users (id) on delete set null,
  reviewed_at          timestamptz,
  paid_at              timestamptz,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create index orders_user_idx on public.orders (user_id, created_at desc);
create index orders_status_idx on public.orders (status, created_at);
-- At most one open (unpaid) order per student.
create unique index orders_one_open_per_user on public.orders (user_id)
  where status in ('awaiting_payment', 'in_review');
create trigger orders_touch before update on public.orders
  for each row execute function private.touch_updated_at();

-- ---------------------------------------------------------------------------
-- registrations: order + faculty
-- ---------------------------------------------------------------------------
alter table public.registrations
  add column order_id    uuid references public.orders (id) on delete set null,
  add column faculty_id  uuid,
  add constraint registrations_faculty_fk
    foreign key (faculty_id, event_id) references public.faculties (id, event_id) on delete restrict;

create index registrations_order_idx on public.registrations (order_id) where order_id is not null;
create index registrations_faculty_idx on public.registrations (faculty_id) where faculty_id is not null;

-- ---------------------------------------------------------------------------
-- RLS / grants
-- ---------------------------------------------------------------------------
alter table public.faculties        enable row level security;
alter table public.ticket_packages  enable row level security;
alter table public.payment_settings enable row level security;
alter table public.orders           enable row level security;

revoke all on table public.faculties, public.ticket_packages, public.payment_settings, public.orders
  from anon, authenticated;
grant all on table public.faculties, public.ticket_packages, public.payment_settings, public.orders
  to service_role;

-- Active faculties of published events and the price list are public.
grant select on public.faculties, public.ticket_packages to anon, authenticated;

create policy "Active faculties of published events are public"
  on public.faculties for select
  to anon, authenticated
  using (
    is_active
    and exists (select 1 from public.events e where e.id = faculties.event_id and e.is_published)
  );

create policy "Price list is public"
  on public.ticket_packages for select
  to anon, authenticated
  using (true);

-- Students can read their own orders (never the receipt path).
grant select (id, user_id, includes_summit, summit_bus, includes_workshop, workshop_bus, amount_egp,
              status, hold_expires_at, receipt_uploaded_at, review_note, paid_at, created_at)
  on public.orders to authenticated;

create policy "Students read own orders"
  on public.orders for select
  to authenticated
  using (user_id = (select auth.uid()));

-- payment_settings: no client access (read on the server).

-- ---------------------------------------------------------------------------
-- Private storage bucket for receipt screenshots (Supabase only; skipped on
-- plain PostgreSQL test databases). Files are written and read by the server
-- with the service role; no client policies.
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is not null then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('payment-receipts', 'payment-receipts', false, 3145728,
            array['image/jpeg', 'image/png', 'image/webp'])
    on conflict (id) do nothing;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Internal helpers
-- ---------------------------------------------------------------------------

-- Price of a combination; null when the combination isn't sold.
create or replace function private.package_price(
  p_summit boolean, p_summit_bus boolean, p_workshop boolean, p_workshop_bus boolean
)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not (p_summit or p_workshop) then 0
    else (select tp.price_egp from public.ticket_packages tp
           where tp.includes_summit = p_summit and tp.summit_bus = (p_summit and p_summit_bus)
             and tp.includes_workshop = p_workshop and tp.workshop_bus = (p_workshop and p_workshop_bus))
  end;
$$;
revoke all on function private.package_price(boolean, boolean, boolean, boolean) from public;

-- Seats used in a faculty (tickets holding a seat).
create or replace function private.faculty_seats(p_faculty_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.registrations r
  join public.tickets t on t.registration_id = r.id
  where r.faculty_id = p_faculty_id and t.status in ('active', 'checked_in', 'pending_payment');
$$;
revoke all on function private.faculty_seats(uuid) from public;

-- Releases seats of unpaid orders whose hold ran out. Returns the count.
create or replace function private.expire_order_holds()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ids uuid[];
begin
  with expired as (
    update public.orders o
       set status = 'expired'
     where o.status = 'awaiting_payment' and o.hold_expires_at is not null and o.hold_expires_at <= now()
    returning o.id
  )
  select coalesce(array_agg(id), '{}') into v_ids from expired;

  if cardinality(v_ids) = 0 then
    return 0;
  end if;

  update public.tickets t
     set status = 'cancelled', status_reason = 'Payment not received in time',
         status_changed_at = now(), status_changed_by = null
    from public.registrations r
   where t.registration_id = r.id and r.order_id = any (v_ids) and t.status = 'pending_payment';

  update public.registrations r set status = 'cancelled'
   where r.order_id = any (v_ids) and r.status = 'confirmed';

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  select null, 'order.expire', 'order', id::text, '{}'::jsonb from unnest(v_ids) as id;

  return cardinality(v_ids);
end;
$$;
revoke all on function private.expire_order_holds() from public;

-- Validates the school year against an event's allowed list (null = any).
create or replace function private.school_year_allowed(p_event_id uuid, p_school_year text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select e.allowed_school_years is null or p_school_year = any (e.allowed_school_years)
                      from public.events e where e.id = p_event_id), false);
$$;
revoke all on function private.school_year_allowed(uuid, text) from public;

-- Queues the student's confirmation email for each ticket of an order.
create or replace function private.enqueue_order_confirmations(p_order_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  -- One email per order: it shows the shared QR and lists every day it covers.
  insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key)
  select 'registration_confirmation', t.user_id, t.id, p.email, p.preferred_locale, 'confirmation:' || t.id::text
  from public.registrations r
  join public.tickets t on t.registration_id = r.id
  join public.profiles p on p.id = t.user_id
  join public.events e on e.id = r.event_id
  where r.order_id = p_order_id and t.status = 'active'
  order by e.starts_at nulls last, e.kind desc
  limit 1
  on conflict (idempotency_key) do nothing;
$$;
revoke all on function private.enqueue_order_confirmations(uuid) from public;

-- First ticket of an order (earliest day), used for payment emails.
create or replace function private.order_primary_ticket(p_order_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select t.id
  from public.registrations r
  join public.tickets t on t.registration_id = r.id
  join public.events e on e.id = r.event_id
  where r.order_id = p_order_id
  order by e.starts_at nulls last, e.kind desc
  limit 1;
$$;
revoke all on function private.order_primary_ticket(uuid) from public;

-- ---------------------------------------------------------------------------
-- book_tickets: one booking for the summit, the workshop day or both.
--
-- Transactional: expires stale holds, locks the event rows (fixed order),
-- validates windows, grades, capacity, faculty and transport, prices the
-- booking from ticket_packages, and creates the order, registrations,
-- tickets (sharing one reference + admission token) and outbox rows.
--
-- A student who already holds a ticket for one day can add the other day;
-- they pay the difference between the combined package and what they hold.
--
-- Outcomes: booked | already_registered | pending_order | nothing_selected |
--   closed | sold_out | grade_not_allowed | faculty_required |
--   invalid_faculty | faculty_full | transport_required | invalid_transport |
--   package_unavailable | event_not_found | retry
-- Each failure carries `day` ('summit' | 'workshop') where it applies.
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
      id, email, full_name, school_name, school_year, certificate_type, governorate, phone,
      preferred_locale, marketing_opt_in, privacy_ack_at
    ) values (
      p_user_id, p_email, btrim(p_full_name), btrim(p_school_name), p_school_year, p_certificate_type,
      p_governorate, nullif(btrim(coalesce(p_phone, '')), ''),
      coalesce(p_locale, 'en'), coalesce(p_marketing_opt_in, false), now()
    )
    on conflict (id) do update set
      email            = excluded.email,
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
-- submit_payment_receipt: the owner attaches (or replaces) their InstaPay
-- receipt. Outcomes: submitted | not_found | expired | invalid_state
-- ---------------------------------------------------------------------------
create or replace function public.submit_payment_receipt(
  p_user_id       uuid,
  p_order_id      uuid,
  p_receipt_path  text,
  p_payer_note    text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.orders%rowtype;
begin
  if p_receipt_path is null or p_receipt_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$' then
    raise exception 'invalid receipt path' using errcode = '22023';
  end if;

  perform private.expire_order_holds();

  select * into v_order from public.orders o where o.id = p_order_id and o.user_id = p_user_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  -- Receipts are stored under <user id>/<order id>/.
  if split_part(p_receipt_path, '/', 1) <> p_user_id::text or split_part(p_receipt_path, '/', 2) <> p_order_id::text then
    raise exception 'receipt path does not belong to this order' using errcode = '22023';
  end if;
  if v_order.status = 'expired' then
    return jsonb_build_object('outcome', 'expired');
  end if;
  if v_order.status not in ('awaiting_payment', 'in_review') then
    return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
  end if;

  update public.orders
     set status = 'in_review',
         receipt_path = p_receipt_path,
         receipt_uploaded_at = now(),
         payer_note = nullif(btrim(coalesce(p_payer_note, '')), ''),
         -- The seat stays held while an organiser checks the receipt.
         hold_expires_at = null
   where id = v_order.id;

  return jsonb_build_object('outcome', 'submitted', 'previous_path', v_order.receipt_path);
end;
$$;

-- ---------------------------------------------------------------------------
-- review_order (admin): approve | reject | cancel
--  approve: awaiting_payment / in_review -> paid; tickets become active and
--           confirmation emails are queued.
--  reject:  in_review -> awaiting_payment with a fresh hold and a note; the
--           student uploads a new receipt.
--  cancel:  awaiting_payment / in_review -> cancelled; seats released.
-- Outcomes: updated | forbidden | not_found | invalid_state | note_required
-- ---------------------------------------------------------------------------
create or replace function public.review_order(
  p_admin_id  uuid,
  p_order_id  uuid,
  p_action    text,
  p_note      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders%rowtype;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_hold    integer;
  v_status  text;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if p_action not in ('approve', 'reject', 'cancel') then
    raise exception 'invalid action' using errcode = '22023';
  end if;

  perform private.expire_order_holds();

  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_action = 'approve' then
    if v_order.status not in ('awaiting_payment', 'in_review') then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    update public.orders
       set status = 'paid', paid_at = now(), hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    update public.tickets t
       set status = 'active', status_changed_at = now(), status_changed_by = p_admin_id
      from public.registrations r
     where t.registration_id = r.id and r.order_id = v_order.id and t.status = 'pending_payment';
    perform private.enqueue_order_confirmations(v_order.id);
    v_status := 'paid';

  elsif p_action = 'reject' then
    if v_order.status <> 'in_review' then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    if v_note is null then
      return jsonb_build_object('outcome', 'note_required');
    end if;
    select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
    update public.orders
       set status = 'awaiting_payment', receipt_path = null, receipt_uploaded_at = null,
           hold_expires_at = now() + make_interval(hours => coalesce(v_hold, 48)),
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key, requested_by)
    select 'payment_rejected', p.id, private.order_primary_ticket(v_order.id), p.email, p.preferred_locale,
           'payment_rejected:' || v_order.id::text || ':' || gen_random_uuid()::text, p_admin_id
      from public.profiles p where p.id = v_order.user_id;
    v_status := 'awaiting_payment';

  else
    if v_order.status not in ('awaiting_payment', 'in_review') then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    update public.orders
       set status = 'cancelled', hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    update public.tickets t
       set status = 'cancelled', status_reason = coalesce(v_note, 'Booking cancelled'),
           status_changed_at = now(), status_changed_by = p_admin_id
      from public.registrations r
     where t.registration_id = r.id and r.order_id = v_order.id and t.status = 'pending_payment';
    update public.registrations set status = 'cancelled' where order_id = v_order.id;
    v_status := 'cancelled';
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'order.' || p_action, 'order', v_order.id::text,
          jsonb_build_object('from', v_order.status, 'to', v_status, 'amount_egp', v_order.amount_egp,
                             'note', v_note, 'receipt_path', v_order.receipt_path));

  return jsonb_build_object('outcome', 'updated', 'order_status', v_status, 'receipt_path', v_order.receipt_path);
end;
$$;

-- Public wrapper for the cron worker / admin pages.
create or replace function public.expire_order_holds()
returns integer
language sql
security definer
set search_path = ''
as $$
  select private.expire_order_holds();
$$;

-- ---------------------------------------------------------------------------
-- set_ticket_status (v2): unpaid tickets can't be reactivated or revoked
-- here (orders are handled in /admin/payments).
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
  v_order_ok   boolean;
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
    -- Only tickets that were paid for (or free) can come back.
    select coalesce(o.status = 'paid', true) into v_order_ok
      from public.registrations r left join public.orders o on o.id = r.order_id
     where r.id = v_ticket.registration_id;
    if not coalesce(v_order_ok, true) then
      return jsonb_build_object('outcome', 'invalid_transition', 'ticket_status', v_ticket.status, 'reason', 'unpaid');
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
-- Scanner: tickets are resolved within the day being scanned. The summary
-- tells staff which days the QR covers, the faculty and the pickup point.
-- New outcome: unpaid (pending_payment). wrong_event = the QR is real but
-- not for this day.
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

-- Finds the ticket for this day; reports wrong_event when the code exists
-- only for another day. Returns the ticket id or an outcome.
create or replace function private.resolve_scan(p_event_id uuid, p_token_hash bytea, p_reference text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_token_hash is not null then
    select t.id into v_id from public.tickets t where t.token_hash = p_token_hash and t.event_id = p_event_id;
    if v_id is null then
      return jsonb_build_object('outcome',
        case when exists (select 1 from public.tickets t where t.token_hash = p_token_hash) then 'wrong_event' else 'invalid' end);
    end if;
  else
    select t.id into v_id from public.tickets t where t.reference = upper(btrim(p_reference)) and t.event_id = p_event_id;
    if v_id is null then
      return jsonb_build_object('outcome',
        case when exists (select 1 from public.tickets t where t.reference = upper(btrim(p_reference))) then 'wrong_event' else 'invalid' end);
    end if;
  end if;
  return jsonb_build_object('ticket_id', v_id);
end;
$$;
revoke all on function private.resolve_scan(uuid, bytea, text) from public;

-- Summary for a code that belongs to another day (so staff can say which).
create or replace function private.other_day_summary(p_token_hash bytea, p_reference text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select private.ticket_summary(t.id)
  from public.tickets t
  where (p_token_hash is not null and t.token_hash = p_token_hash)
     or (p_token_hash is null and t.reference = upper(btrim(p_reference)))
  order by t.created_at
  limit 1;
$$;
revoke all on function private.other_day_summary(bytea, text) from public;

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
  v_resolved jsonb;
  v_ticket   public.tickets%rowtype;
begin
  if not private.has_role(p_staff_id, array['staff', 'admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if (p_token_hash is null) = (p_reference is null) then
    raise exception 'provide exactly one of token hash or reference' using errcode = '22023';
  end if;

  v_resolved := private.resolve_scan(p_event_id, p_token_hash, p_reference);
  if v_resolved ? 'outcome' then
    if v_resolved ->> 'outcome' = 'wrong_event' then
      return coalesce(private.other_day_summary(p_token_hash, p_reference), '{}'::jsonb) || v_resolved;
    end if;
    return v_resolved;
  end if;
  select * into v_ticket from public.tickets t where t.id = (v_resolved ->> 'ticket_id')::uuid;

  return private.ticket_summary(v_ticket.id) || jsonb_build_object(
    'outcome',
    case v_ticket.status
      when 'active' then 'valid'
      when 'checked_in' then 'already_checked_in'
      when 'pending_payment' then 'unpaid'
      else v_ticket.status
    end
  );
end;
$$;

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
  v_resolved jsonb;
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

  v_resolved := private.resolve_scan(p_event_id, p_token_hash, p_reference);
  if v_resolved ? 'outcome' then
    if v_resolved ->> 'outcome' = 'wrong_event' then
      return coalesce(private.other_day_summary(p_token_hash, p_reference), '{}'::jsonb) || v_resolved;
    end if;
    return v_resolved;
  end if;
  select * into v_ticket from public.tickets t where t.id = (v_resolved ->> 'ticket_id')::uuid for update;

  if v_ticket.status = 'checked_in' then
    return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'already_checked_in');
  end if;
  if v_ticket.status = 'pending_payment' then
    return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'unpaid');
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
          jsonb_build_object('reference', v_ticket.reference, 'method', p_method, 'event_id', v_ticket.event_id));

  return private.ticket_summary(v_ticket.id) || jsonb_build_object('outcome', 'approved');
end;
$$;

-- ---------------------------------------------------------------------------
-- set_transport_choice (v3): the bus is part of the paid package, so a
-- student can only switch pickup point while already on the bus. Admins can
-- change anything.
-- New outcome: bus_locked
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
-- event_stats (v2): adds seats waiting for payment.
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
    'capacity',      (select e.capacity from public.events e where e.id = p_event_id),
    'remaining',     greatest((select e.capacity from public.events e where e.id = p_event_id)
                              - count(*) filter (where t.status in ('active', 'checked_in', 'pending_payment')), 0),
    'email_failed',  (select count(*) from public.email_outbox o
                       join public.tickets t2 on t2.id = o.ticket_id
                      where t2.event_id = p_event_id and o.status = 'failed')
  )
  from public.tickets t
  where t.event_id = p_event_id;
$$;

-- Payment totals for the admin overview.
create or replace function public.payment_stats()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'awaiting_payment', count(*) filter (where o.status = 'awaiting_payment'),
    'in_review',        count(*) filter (where o.status = 'in_review'),
    'paid',             count(*) filter (where o.status = 'paid' and o.amount_egp > 0),
    'revenue_egp',      coalesce(sum(o.amount_egp) filter (where o.status = 'paid'), 0),
    'pending_egp',      coalesce(sum(o.amount_egp) filter (where o.status in ('awaiting_payment', 'in_review')), 0)
  )
  from public.orders o;
$$;

-- Seats taken per faculty (holding a seat).
create or replace function public.faculty_summary(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_object_agg(s.faculty_id::text, s.n), '{}'::jsonb)
  from (
    select r.faculty_id, count(*) as n
    from public.registrations r
    join public.tickets t on t.registration_id = r.id
    where r.event_id = p_event_id and r.faculty_id is not null
      and t.status in ('active', 'checked_in', 'pending_payment')
    group by r.faculty_id
  ) s;
$$;

-- ---------------------------------------------------------------------------
-- Admin: faculties, prices, payment settings
-- ---------------------------------------------------------------------------
create or replace function public.save_faculty(
  p_admin_id    uuid,
  p_event_id    uuid,
  p_faculty_id  uuid,
  p_data        jsonb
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

  if p_faculty_id is null then
    insert into public.faculties (event_id, name_en, name_ar, description_en, description_ar,
                                  specialisations_en, specialisations_ar, capacity, sort_order, is_active)
    values (
      p_event_id,
      btrim(p_data ->> 'name_en'),
      btrim(p_data ->> 'name_ar'),
      nullif(btrim(coalesce(p_data ->> 'description_en', '')), ''),
      nullif(btrim(coalesce(p_data ->> 'description_ar', '')), ''),
      nullif(btrim(coalesce(p_data ->> 'specialisations_en', '')), ''),
      nullif(btrim(coalesce(p_data ->> 'specialisations_ar', '')), ''),
      (p_data ->> 'capacity')::integer,
      coalesce((p_data ->> 'sort_order')::integer, 0),
      coalesce((p_data ->> 'is_active')::boolean, true)
    )
    returning id into v_id;
  else
    update public.faculties set
      name_en            = btrim(p_data ->> 'name_en'),
      name_ar            = btrim(p_data ->> 'name_ar'),
      description_en     = nullif(btrim(coalesce(p_data ->> 'description_en', '')), ''),
      description_ar     = nullif(btrim(coalesce(p_data ->> 'description_ar', '')), ''),
      specialisations_en = nullif(btrim(coalesce(p_data ->> 'specialisations_en', '')), ''),
      specialisations_ar = nullif(btrim(coalesce(p_data ->> 'specialisations_ar', '')), ''),
      capacity           = (p_data ->> 'capacity')::integer,
      sort_order         = coalesce((p_data ->> 'sort_order')::integer, 0),
      is_active          = coalesce((p_data ->> 'is_active')::boolean, true)
    where id = p_faculty_id and event_id = p_event_id
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('outcome', 'not_found');
    end if;
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, case when p_faculty_id is null then 'faculty.create' else 'faculty.update' end,
          'faculty', v_id::text,
          jsonb_build_object('name_en', btrim(p_data ->> 'name_en'), 'capacity', p_data -> 'capacity',
                             'is_active', coalesce((p_data ->> 'is_active')::boolean, true)));

  return jsonb_build_object('outcome', case when p_faculty_id is null then 'created' else 'updated' end, 'id', v_id);
end;
$$;

create or replace function public.delete_faculty(p_admin_id uuid, p_faculty_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_faculty public.faculties%rowtype;
  v_count   integer;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  select * into v_faculty from public.faculties f where f.id = p_faculty_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  select count(*)::integer into v_count from public.registrations r where r.faculty_id = p_faculty_id;
  if v_count > 0 then
    return jsonb_build_object('outcome', 'in_use', 'count', v_count);
  end if;
  delete from public.faculties where id = p_faculty_id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'faculty.delete', 'faculty', p_faculty_id::text, jsonb_build_object('name_en', v_faculty.name_en));
  return jsonb_build_object('outcome', 'deleted');
end;
$$;

-- p_prices: { "<package code>": <price>, ... }. Unknown codes are ignored.
create or replace function public.save_package_prices(p_admin_id uuid, p_prices jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  select jsonb_object_agg(code, price_egp) into v_before from public.ticket_packages;

  update public.ticket_packages tp
     set price_egp = (p_prices ->> tp.code)::integer
   where p_prices ? tp.code and tp.price_egp is distinct from (p_prices ->> tp.code)::integer;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'prices.update', 'ticket_packages', null,
          jsonb_build_object('before', v_before, 'after', (select jsonb_object_agg(code, price_egp) from public.ticket_packages)));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

create or replace function public.save_payment_settings(p_admin_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  insert into public.payment_settings (id) values (true) on conflict do nothing;
  update public.payment_settings set
    instapay_address = nullif(btrim(coalesce(p_data ->> 'instapay_address', '')), ''),
    account_name     = nullif(btrim(coalesce(p_data ->> 'account_name', '')), ''),
    phone            = nullif(btrim(coalesce(p_data ->> 'phone', '')), ''),
    notes_en         = nullif(btrim(coalesce(p_data ->> 'notes_en', '')), ''),
    notes_ar         = nullif(btrim(coalesce(p_data ->> 'notes_ar', '')), ''),
    hold_hours       = coalesce((p_data ->> 'hold_hours')::integer, 48)
  where id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'payments.update_settings', 'payment_settings', null,
          jsonb_build_object('hold_hours', coalesce((p_data ->> 'hold_hours')::integer, 48)));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin views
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
  o.amount_egp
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
    where r.order_id = o.id limit 1) as reference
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
    'public.book_tickets(uuid, text, uuid, uuid, boolean, boolean, text, text, text, text, text, text, text, boolean, boolean, boolean, uuid, boolean, uuid, uuid, text, bytea, text)',
    'public.submit_payment_receipt(uuid, uuid, text, text)',
    'public.review_order(uuid, uuid, text, text)',
    'public.expire_order_holds()',
    'public.set_ticket_status(uuid, uuid, text, text)',
    'public.lookup_ticket(uuid, uuid, bytea, text)',
    'public.approve_check_in(uuid, uuid, bytea, text, text)',
    'public.set_transport_choice(uuid, uuid, boolean, uuid)',
    'public.event_stats(uuid)',
    'public.payment_stats()',
    'public.faculty_summary(uuid)',
    'public.save_faculty(uuid, uuid, uuid, jsonb)',
    'public.delete_faculty(uuid, uuid)',
    'public.save_package_prices(uuid, jsonb)',
    'public.save_payment_settings(uuid, jsonb)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------------
-- Data: the summit is now paid, both days are for grades 10–12.
-- ---------------------------------------------------------------------------
update public.events
   set allowed_school_years = array['grade_10', 'grade_11', 'grade_12'],
       description_en = 'A summit for high-school students to explore universities, majors and careers — find your path, shape your future.',
       description_ar = 'قمة لطلاب المرحلة الثانوية لاستكشاف الجامعات والتخصصات والمسارات المهنية — اكتشف طريقك واصنع مستقبلك.'
 where slug = 'bousla-summit' and kind = 'summit';

-- Workshop day: 30 Jan 2027, 9:30 AM – 3:30 PM at UH-GAF. Capacity 0 and
-- registration closed until an organiser opens it in /admin/settings.
insert into public.events (
  slug, kind, title_en, title_ar, description_en, description_ar,
  starts_at, ends_at, time_confirmed,
  venue_name_en, venue_name_ar, venue_address_en, venue_address_ar,
  capacity, registration_open, allowed_school_years
) values (
  'bousla-workshop', 'workshop',
  'Bousla Workshop Day',
  'يوم ورش بوصلة',
  'Spend a day inside a university faculty: pick one of 7 faculties at the University of Hertfordshire (UH-GAF) and tour its specialisations with students and professors.',
  'اقضِ يومًا داخل كلية جامعية: اختر كلية من ٧ كليات في جامعة هيرتفوردشاير (UH-GAF) وتجوّل بين تخصصاتها مع الطلاب والأساتذة.',
  '2027-01-30 09:30:00+02', '2027-01-30 15:30:00+02', true,
  'University of Hertfordshire (UH-GAF)', 'جامعة هيرتفوردشاير (UH-GAF)',
  'Global Academic Foundation, New Administrative Capital, Egypt', 'المؤسسة الأكاديمية الدولية، العاصمة الإدارية الجديدة، مصر',
  0, false, array['grade_10', 'grade_11', 'grade_12']
)
on conflict (slug) do nothing;

-- Faculties (UH-GAF schools; Engineering and Computer Science are separate
-- tours). Editable in /admin/faculties.
insert into public.faculties (event_id, name_en, name_ar, specialisations_en, specialisations_ar, sort_order)
select e.id, v.name_en, v.name_ar, v.spec_en, v.spec_ar, v.sort_order
from public.events e
cross join (values
  ('Engineering', 'الهندسة',
   E'Civil Engineering\nElectrical and Electronic Engineering\nMechanical Engineering & Mechatronics',
   E'الهندسة المدنية\nالهندسة الكهربائية والإلكترونية\nالهندسة الميكانيكية والميكاترونكس', 10),
  ('Computer Science', 'علوم الحاسب',
   E'Computer Science (Artificial Intelligence)\nComputer Science (Cyber Security and Networks)',
   E'علوم الحاسب (الذكاء الاصطناعي)\nعلوم الحاسب (الأمن السيبراني والشبكات)', 20),
  ('Business', 'إدارة الأعمال',
   E'Business Administration\nAccounting & Finance\nEconomics & Finance\nBusiness Analytics and AI\nBusiness and FinTech\nAdvertising & Digital Marketing',
   E'إدارة الأعمال\nالمحاسبة والتمويل\nالاقتصاد والتمويل\nتحليلات الأعمال والذكاء الاصطناعي\nالأعمال والتكنولوجيا المالية\nالإعلان والتسويق الرقمي', 30),
  ('Life & Medical Sciences', 'علوم الحياة والعلوم الطبية',
   E'Pharmacy (MPharm)\nPharmaceutical Science\nNutrition & Dietetics\nPsychology',
   E'الصيدلة\nالعلوم الصيدلانية\nالتغذية وعلم التغذية العلاجية\nعلم النفس', 40),
  ('Health (Physiotherapy)', 'الصحة (العلاج الطبيعي)',
   E'Physiotherapy',
   E'العلاج الطبيعي', 50),
  ('Humanities (Mass Communication)', 'العلوم الإنسانية (الإعلام)',
   E'Mass Communication',
   E'الإعلام', 60),
  ('Creative Arts', 'الفنون الإبداعية',
   E'Architecture\nInterior Architecture and Design\nDigital Media Design\nFashion & Fashion Business',
   E'العمارة\nالعمارة الداخلية والتصميم\nتصميم الوسائط الرقمية\nالأزياء وأعمال الأزياء', 70)
) as v (name_en, name_ar, spec_en, spec_ar, sort_order)
where e.slug = 'bousla-workshop'
  and not exists (select 1 from public.faculties f where f.event_id = e.id);

-- The workshop uses the same meeting points (pickup times set per day in
-- /admin/transport).
insert into public.transport_points (event_id, name_en, name_ar, details_en, details_ar, sort_order, is_active)
select w.id, tp.name_en, tp.name_ar, tp.details_en, tp.details_ar, tp.sort_order, tp.is_active
from public.events w
join public.events s on s.slug = 'bousla-summit'
join public.transport_points tp on tp.event_id = s.id
where w.slug = 'bousla-workshop'
  and not exists (select 1 from public.transport_points x where x.event_id = w.id);

-- Prices (EGP). The bus adds 50 per day; both days save 50.
insert into public.ticket_packages (code, includes_summit, summit_bus, includes_workshop, workshop_bus, price_egp) values
  ('summit',            true,  false, false, false, 100),
  ('summit_bus',        true,  true,  false, false, 150),
  ('workshop',          false, false, true,  false, 250),
  ('workshop_bus',      false, false, true,  true,  300),
  ('both',              true,  false, true,  false, 300),
  ('both_summit_bus',   true,  true,  true,  false, 350),
  ('both_workshop_bus', true,  false, true,  true,  350),
  ('both_buses',        true,  true,  true,  true,  400)
on conflict (code) do nothing;


-- ---------------------------------------------------------------------------
-- 20261213000100_bus_tracking.sql
-- ---------------------------------------------------------------------------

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



-- ---------------------------------------------------------------------------
-- 20261213000200_bus_tracker_app.sql
-- ---------------------------------------------------------------------------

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


-- Bousla Summit — InstaPay payment link
--
-- payment_settings.payment_link: an InstaPay "pay me" link (https://ipn.eg/…).
-- Students get a "Pay with InstaPay" button (opens the InstaPay app on a
-- phone) and a QR code of the link to scan from a computer. Editable in
-- /admin/payments. The organisers' InstaPay details are set here too.

alter table public.payment_settings
  add column if not exists payment_link text
    check (payment_link is null or (char_length(payment_link) <= 300 and payment_link ~ '^https://[^\s]+$'));

create or replace function public.save_payment_settings(p_admin_id uuid, p_data jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  insert into public.payment_settings (id) values (true) on conflict do nothing;
  update public.payment_settings set
    instapay_address = nullif(btrim(coalesce(p_data ->> 'instapay_address', '')), ''),
    account_name     = nullif(btrim(coalesce(p_data ->> 'account_name', '')), ''),
    phone            = nullif(btrim(coalesce(p_data ->> 'phone', '')), ''),
    notes_en         = nullif(btrim(coalesce(p_data ->> 'notes_en', '')), ''),
    notes_ar         = nullif(btrim(coalesce(p_data ->> 'notes_ar', '')), ''),
    hold_hours       = coalesce((p_data ->> 'hold_hours')::integer, 48),
    -- Older admin pages don't send the link: keep it then.
    payment_link     = case when p_data ? 'payment_link'
                            then nullif(btrim(coalesce(p_data ->> 'payment_link', '')), '')
                            else payment_link end
  where id;
  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'payments.update_settings', 'payment_settings', null,
          jsonb_build_object('hold_hours', coalesce((p_data ->> 'hold_hours')::integer, 48)));
  return jsonb_build_object('outcome', 'updated');
end;
$$;

revoke all on function public.save_payment_settings(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_payment_settings(uuid, jsonb) to service_role;

-- The organisers' InstaPay account (Dec 2026). Change it any time in /admin/payments.
insert into public.payment_settings (id) values (true) on conflict do nothing;
update public.payment_settings set
  instapay_address = 'bousla.tajan@instapay',
  payment_link     = 'https://ipn.eg/S/bousla.tajan/instapay/65XG5c'
where id;



-- ---------------------------------------------------------------------------
-- 20261214000100_ticket_link.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — registration without email verification
--
-- Students now register in one step: the email is typed in the booking form,
-- no verification link or code. Their emails carry a personal
-- "Open my ticket" link (/my-ticket/<user id>.<signature>) that signs them in.
-- The signature covers profiles.ticket_link_version, so bumping it revokes
-- every link sent to that one student (e.g. one they forwarded by mistake):
--
--   update public.profiles set ticket_link_version = ticket_link_version + 1
--   where lower(email) = lower('student@example.com');
--
-- Students can read it with their profile but can't change it (the update
-- grant on profiles lists its columns explicitly).

alter table public.profiles
  add column if not exists ticket_link_version integer not null default 1
    check (ticket_link_version between 1 and 1000000);

comment on column public.profiles.ticket_link_version is
  'Version signed into the student''s "Open my ticket" email link. Increment to revoke links already sent.';


-- Bousla Summit — grade 9 for the summit, parent tickets, bus seat limits
--
-- * Grade 9 can book the summit; the workshop day stays grades 10–12.
--   A student can't change their grade to one a day they hold doesn't allow
--   (e.g. grade 9 while holding a workshop ticket): organisers fix that.
-- * Parents: profiles.attendee_type = 'parent'. A parent books the summit
--   only (with or without the bus) through book_parent_ticket, at the same
--   prices as students, from the summit's shared capacity. There is no
--   limit per child and no link to a student account. Parents have no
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
    else relation is not null and child_name is not null and phone is not null
  end
);

create index profiles_attendee_type_idx on public.profiles (attendee_type);

-- Parents edit their own details like students do (not their type).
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
-- summit row, checks the window, capacity (shared with students) and the
-- bus, prices it like a student's
-- summit ticket, and creates the order, registration, ticket and email.
--
-- Outcomes: booked | already_registered | pending_order | wrong_audience |
--   closed | sold_out | transport_required |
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
  if nullif(btrim(coalesce(p_child_name, '')), '') is null or nullif(btrim(coalesce(p_phone, '')), '') is null then
    raise exception 'missing parent details' using errcode = '22023';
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
      relation, child_name, child_school, child_grade, occupation, education_level, heard_from, interests,
      preferred_locale, marketing_opt_in, privacy_ack_at
    ) values (
      p_user_id, p_email, 'parent', btrim(p_full_name), null, null, null, p_governorate, btrim(p_phone),
      p_relation, btrim(p_child_name), nullif(btrim(coalesce(p_child_school, '')), ''), p_child_grade,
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
    'public.book_parent_ticket(uuid, text, uuid, text, text, text, text, text, text, text, text, text, text, text[], text, boolean, boolean, boolean, uuid, text, bytea, text)',
    'public.transport_point_seats(uuid)'
  ] loop
    execute format('revoke all on function %s from public, anon, authenticated', fn);
    execute format('grant execute on function %s to service_role', fn);
  end loop;
end;
$$;


-- ---------------------------------------------------------------------------
-- 20261220000100_staff_permissions.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — staff permissions
--
-- Organisers give each team member only the jobs they do:
--   'staff'    → Scan tickets at the door (the entry scanner)
--   'approver' → Check InstaPay receipts: approve, or send back for a new one
--   'admin'    → Everything (settings, students, buses, staff, cancel bookings)
-- A person may hold several (for example scan + approve). 'bus_moderator'
-- stays managed per bus in /admin/buses.
--
-- * user_roles accepts 'approver'.
-- * set_staff_access(admin, email, roles[]) sets a person's whole set of
--   permissions in one step (adds the missing ones, removes the rest).
-- * set_user_role accepts 'approver' too.
-- * review_order: approvers may approve and send back; cancelling a booking
--   stays with admins.

alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('staff', 'admin', 'bus_moderator', 'approver'));

-- ---------------------------------------------------------------------------
-- set_staff_access (admin)
-- Outcomes: updated | unchanged | forbidden | user_not_found | cannot_demote_self
-- ---------------------------------------------------------------------------
create or replace function public.set_staff_access(
  p_admin_id  uuid,
  p_email     text,
  p_roles     text[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_roles    text[] := coalesce(p_roles, array[]::text[]);
  v_before   text[];
  v_added    text[];
  v_removed  text[];
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;
  if exists (select 1 from unnest(v_roles) r where r not in ('staff', 'approver', 'admin')) then
    raise exception 'invalid role' using errcode = '22023';
  end if;

  select u.id into v_user_id from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if v_user_id is null then
    return jsonb_build_object('outcome', 'user_not_found');
  end if;

  if v_user_id = p_admin_id and not ('admin' = any (v_roles)) then
    return jsonb_build_object('outcome', 'cannot_demote_self');
  end if;

  select coalesce(array_agg(r.role order by r.role), array[]::text[]) into v_before
    from public.user_roles r
   where r.user_id = v_user_id and r.role in ('staff', 'approver', 'admin');

  select coalesce(array_agg(x order by x), array[]::text[]) into v_added
    from (select distinct unnest(v_roles) x) s where not (x = any (v_before));
  select coalesce(array_agg(x order by x), array[]::text[]) into v_removed
    from unnest(v_before) x where not (x = any (v_roles));

  if cardinality(v_added) = 0 and cardinality(v_removed) = 0 then
    return jsonb_build_object('outcome', 'unchanged', 'user_id', v_user_id);
  end if;

  insert into public.user_roles (user_id, role, granted_by)
  select v_user_id, x, p_admin_id from unnest(v_added) x
  on conflict do nothing;
  delete from public.user_roles
   where user_id = v_user_id and role = any (v_removed);

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'staff.set_access', 'user', v_user_id::text,
          jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_removed)));

  return jsonb_build_object('outcome', 'updated', 'user_id', v_user_id);
end;
$$;

-- set_user_role: also accepts 'approver'.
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
  if p_role not in ('staff', 'admin', 'approver') then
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

-- review_order: approvers may approve and send back; cancel stays admin-only.
create or replace function public.review_order(
  p_admin_id  uuid,
  p_order_id  uuid,
  p_action    text,
  p_note      text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order   public.orders%rowtype;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
  v_hold    integer;
  v_status  text;
begin
  if p_action not in ('approve', 'reject', 'cancel') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if not private.has_role(p_admin_id, case when p_action = 'cancel' then array['admin'] else array['admin', 'approver'] end) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  perform private.expire_order_holds();

  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_action = 'approve' then
    if v_order.status not in ('awaiting_payment', 'in_review') then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    update public.orders
       set status = 'paid', paid_at = now(), hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    update public.tickets t
       set status = 'active', status_changed_at = now(), status_changed_by = p_admin_id
      from public.registrations r
     where t.registration_id = r.id and r.order_id = v_order.id and t.status = 'pending_payment';
    perform private.enqueue_order_confirmations(v_order.id);
    v_status := 'paid';

  elsif p_action = 'reject' then
    if v_order.status <> 'in_review' then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    if v_note is null then
      return jsonb_build_object('outcome', 'note_required');
    end if;
    select ps.hold_hours into v_hold from public.payment_settings ps where ps.id;
    update public.orders
       set status = 'awaiting_payment', receipt_path = null, receipt_uploaded_at = null,
           hold_expires_at = now() + make_interval(hours => coalesce(v_hold, 48)),
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    insert into public.email_outbox (kind, user_id, ticket_id, to_email, locale, idempotency_key, requested_by)
    select 'payment_rejected', p.id, private.order_primary_ticket(v_order.id), p.email, p.preferred_locale,
           'payment_rejected:' || v_order.id::text || ':' || gen_random_uuid()::text, p_admin_id
      from public.profiles p where p.id = v_order.user_id;
    v_status := 'awaiting_payment';

  else
    if v_order.status not in ('awaiting_payment', 'in_review') then
      return jsonb_build_object('outcome', 'invalid_state', 'order_status', v_order.status);
    end if;
    update public.orders
       set status = 'cancelled', hold_expires_at = null,
           reviewed_by = p_admin_id, reviewed_at = now(), review_note = v_note
     where id = v_order.id;
    update public.tickets t
       set status = 'cancelled', status_reason = coalesce(v_note, 'Booking cancelled'),
           status_changed_at = now(), status_changed_by = p_admin_id
      from public.registrations r
     where t.registration_id = r.id and r.order_id = v_order.id and t.status = 'pending_payment';
    update public.registrations set status = 'cancelled' where order_id = v_order.id;
    v_status := 'cancelled';
  end if;

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'order.' || p_action, 'order', v_order.id::text,
          jsonb_build_object('from', v_order.status, 'to', v_status, 'amount_egp', v_order.amount_egp,
                             'note', v_note, 'receipt_path', v_order.receipt_path));

  return jsonb_build_object('outcome', 'updated', 'order_status', v_status, 'receipt_path', v_order.receipt_path);
end;
$$;

revoke all on function public.set_staff_access(uuid, text, text[]) from public, anon, authenticated;
grant execute on function public.set_staff_access(uuid, text, text[]) to service_role;
revoke all on function public.set_user_role(uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.set_user_role(uuid, text, text, boolean) to service_role;
revoke all on function public.review_order(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.review_order(uuid, uuid, text, text) to service_role;


-- ---------------------------------------------------------------------------
-- 20261221000100_promo_codes.sql
-- ---------------------------------------------------------------------------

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

-- Bousla Summit — details from the 22 Dec 2026 portfolio
--
-- * Summit start moves from 2:00 PM to 12:00 PM (Africa/Cairo). Only a row
--   still on the old 2:00 PM start changes, so a time an admin has set since
--   is kept.
-- * Adds the Third Settlement meeting point to both days, between First and
--   Fifth. Skipped where it already exists. Safe to run more than once.

update public.events
   set starts_at = '2027-02-05 12:00:00+02'
 where slug = 'bousla-summit'
   and starts_at = '2027-02-05 14:00:00+02';

insert into public.transport_points (event_id, name_en, name_ar, sort_order, is_active)
select e.id, 'Third Settlement', 'التجمع الثالث', 15, true
from public.events e
where e.slug in ('bousla-summit', 'bousla-workshop')
  and not exists (
    select 1 from public.transport_points tp
    where tp.event_id = e.id
      and (tp.name_en ilike '%third settlement%' or tp.name_ar like '%التجمع الثالث%')
  );


-- ---------------------------------------------------------------------------
-- 20261223000100_team_bus_moderators.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — bus moderators from the team screen
--
-- Organisers can now add a bus moderator in /admin/staff together with the
-- other team permissions: tick "Bus moderator" and pick their bus for each
-- day. The 'bus_moderator' role itself still follows buses.moderator_id
-- (trigger buses_moderator_role), so /admin/buses and the team screen always
-- agree.
--
-- set_moderator_buses(admin, email, bus_ids[]) makes the person the moderator
-- of exactly these buses (at most one per day) and takes them off any other
-- bus. A bus that had someone else now has this person instead.
-- Outcomes: updated | unchanged | forbidden | user_not_found | not_found |
--           one_bus_per_day

create or replace function public.set_moderator_buses(
  p_admin_id  uuid,
  p_email     text,
  p_bus_ids   uuid[]
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id  uuid;
  v_ids      uuid[] := coalesce(p_bus_ids, array[]::uuid[]);
  v_before   uuid[];
  v_added    uuid[];
  v_removed  uuid[];
  v_replaced jsonb;
begin
  if not private.has_role(p_admin_id, array['admin']) then
    return jsonb_build_object('outcome', 'forbidden');
  end if;

  select u.id into v_user_id from auth.users u
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
  if v_user_id is null then
    return jsonb_build_object('outcome', 'user_not_found');
  end if;

  select coalesce(array_agg(distinct x), array[]::uuid[]) into v_ids from unnest(v_ids) x;
  if (select count(*) from public.buses b where b.id = any (v_ids)) <> cardinality(v_ids) then
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if exists (
    select 1 from public.buses b where b.id = any (v_ids)
    group by b.event_id having count(*) > 1
  ) then
    return jsonb_build_object('outcome', 'one_bus_per_day');
  end if;

  select coalesce(array_agg(b.id), array[]::uuid[]) into v_before
    from public.buses b where b.moderator_id = v_user_id;
  select coalesce(array_agg(x), array[]::uuid[]) into v_added
    from unnest(v_ids) x where not (x = any (v_before));
  select coalesce(array_agg(x), array[]::uuid[]) into v_removed
    from unnest(v_before) x where not (x = any (v_ids));

  if cardinality(v_added) = 0 and cardinality(v_removed) = 0 then
    return jsonb_build_object('outcome', 'unchanged', 'user_id', v_user_id);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('bus_id', b.id, 'moderator_id', b.moderator_id)), '[]'::jsonb)
    into v_replaced
    from public.buses b
   where b.id = any (v_added) and b.moderator_id is not null and b.moderator_id <> v_user_id;

  -- Off the old buses first (one bus per moderator per day is a constraint).
  update public.buses set moderator_id = null
   where id = any (v_removed);
  update public.buses set moderator_id = v_user_id
   where id = any (v_added);

  insert into public.audit_logs (actor_id, action, target_type, target_id, details)
  values (p_admin_id, 'staff.set_buses', 'user', v_user_id::text,
          jsonb_build_object('added', to_jsonb(v_added), 'removed', to_jsonb(v_removed), 'replaced', v_replaced));

  return jsonb_build_object('outcome', 'updated', 'user_id', v_user_id);
end;
$$;

revoke all on function public.set_moderator_buses(uuid, text, uuid[]) from public, anon, authenticated;
grant execute on function public.set_moderator_buses(uuid, text, uuid[]) to service_role;


-- ---------------------------------------------------------------------------
-- 20261228000100_summit_venue_tba.sql
-- ---------------------------------------------------------------------------

-- Bousla Summit — summit venue to be announced
--
-- The summit is no longer at Seven Pillars. Clears its name, address and map
-- link, so the website, tickets and emails say "To be announced" until an
-- admin saves the new venue in /admin/settings. Only a row still naming Seven
-- Pillars changes, so running it again never clears a new venue.

update public.events
   set venue_name_en    = null,
       venue_name_ar    = null,
       venue_address_en = null,
       venue_address_ar = null,
       map_url          = null
 where slug = 'bousla-summit'
   and (venue_name_en ~* 'pillars' or venue_name_ar like '%بيلارز%');


-- ---------------------------------------------------------------------------
-- 20261229000100_staff_workshop_tickets.sql
-- ---------------------------------------------------------------------------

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


-- ---------------------------------------------------------------------------
-- 20261229000200_staff_promo_codes.sql
-- ---------------------------------------------------------------------------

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

-- Verify: should list the workshop day (30 Jan 2027) and the summit (5 Feb 2027),
-- both with capacity 0 and registration closed until you open them in /admin/settings.
select slug, kind, title_en, starts_at, capacity, registration_open from public.events order by starts_at;
