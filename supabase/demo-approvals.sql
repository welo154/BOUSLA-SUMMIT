-- =============================================================================
-- Demo: 10 students with an InstaPay screenshot, waiting for approval
-- (Admin → Payments → Receipts to check). Run in the Supabase SQL editor.
--
-- STEP 1 (screenshots): Supabase → Storage → bucket "payment-receipts" →
--   create a folder named  demo  and upload the 10 files from
--   scripts/demo-receipts/ (demo-receipt-01.png … demo-receipt-10.png).
--   Without this the cards still appear, only the screenshot won't open.
-- STEP 2: run this file. Running it again changes nothing.
--
-- Emails are demo-approval-01@example.com … -10 (example.com never receives
-- mail). Each screenshot says "DEMO RECEIPT". Nour (50 of 100) and Laila
-- (100 of 150) are deliberately short, to try "send back".
-- The demo students get a payment only, no seat or ticket: the public
-- attendee counter, seats left and buses don't change.
-- Remove them with supabase/demo-approvals-cleanup.sql.
-- =============================================================================

begin;

create temporary table demo_people (
  n int, name text, pkg text, school text, grade text, gov text, note text
) on commit drop;

insert into demo_people values
  (1,  'Youssef Ahmed Hassan',   'summit',          'Cairo Language School',   'grade_11', 'cairo',      null),
  (2,  'Mariam Khaled Mostafa',  'summit_bus',      'Al Alsson School',        'grade_10', 'giza',       'Paid from my mother''s account'),
  (3,  'Omar Tarek Abdelrahman', 'both',            'Manarat Al Farouk',       'grade_12', 'cairo',      null),
  (4,  'Salma Hany Ibrahim',     'workshop',        'El Nasr Girls'' College', 'grade_11', 'alexandria', null),
  (5,  'Ahmed Mahmoud Fathy',    'both_buses',      'Modern Education School', 'grade_12', 'giza',       'Transfer from my father, Mahmoud Fathy'),
  (6,  'Nour Wael Saeed',        'summit',          'Futures Language School', 'grade_10', 'cairo',      'I''ll send the rest tomorrow'),
  (7,  'Hana Sherif Adel',       'both_summit_bus', 'Port Said School',        'grade_11', 'cairo',      null),
  (8,  'Karim Mohamed Ali',      'workshop_bus',    'Rowad Language School',   'grade_12', 'qalyubia',   null),
  (9,  'Laila Amr Gamal',        'summit_bus',      'Nefertari International', 'grade_9',  'giza',       null),
  (10, 'Ziad Hossam Nabil',      'both',            'Dar El Tarbiah',          'grade_10', 'cairo',      'Paid in two transfers, this is the full amount');

-- Fixed ids so the file can be run twice safely.
create or replace temporary view demo_rows as
select d.*,
       ('d3e00000-0000-4000-8000-' || lpad(d.n::text, 12, '0'))::uuid as user_id,
       ('d3e00000-0000-4000-9000-' || lpad(d.n::text, 12, '0'))::uuid as order_id,
       'demo-approval-' || lpad(d.n::text, 2, '0') || '@example.com'   as email,
       now() - make_interval(mins => 240 - d.n * 15)                    as booked_at
  from demo_people d;

-- Accounts (confirmed, no password: nobody can sign in as them).
insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select '00000000-0000-0000-0000-000000000000', user_id, 'authenticated', 'authenticated', email, '', now(),
       '{"provider":"email","providers":["email"]}'::jsonb, '{"registered_via":"demo","demo":true}'::jsonb,
       booked_at, booked_at, '', '', '', ''
  from demo_rows
on conflict (id) do nothing;

insert into public.profiles (
  id, email, full_name, school_name, school_year, governorate, phone,
  preferred_locale, certificate_type, privacy_ack_at
)
select user_id, email, name, school, grade, gov, '+20100000' || lpad(n::text, 4, '0'),
       case when n % 3 = 1 then 'ar' else 'en' end, 'thanaweya_amma', booked_at
  from demo_rows
on conflict (id) do nothing;

-- The order costs the package's current price; the screenshot is in storage/demo/.
insert into public.orders (
  id, user_id, includes_summit, summit_bus, includes_workshop, workshop_bus,
  amount_egp, status, hold_expires_at, receipt_path, receipt_uploaded_at, payer_note, created_at
)
select r.order_id, r.user_id, p.includes_summit, p.summit_bus, p.includes_workshop, p.workshop_bus,
       p.price_egp, 'in_review', null,
       'demo/demo-receipt-' || lpad(r.n::text, 2, '0') || '.png',
       r.booked_at + interval '6 minutes', r.note, r.booked_at
  from demo_rows r
  join public.ticket_packages p on p.code = r.pkg
on conflict (id) do nothing;

commit;

-- Check: should list 10 rows "in_review".
select full_name, email, amount_egp, status, receipt_path
  from public.admin_orders
 where email like 'demo-approval-%@example.com'
 order by email;
