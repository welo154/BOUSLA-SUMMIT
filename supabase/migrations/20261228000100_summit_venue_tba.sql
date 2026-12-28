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
