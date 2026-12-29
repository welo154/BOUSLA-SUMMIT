# Bousla Summit — ticketing website

Free event registration and admission for **Bousla Summit**, a summit for high-school students in Egypt's New Administrative Capital to explore universities, majors and careers.

- Public bilingual website (English / Arabic, LTR / RTL)
- Email-verified student registration (magic link + one-time code, no passwords)
- Student dashboard with a personal QR ticket (PNG download, print, resend email)
- Admin dashboard: stats, searchable students, revoke/cancel/reactivate, CSV export, event settings, team permissions (scan tickets / approve payments / full admin), audit log
- Mobile staff scanner (`/staff/scan`) with **explicit "Approve entry"** — scanning never records attendance

Out of scope by design: payments/paid tiers, waitlist, points, referrals, AI/chat, assessments.

---

## Stack

| Concern | Choice |
| --- | --- |
| App | Next.js 16 App Router, React 19, TypeScript (strict) |
| UI | Tailwind CSS v4, shadcn/ui-style components (Radix) customised to the brand, lucide icons |
| Data/Auth | Supabase Postgres + Supabase Auth (cookie sessions via `@supabase/ssr`) |
| Forms | React Hook Form + Zod (same schemas on client and server) |
| QR | `qrcode` (server-side generation), `@zxing/browser` (camera decoding) |
| Email | Resend REST API, transactional outbox + cron worker |
| Tests | Vitest (unit + real-Postgres DB tests), Playwright (E2E) |
| Hosting | Vercel (cron in `vercel.json`) |

Business logic lives in `src/lib/services/*` (server-only) and in Postgres functions (`supabase/migrations`). React components only render and call server actions / route handlers.

```
src/
  app/               routes: (site) public, (app) auth/register/dashboard, admin/, staff/scan, api/
  components/        brand/ (logo, stickers), landing/, student/, staff/, admin/, ui/
  content/site.ts    editable highlights / optional speakers / fallback event
  lib/
    services/        auth, events, registration, tickets, checkin, admin, email/
    security/        ticket crypto, rate limiting, CSRF/origin, redirects
    i18n/            en.ts, ar.ts dictionaries
    validation.ts    Zod schemas
supabase/
  migrations/        schema, functions, RLS, seed event
  templates/         Supabase Auth email template
  bootstrap-admin.sql
tests/ unit/ db/ e2e/
```

---

## Brand

| Asset | Status |
| --- | --- |
| Fonts | **Official, supplied**: Oswald (variable) for Latin, KO Banzeen for Arabic display — self-hosted via `next/font/local` (`src/app/fonts.ts`). Long body copy uses the system sans stack for readability. |
| Colours | **Sampled from the supplied poster and speaker cards** (`docs/brand/`). Tokens in `src/app/globals.css` (`@theme`). |
| Logo | **Traced from the supplied poster** (no logo source file was provided). `src/components/brand/logo.tsx` is a faithful vector of the BOU/SLA + بوصلة wordmark that inherits `currentColor`; static copies in `public/brand/`. **Replace `LOGO_PATH` with the official vector when available.** |
| Stickers | Original SVG drawings in the poster's holographic-sticker style (`components/brand/stickers.tsx`). |
| Motion | CSS motion system in `globals.css` plus `components/motion/`: hero load choreography (headline line-rise, ticket drop, sticker pop + float), pointer tilt, scroll parallax and progress bar, scroll reveals (`data-reveal="up|pop|start|end|tilt|zoom"`, staggered with `--d`), stamp/wiggle/shine micro-interactions, smooth FAQ, animated scanner states. Fully disabled under `prefers-reduced-motion`; content is never hidden without JavaScript; nothing moves over the scanner's camera feed. |

The reference site (byf.obmeducation.com) could not be reached from the build environment, so the design follows the principles in the brief (oversized type, outlined cards, offset shadows, ticket perforations, sticker accents, dot texture) in Bousla's own palette. No BYF content, imagery or wording is used.

**Event content.** The date (Friday 5 Feb 2027) comes from the supplied poster. The summit venue is **to be announced**: while the venue name is empty in **/admin/settings**, the site, tickets and emails say so and show no map or directions. Saving a name, address and Google Maps link there brings them all back, with no code change. The seed migration stores the event with `time_confirmed = false` (the site shows only the date), **capacity 0** and **registration closed** until an admin configures the event. The "7 zones", speakers and instructors highlights come from the supplied artwork; edit them in `src/content/site.ts`. The speakers section is hidden until confirmed people are added.

---

## Local setup

Requirements: Node ≥ 20.9, a Supabase project (or the Supabase CLI locally), and optionally local PostgreSQL for DB tests.

```bash
npm ci
```

```bash
cp .env.example .env.local
```

Fill `.env.local` (see below), then:

```bash
npm run dev
```

Without Supabase variables the public site still renders. Registration and sign-in then say they are unavailable rather than faking success.

Write the ticket keys and cron secret into `.env.local`. Keys that are already valid are kept; placeholders, malformed values and duplicate lines are replaced. Use `npm run env:secrets` without `--write` to just print values.

```bash
npm run env:secrets -- --write
```

Check that your Supabase URL and keys are accepted by your project, and that `supabase/setup.sql` has been applied (key values are never printed):

```bash
npm run env:check
```

### Environment variables

See `.env.example`. Server-only values (`SUPABASE_SECRET_KEY`, `TICKET_ENCRYPTION_KEY`, `APP_HMAC_SECRET`, `RESEND_API_KEY`, `CRON_SECRET`) must **never** be prefixed with `NEXT_PUBLIC_`. Only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `NEXT_PUBLIC_SITE_URL` reach the browser.

---

## Supabase setup

1. **Create a project** and copy the URL, publishable key and secret (service_role) key into the env.
2. **Apply the schema**: paste `supabase/setup.sql` (all migrations combined, one transaction) into **SQL Editor → New query → Run**. Alternatively `supabase link` + `supabase db push` with `supabase/migrations/`.
   - **Already set up before transportation was added?** Run only `supabase/migrations/20261208000100_transport.sql` in the SQL Editor (it adds the pickup points table, the transport answer on registrations and the 8 pickup points).
   - **Already set up before the workshop day and paid tickets (12 Dec 2026)?** Run `supabase/upgrade-2026-12-12.sql` in the SQL Editor right before deploying that version. It adds the workshop day (30 Jan 2027), the 7 faculties, the price list, orders with 48-hour seat holds, the private `payment-receipts` storage bucket and one QR for both days.
   - **Already set up before the InstaPay link (13 Dec 2026)?** Run `supabase/upgrade-2026-12-13-instapay-link.sql`. It adds the "Pay with InstaPay" link and saves the organisers' InstaPay details. Safe before or after deploying.
   - **Already have live bus tracking but not the tracker app?** Run `supabase/upgrade-2026-12-13-tracker-app.sql` right before deploying that version.
   - **Email retries every 5 minutes (19 Dec 2026):** fill in the site URL and `CRON_SECRET` at the top of `supabase/upgrade-2026-12-19-email-retry-schedule.sql` and run it. Vercel Hobby only allows a daily cron, so this schedules the email worker from Supabase (pg_cron + pg_net) instead.
   - **Summit venue removed (28 Dec 2026):** run `supabase/upgrade-2026-12-28-summit-venue-tba.sql` to clear Seven Pillars from the event. Safe before or after deploying.
   - **Staff workshop tickets (29 Dec 2026):** run `supabase/upgrade-2026-12-29-staff-workshop-tickets.sql`.
   - **Staff promo codes (29 Dec 2026):** then run `supabase/upgrade-2026-12-29-staff-promo-codes.sql`. Safe before or after deploying; staff codes need it.
   - **Already set up before live bus tracking (13 Dec 2026)?** Run `supabase/upgrade-2026-12-13-bus-tracking.sql` in the SQL Editor right before deploying that version. It adds buses, their moderators and routes, the location trail and checkpoint map positions.
3. **Auth → Providers → Email**: enabled, "Confirm email" on. Disable password sign-ups if you only want links/codes.
4. **Auth → URL Configuration**: Site URL = `NEXT_PUBLIC_SITE_URL`. Add `https://<your-domain>/auth/callback` (and preview URLs) to Redirect URLs.
5. **Auth → Email Templates**: paste `supabase/templates/magic-link.html` into **Magic Link** and **Confirm signup**. It uses `token_hash` (works across devices) plus the `{{ .Token }}` one-time code (6–8 digits, per **Auth → Providers → Email → OTP length**; the site accepts either).
6. **Auth → SMTP**: Supabase's built-in mailer is heavily rate-limited. For a real event, set custom SMTP (for example Resend SMTP) so sign-in emails are delivered reliably.
7. **Auth → Rate limits / OTP expiry**: keep OTP expiry short (for example 10–60 min).
8. **Auth → Rate Limits → Token verifications**: raise from 30 to about 600 per 5 minutes before registration opens. Supabase counts this per IP address, and a school Wi-Fi or the venue network puts many students behind one address. (After registering, the site falls back to finishing the sign-in in the student's browser when the server is limited.)

### First admin (bootstrap)

There are no default credentials. After deploying:

1. The organiser signs in once at `/sign-in` (this creates their auth user).
2. Grant admin, either:
   - **SQL Editor:** edit and run `supabase/bootstrap-admin.sql`, or
   - **Script:** run the command below.

```bash
npm run admin:bootstrap -- organiser@example.com
```

3. Add the rest of the team from **/admin/staff** (audited): type their email and tick **Scan tickets**, **Approve payments**, **Full admin** and/or **Bus moderator** (then pick their bus for each day; it's the same assignment as in **/admin/buses**). A new email gets an account on the spot with a one-time starting password you send them yourself (Copy / WhatsApp), so no email is sent. They sign in at `/admin-login` and can change the password under **My account** (`/staff/account`). **New password** makes a fresh one if they forget it. Payment approvers only see **/admin/payments** (approve or send back; cancelling a booking stays with admins). Existing projects: run `supabase/upgrade-2026-12-20-staff-permissions.sql` first.

**Shortcut without email (local/operator use):**

```bash
npm run admin:login -- organiser@example.com
```

This uses the secret key in `.env.local`. It creates the account if needed, grants admin, and prints a one-time link that signs you straight into `/admin`. Don't share the link.

Roles are stored only in `public.user_roles` and are never derived from user metadata.

### Configure the event

There are two days, each its own event row: the **workshop day** (30 Jan 2027, University of Hertfordshire, one faculty per student) and the **summit** (5 Feb 2027). Use the day switcher at the top of the admin pages to pick which one you're editing.

Before opening bookings:
1. **/admin/payments**: fill in the InstaPay address and account name students pay to, check the seat-hold time (48 h) and the prices of each combination (both days, with or without buses).
2. **/admin/faculties**: check the faculties and their specialisations, and set a seat limit per faculty if you want one.
3. **/admin/transport**: check the meeting points for each day.

**Live bus tracking.** In **/admin/buses** (per day) add each bus, the email of its moderator (they must have signed in on the website once) and its checkpoints in pickup order, and paste each checkpoint's coordinates or map link (an empty one is filled in where the bus is when the moderator marks it reached). On the day the moderator opens **My bus** (`/staff/bus`, also in the installed app's menu), taps **Start sharing location**, keeps the page open (it keeps the screen awake; phones stop sending the location when the screen locks or another app is open), taps each checkpoint as the bus reaches it and **Arrived at the venue** at the end. The admin map (OpenStreetMap, no API key) refreshes every 10 seconds and flags buses whose signal is lost. **Reset trip** clears a rehearsal. For tracking that keeps going when the phone is locked, in another app or on a call, use **Tracker app** on a bus (or the card on My bus): it sets up the free Traccar Client app (Android/iPhone) with a one-tap link or QR code. The app sends to `/api/track` with the bus's secret token as its device identifier (only a hash is stored; making a new link cancels the old one). The moderator still taps checkpoints on My bus.

**Staff on the workshop day.** Staff register themselves with a **staff promo code**. In **/admin/promo-codes → New promo code → Staff** an admin sets the code, the **bus price** (50 EGP by default, 0 for free) and how many people can use it, then shares the code or **Copy staff link** (`/register?as=staff&promo=…`). Staff enter the code, their name, email and bus choice. The workshop is free: without the bus the QR ticket comes at once; with it they pay only that code's bus price by InstaPay. The code decides, so it works while public registration is closed: switch it off or give it an expiry to stop it. Each staff ticket uses one workshop seat. Staff codes don't work in the student form, nor school codes in the staff form. The scanner and lists show a **Staff** badge. This is only a ticket: scanning and admin access still come from **/admin/staff**.

**Payments.** A student books, sees the amount and the InstaPay details, pays, and uploads a screenshot. Their seat is held meanwhile. In **/admin/payments → Receipts to check**, open the receipt, check the amount and name, then **Approve** (the QR ticket is issued and emailed), **Ask for a new receipt** (with a note; the student gets a fresh hold), or **Cancel**. Unpaid holds expire and release their seats. A student with one day can add the other later and pays the difference; it goes on the same QR.

Then go to **/admin/settings** and, for each day, set the capacity, open registration, and optionally the time (check "Time of day is confirmed"), map link, contact details and check-in window. Times are entered in **Africa/Cairo** time. Capacity can't be lowered below seats already allocated.

---

## Email delivery

- Registration inserts the registration, ticket **and** an `email_outbox` row in one transaction. Email failure never rolls back a registration or hides the ticket.
- Right after registration or resend, the server tries delivery in the background (`after()`).
- `GET /api/cron/email-outbox` (Vercel Cron, `Authorization: Bearer $CRON_SECRET`) delivers anything pending:
  - rows are claimed with `FOR UPDATE SKIP LOCKED`, so concurrent workers never double-claim;
  - each send uses `Idempotency-Key: bousla-outbox-<id>` with Resend, so a retry after a crash does not send twice;
  - failures back off exponentially (1, 2, 4… min, capped at 60) and are marked `failed` after 6 attempts (visible in the admin overview and student detail).
- Emails contain the student name, ticket reference, event details and a **sign-in link**. They contain **no QR image or token**: the QR only appears after authenticated sign-in.
- If `RESEND_API_KEY` / `EMAIL_FROM` are unset, emails stay queued, the admin overview shows "Not configured", and the student UI says no email was sent. Nothing pretends to have been sent.
- `vercel.json` runs the worker **once a day** so it deploys on Vercel Hobby (which only allows daily crons). Emails are still sent immediately after each registration or resend; the cron only retries failures. On Vercel Pro, change the schedule to `*/5 * * * *` for faster retries, or call the endpoint from any external scheduler with the bearer secret.

---

## Deployment (Vercel)

1. Import the repo and set all env vars (Production + Preview). `NEXT_PUBLIC_SITE_URL` must match the deployed origin.
2. Deploy. `vercel.json` registers the outbox cron.
3. Add the production callback URL in Supabase (see above).
4. Bootstrap the first admin, configure the event, then open registration.

Security headers (CSP, HSTS, `Permissions-Policy: camera=(self)`, `X-Frame-Options: DENY`, `no-store` on private routes) are set in `next.config.ts`.

---

## Event-day operations

**Before the day**
- Add the door team in **/admin/staff** with **Scan tickets**; send each one their sign-in details and have them sign in once on the phone they'll use.
- Set the **check-in window** in /admin/settings (optional; empty means any time).
- Test `/staff/scan` on real devices: iOS Safari and Android Chrome need HTTPS and a camera-permission prompt.
- Check `Failed emails` on the admin overview; resend from the student detail page if needed.

**At the door**
1. Open **/staff/scan**, check **Scanning for** shows today's day (workshop or summit), then **Enable camera** (rear camera preferred; *Switch camera* if needed).
2. Scan → the screen shows the student's name, reference and status. **Nothing is recorded yet.**
3. **Check the name** against the student (a QR screenshot can be shared — see below).
4. Tap **Approve entry**. Only this records admission, with your staff ID and the server time.
5. **Scan next.**

| Screen | Meaning / action |
| --- | --- |
| Valid — awaiting approval | Confirm name, then approve |
| Entry approved | Admitted |
| Already checked in (with time) | Do **not** admit again; escalate if disputed |
| Cancelled / Revoked | Do not admit; send to the help desk |
| Not paid yet | Booking isn't paid: do not admit, send to the organisers' desk |
| Not valid today (with its days) | A real ticket for the other day only |
| Invalid / Different event | Not a Bousla ticket |
| Check-in not open | Outside the configured window |
| No network | **Nothing recorded**; reconnect and tap Approve again |
| Camera denied / unavailable | Use **Manual lookup** with the ticket reference |

**Manual lookup** accepts references like `BSL-7KQ4-M2XD`; typing errors like `O`/`0` are tolerated. It uses the same validation and approval rules.

**Concurrency.** Two devices approving the same ticket at once produce exactly one check-in. The second sees "Already checked in" with the original time.

---

## QR security design

- **Token.** On registration the server generates 32 random bytes (Node CSPRNG) as a base64url token. The QR encodes `BSL1:<token>` and **contains no personal data**. The `BSL1:` prefix lets the scanner reject unrelated QR codes, including the public "share registration" QR (which only links to `/register`).
- **Lookup without storing the secret.** The database stores `HMAC-SHA256(APP_HMAC_SECRET, token)` with a unique constraint. A database leak alone does not reveal valid QR contents.
- **Owner redisplay.** The token is also stored encrypted with AES-256-GCM (`TICKET_ENCRYPTION_KEY`), with the owner's user ID as associated data. Only the signed-in owner's request decrypts it, server-side, and the QR is rendered locally (no third-party QR services, no tokens in URLs). Download, print and resend reuse the same ticket; no duplicates are issued.
- **Not readable by clients.** Column-level grants hide `token_hash` / `token_ciphertext` from the `authenticated` role, even on the student's own row.
- **Human reference.** `BSL-XXXX-XXXX` is random Crockford base32 (not sequential), for staff lookup only.
- **Revocation** takes effect immediately: approval re-reads the ticket status inside the same locked transaction.
- **Logging.** Raw tokens are never logged; the logger redacts token-like strings, emails, JWTs and sensitive keys.
- **Known limitation.** A static QR can be screenshotted and shared. Staff should confirm the displayed name, and each ticket admits once. Rotating the QR is not implemented. Changing `APP_HMAC_SECRET` invalidates all QR codes.

## Authorization model

| Role | Can |
| --- | --- |
| Student (default) | Read own profile/registration/ticket (RLS); update allowed profile fields (column grants) |
| Staff | Look up tickets and approve admission (minimum data: name, reference, school year, status) |
| Admin | Everything staff can, plus event settings, ticket status, CSV export, roles, audit log |

- Every page, action and route handler re-checks the user and role server-side; the proxy only refreshes sessions.
- Privileged DB functions are `SECURITY DEFINER` with `search_path = ''`, executable **only by `service_role`**. They **re-verify the actor's role** in `user_roles` (defence in depth).
- Students can't assign roles, change ticket status, alter capacity or write check-ins (verified in `tests/db/rls.test.ts`).
- CSRF: Server Actions get Next.js origin checks; JSON route handlers require a same-origin `Origin`/`Sec-Fetch-Site` header and a JSON content type. Cookies are SameSite=Lax.
- Rate limits (Postgres-backed, shared across serverless instances; keys are HMAC-pseudonymised) cover sign-in by email and IP, code verification, registration, resend, profile updates, scan/approve/manual lookups, admin actions and export.
- CSV export escapes formula injection (`=`, `+`, `-`, `@`, tab, CR).

---

## Testing

GitHub runs all of these on every pull request (`.github/workflows/tests.yml`).

```bash
npm run lint
```

```bash
npm run typecheck
```

```bash
npm run test:unit
```

The DB tests need a local PostgreSQL. They create a throwaway `bousla_test` database, apply a small Supabase shim (`tests/db/supabase-shim.sql`) and all migrations:

```bash
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5432/bousla_test npm run test:db
```

E2E (starts `next dev` without Supabase; uses Chromium's fake camera with a generated QR video):

```bash
npm run test:e2e
```

```bash
npm run build
```

### Latest results (this repository state)

| Check | Result |
| --- | --- |
| ESLint | pass |
| TypeScript (strict) | pass |
| Unit tests (Vitest) | 30 passed |
| DB tests (Vitest + PostgreSQL 16) | 44 passed |
| E2E (Playwright, Chromium) | 46 passed |
| Production build | pass; `/dev/*` harness routes return 404 in production; no server secrets in client bundles |

What these cover:
- **Registration:** success, duplicates, a 12-way race for the last seat (exactly one wins), same-student double submit, closed/sold-out states, reference collisions.
- **Check-in:** scanning doesn't check in; explicit approval records one admission; 8 concurrent approvals produce one check-in; revocation between scan and approval; role re-checked at approval; check-in window; manual lookup.
- **Isolation:** RLS isolation and forbidden writes/functions for students and anon users.
- **Admin:** capacity guard, reactivation respecting capacity, roles and self-demotion guard, audit immutability.
- **Email outbox:** cooldowns, SKIP LOCKED claiming, retries with backoff, failure without touching tickets, idempotency key.
- **Scanner UI:** real QR decoding from a camera stream; approved, already-checked-in, cancelled, revoked, invalid, wrong-event, offline and server-error states; camera denied/unavailable; tracks stopped.
- **Site:** Arabic RTL, no overflow at 360/390/768/1024/1440px, mobile menu by keyboard, ticket PNG export (1080×1620) and print/PDF layout.

---

## Not yet verified / required before launch

- **Live Supabase round-trip.** The build environment had no network access to Supabase (and no Docker for the Supabase CLI). The schema, RLS and functions are tested on real PostgreSQL with an auth shim. The supabase-js → PostgREST/Auth calls (magic link, code verification, RPCs, admin pages against real data) have **not** run against a live project. Run a full manual pass on a staging project: register → email → dashboard → scan → approve → admin.
- **Resend delivery.** Not exercised with a real API key. Unit tests mock the HTTP call.
- **Physical devices.** The scanner was verified only in headless Chromium with a fake camera. Test on real **iOS Safari** and **Android Chrome** (permissions, rear camera, switching, lighting, screen glare on QR screenshots), and print a ticket on a real printer.
- **Brand assets.** An official logo vector should replace the traced version. Confirm the brand colours, the event time, the map URL and contact details.
- **Reference website.** byf.obmeducation.com was unreachable from the build environment, so it was not inspected directly.
