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
