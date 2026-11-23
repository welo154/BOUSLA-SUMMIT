-- Bootstrap the FIRST admin (run once in Supabase Dashboard → SQL Editor).
--
-- 1. The person signs in once at https://<your-site>/sign-in so their auth user exists.
-- 2. Replace the email below and run this script.
-- 3. They can then grant further staff/admin roles from /admin/staff (audited).
--
-- Roles live only in public.user_roles; they are never read from user metadata.

insert into public.user_roles (user_id, role)
select u.id, 'admin'
from auth.users u
where lower(u.email) = lower('REPLACE_WITH_ADMIN_EMAIL@example.com')
on conflict do nothing;

insert into public.audit_logs (actor_id, action, target_type, target_id, details)
select null, 'role.bootstrap_admin', 'user', u.id::text, jsonb_build_object('role', 'admin', 'via', 'sql_editor')
from auth.users u
where lower(u.email) = lower('REPLACE_WITH_ADMIN_EMAIL@example.com');

-- Verify:
select r.role, u.email from public.user_roles r join auth.users u on u.id = r.user_id;
