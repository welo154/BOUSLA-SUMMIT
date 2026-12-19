-- Email retries every 5 minutes (19 Dec 2026)
--
-- Vercel's free Hobby plan runs the email worker (/api/cron/email-outbox)
-- only once a day, so an email that failed (Resend quota, outage) could wait
-- a day for its retry and a backlog drained at 50 a day. This schedules the
-- same worker from Supabase itself, every 5 minutes, with pg_cron + pg_net.
--
-- Before running: replace the two placeholders below.
--   <YOUR_SITE_URL>     e.g. https://bousla-summit.com (no trailing slash)
--   <YOUR_CRON_SECRET>  the CRON_SECRET value set in Vercel
-- Safe to run again (it updates the secret and the job in place).
-- To stop it:  select cron.unschedule('bousla-email-outbox');

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_url    text := '<YOUR_SITE_URL>';
  v_secret text := '<YOUR_CRON_SECRET>';
  v_id     uuid;
begin
  if v_url like '<%' or v_secret like '<%' then
    raise exception 'Replace <YOUR_SITE_URL> and <YOUR_CRON_SECRET> before running this file';
  end if;

  select id into v_id from vault.secrets where name = 'bousla_site_url';
  if v_id is null then perform vault.create_secret(rtrim(v_url, '/'), 'bousla_site_url');
  else perform vault.update_secret(v_id, rtrim(v_url, '/')); end if;

  v_id := null;
  select id into v_id from vault.secrets where name = 'bousla_cron_secret';
  if v_id is null then perform vault.create_secret(v_secret, 'bousla_cron_secret');
  else perform vault.update_secret(v_id, v_secret); end if;
end;
$$;

-- Same name again replaces the job.
select cron.schedule(
  'bousla-email-outbox',
  '*/5 * * * *',
  $job$
  select net.http_get(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'bousla_site_url') || '/api/cron/email-outbox',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'bousla_cron_secret')
    ),
    timeout_milliseconds := 60000
  );
  $job$
);

-- Keep the run history small (pg_cron never cleans it up itself).
select cron.schedule(
  'bousla-cron-history-cleanup',
  '30 3 * * *',
  $job$ delete from cron.job_run_details where end_time < now() - interval '3 days' $job$
);

-- Check it ran (after 5 minutes):
--   select status_code, content, created from net._http_response order by created desc limit 5;
