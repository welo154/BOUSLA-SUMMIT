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
