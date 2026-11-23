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
