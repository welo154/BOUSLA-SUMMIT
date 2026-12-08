-- Bousla Summit — confirmed summit time (portfolio, Dec 2026)
--
-- Friday 5 February 2027, 2:00 PM – 10:00 PM (Africa/Cairo) at Seven Pillars
-- International School. Only updates the seeded row while its time is still
-- unconfirmed, so a time an admin already set in /admin/settings is kept.

update public.events
   set starts_at      = '2027-02-05 14:00:00+02',
       ends_at        = '2027-02-05 22:00:00+02',
       time_confirmed = true
 where slug = 'bousla-summit'
   and time_confirmed = false;
