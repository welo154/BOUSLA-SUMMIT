-- Bousla Summit — initial event row
--
-- Date and venue come from the supplied Bousla poster
-- ("Friday FEB. 5th 2027 AT SevenPillars International School").
-- The time of day is NOT confirmed (time_confirmed = false), so the site only
-- shows the date. Capacity is 0 and registration is closed until an admin
-- configures the event in /admin/settings — nothing here is invented.

insert into public.events (
  slug, title_en, title_ar, description_en, description_ar,
  starts_at, time_confirmed,
  venue_name_en, venue_name_ar, venue_address_en, venue_address_ar,
  capacity, registration_open
) values (
  'bousla-summit',
  'Bousla Summit',
  'قمة بوصلة',
  'A free summit for high-school students to explore universities, majors and careers — find your path, shape your future.',
  'قمة مجانية لطلاب المرحلة الثانوية لاستكشاف الجامعات والتخصصات والمسارات المهنية — اكتشف طريقك واصنع مستقبلك.',
  '2027-02-05 00:00:00+02', false,
  'Seven Pillars International School', 'مدرسة سفن بيلارز الدولية',
  'New Administrative Capital, Egypt', 'العاصمة الإدارية الجديدة، مصر',
  0, false
)
on conflict (slug) do nothing;
