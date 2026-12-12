# Security checklist

What the code already enforces, and the settings that live in the Supabase,
Vercel and Resend dashboards (code can't change those). Work through the
dashboard steps once before registration opens, and again after any new
admin or key change.

## Enforced in code

| Area | How |
| --- | --- |
| Database access | RLS on every table; anon/authenticated revoked and granted back per column; every database function is `service_role` only, `SECURITY DEFINER` with `search_path = ''` |
| Roles | Read only from `public.user_roles` on the server, re-checked inside each admin/staff database function |
| Tickets | 256-bit random QR token; database stores only an HMAC of it plus an AES-256-GCM copy bound to the owner; check-in is one atomic update, so a QR works once (replay shows "already checked in") |
| CSRF | Server actions: Next.js origin check. Staff JSON APIs: same-origin + JSON content type |
| Rate limits | Postgres-backed, per email, per IP, per user, plus a site-wide cap on sign-in emails (`src/lib/security/rate-limit.ts`) |
| Bots | Vercel BotID on sign-in, code entry, staff password sign-in and registration (`src/lib/security/bot.ts`). Set `BOTID_DISABLED=1` in Vercel to switch it off instantly if it ever blocks real students |
| Headers | CSP, HSTS (preload), `X-Frame-Options: DENY`, COOP, `nosniff`, strict referrer, camera only for our origin, `no-store` on private pages |
| Secrets | Server keys only in `src/lib/env.ts` (`server-only`); client bundles get only `NEXT_PUBLIC_*` (URL, publishable key, site URL) |
| PII | No raw IPs or emails in rate-limit storage (HMAC); logs carry codes, not addresses; CSV export is admin-only, rate limited, audited and formula-escaped |

## Supabase dashboard

1. **SQL Editor** → paste `supabase/security-audit.sql` → Run. The only rows
   should be `role holder: …`. Check that list and remove anyone who shouldn't
   be staff or admin (Admin → Staff). Any other row is a real problem.
2. **Advisors → Security Advisor**: fix every error and warning it lists.
3. **Authentication → Rate Limits**: emails sent ≤ 30/hour, token verifications
   ≤ 30 per 5 min per IP, sign-ups/sign-ins ≤ 30 per 5 min per IP. The public
   publishable key lets anyone call Supabase Auth directly, so these are the
   limits that apply when someone skips our site.
4. **Authentication → Sign In / Providers**: turn off every provider you don't
   use (Phone, all OAuth, **Anonymous sign-ins**). Email OTP expiry: 600
   seconds. Minimum password length 10 with letters and digits. Turn on
   leaked-password protection if your plan has it.
5. **Authentication → URL Configuration**: Site URL `https://bousla-summit.com`.
   Redirect URLs: only `https://bousla-summit.com/**`. Remove `localhost` and
   any `*.vercel.app` wildcard from production.
6. **Project Settings → API Keys**: the app uses the new `sb_publishable_` /
   `sb_secret_` keys. Disable the legacy `anon` / `service_role` JWT keys. If
   the secret key was ever pasted into chat, email or a screenshot, roll it and
   update Vercel.
7. **Database → Settings**: enforce SSL connections. **Database → Backups**:
   confirm daily backups (point-in-time recovery if on Pro) before event day.

## Vercel dashboard

1. **Settings → Environment Variables**: mark `SUPABASE_SECRET_KEY`,
   `TICKET_ENCRYPTION_KEY`, `APP_HMAC_SECRET`, `RESEND_API_KEY` and
   `CRON_SECRET` as **Sensitive**. Scope them to Production only; give Preview
   its own Supabase project/keys or none.
2. **Settings → Deployment Protection**: Vercel Authentication on for Preview
   deployments (previews must not be public copies of the live site).
3. **Firewall → Rules**: enable the **Bot Protection** managed ruleset
   (Challenge) and add a rate-limit rule: `POST` to `/sign-in`, `/register`,
   `/admin-login` → 20 requests / 60 s per IP → Deny. Keep **Attack Challenge
   Mode** in mind if registration is ever flooded.
4. **Firewall → Traffic**: after deploying, filter to BotID to confirm it is
   seeing traffic and not blocking normal sign-ins.

## Resend and DNS

1. Use an API key with **Sending access** for the `bousla-summit.com` domain
   only (not Full access).
2. DNS for `bousla-summit.com`: SPF and DKIM verified in Resend, plus a DMARC
   record (`v=DMARC1; p=quarantine; rua=mailto:<your inbox>`) so nobody can send
   fake "ticket" emails from our domain.

## GitHub

Enable Dependabot alerts and secret scanning (Settings → Code security), and
protect `main` so changes go through a pull request.

## Not done yet (deliberate)

- **Nonce-based CSP** instead of `'unsafe-inline'` scripts: it forces every
  page to render per request (slower home page). React escapes all output and
  the only raw HTML is the server-generated QR SVG, so the gain is small today.
- **Two-factor sign-in for admins** (Supabase TOTP MFA): recommended next step
  for organiser accounts.
