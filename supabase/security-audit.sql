-- Bousla Summit — read-only security audit.
-- Paste into Supabase Dashboard → SQL Editor and run. Changes nothing.
-- Every row in the result is a problem; an empty result means all checks pass.

with
tables as (
  select c.oid, c.relname, c.relkind, c.relrowsecurity
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
),
findings as (
  -- 1. Any public table without Row Level Security.
  select 'RLS disabled' as issue, relname as object
  from tables where relkind in ('r', 'p') and not relrowsecurity
  union all
  -- 2. Anonymous visitors may write to a table.
  select 'anon can write', relname from tables
  where has_table_privilege('anon', oid, 'INSERT,UPDATE,DELETE,TRUNCATE')
  union all
  -- 3. Anonymous visitors may read anything except published events, pickup points, workshop
  --    faculties and the price list (all RLS-filtered, public by design).
  select 'anon can read', relname from tables
  where relname not in ('events', 'transport_points', 'faculties', 'ticket_packages') and has_table_privilege('anon', oid, 'SELECT')
  union all
  -- 4. Signed-in users may insert/delete/truncate (only column UPDATE on profiles is intended).
  select 'authenticated can insert/delete', relname from tables
  where has_table_privilege('authenticated', oid, 'INSERT,DELETE,TRUNCATE')
  union all
  -- 5. Signed-in users can read the secret ticket columns.
  select 'authenticated can read ' || a.attname, 'tickets'
  from pg_attribute a
  where a.attrelid = 'public.tickets'::regclass and a.attnum > 0 and not a.attisdropped
    and a.attname in ('token_hash', 'token_ciphertext')
    and has_column_privilege('authenticated', 'public.tickets'::regclass, a.attname, 'SELECT')
  union all
  -- 6. Views that run with the owner's rights (bypass RLS).
  select 'view without security_invoker', relname from tables t
  where relkind = 'v'
    and not coalesce((select bool_or(o = 'security_invoker=true' or o = 'security_invoker=on')
                      from unnest((select reloptions from pg_class where oid = t.oid)) o), false)
  union all
  -- 7. Database functions callable by anon/authenticated (all should be service_role only).
  select 'function executable by client role', p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private')
    and (has_function_privilege('anon', p.oid, 'EXECUTE') or has_function_privilege('authenticated', p.oid, 'EXECUTE'))
  union all
  -- 8. SECURITY DEFINER functions without a pinned search_path.
  select 'security definer without search_path', p.oid::regprocedure::text
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'private') and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')
  union all
  -- 9. Who holds admin/staff (review this list; remove anyone who shouldn't be there).
  select 'role holder: ' || r.role, u.email
  from public.user_roles r join auth.users u on u.id = r.user_id
)
select * from findings order by issue, object;
