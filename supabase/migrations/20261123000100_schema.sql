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
