-- Bousla Summit — details from the 22 Dec 2026 portfolio
--
-- * Summit start moves from 2:00 PM to 12:00 PM (Africa/Cairo). Only a row
--   still on the old 2:00 PM start changes, so a time an admin has set since
--   is kept.
-- * Adds the Third Settlement meeting point to both days, between First and
--   Fifth. Skipped where it already exists. Safe to run more than once.

update public.events
   set starts_at = '2027-02-05 12:00:00+02'
 where slug = 'bousla-summit'
   and starts_at = '2027-02-05 14:00:00+02';

insert into public.transport_points (event_id, name_en, name_ar, sort_order, is_active)
select e.id, 'Third Settlement', 'التجمع الثالث', 15, true
from public.events e
where e.slug in ('bousla-summit', 'bousla-workshop')
  and not exists (
    select 1 from public.transport_points tp
    where tp.event_id = e.id
      and (tp.name_en ilike '%third settlement%' or tp.name_ar like '%التجمع الثالث%')
  );
