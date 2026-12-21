-- Removes the demo students added by `npm run demo:add` (emails like
-- demo-approval-01@example.com), with their profiles and orders.
-- Prefer `npm run demo:remove`: it also deletes their screenshots from
-- storage. This SQL is the fallback for the Supabase SQL editor; any
-- screenshots it leaves behind are private and unused.

begin;

delete from public.email_outbox
 where user_id in (select id from auth.users where email ~ '^demo-approval-[0-9]{2}@example\.com$');

-- Profiles and orders are deleted with the account (on delete cascade).
delete from auth.users
 where email ~ '^demo-approval-[0-9]{2}@example\.com$';

commit;
