-- =============================================================================
-- Bousla Summit — one-time upgrade: summit venue to be announced (28 Dec 2026).
--
-- Supabase Dashboard → SQL Editor → New query → paste this whole file → Run.
-- Works with the current and the new website version, in either order.
-- The website shows the change within about a minute.
-- (Fresh projects: use supabase/setup.sql instead, which already includes it.)
-- =============================================================================

begin;

-- Bousla Summit — summit venue to be announced
--
-- The summit is no longer at Seven Pillars. Clears its name, address and map
-- link, so the website, tickets and emails say "To be announced" until an
-- admin saves the new venue in /admin/settings. Only a row still naming Seven
-- Pillars changes, so running it again never clears a new venue.

update public.events
   set venue_name_en    = null,
       venue_name_ar    = null,
       venue_address_en = null,
       venue_address_ar = null,
       map_url          = null
 where slug = 'bousla-summit'
   and (venue_name_en ~* 'pillars' or venue_name_ar like '%بيلارز%');

commit;

-- Verify: the summit's venue columns should be empty; the workshop stays at UH.
select slug, venue_name_en, venue_name_ar, venue_address_en, map_url
from public.events order by starts_at;
