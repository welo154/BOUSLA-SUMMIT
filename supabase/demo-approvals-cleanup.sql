-- Removes the 10 demo students (demo-approval-01@example.com … -10) with
-- their profiles and payments. Run in the Supabase SQL editor.
-- Afterwards delete the "demo" folder in Storage → payment-receipts
-- (Supabase doesn't let SQL delete stored files).
-- `npm run demo:remove` does both steps at once.

begin;

delete from public.email_outbox
 where user_id in (select id from auth.users where email ~ '^demo-approval-[0-9]{2}@example\.com$');

-- Profiles and orders are deleted with the account (on delete cascade).
delete from auth.users
 where email ~ '^demo-approval-[0-9]{2}@example\.com$';

commit;
