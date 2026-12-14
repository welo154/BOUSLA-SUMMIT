-- =============================================================================
-- Bousla Summit — one-time upgrade: registration without email verification.
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Adds profiles.ticket_link_version, used to sign (and revoke) each student's
-- personal "Open my ticket" email link. Runs in one transaction: if anything
-- fails, nothing is applied.
--
-- Safe to run before or after deploying the matching website version (the
-- site treats a missing column as version 1, so links keep working).
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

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

commit;

-- Verify: should return one row, ticket_link_version | integer.
select column_name, data_type from information_schema.columns
where table_schema = 'public' and table_name = 'profiles' and column_name = 'ticket_link_version';
