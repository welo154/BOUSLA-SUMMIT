import { Bus, CalendarDays, Clock, ExternalLink, GraduationCap, Mail, MapPin, Navigation, Phone, Plus } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { BouslaLogo } from "@/components/brand/logo";
import { Sticker } from "@/components/brand/stickers";
import { LiveAttendees } from "@/components/landing/live-attendees";
import { RegisterCta } from "@/components/landing/register-cta";
import { TicketArt } from "@/components/landing/ticket-art";
import { WorkshopSeatCounter } from "@/components/landing/workshop-seat-counter";
import { Tilt } from "@/components/motion/tilt";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { community, partners, programmeDays, programmeStats, speakers, workshopFacultiesFallback, zones } from "@/content/site";
import { BOOK_SUMMIT_HREF } from "@/lib/constants";
import { daysUntil, formatEventDate, formatEventTimeRange, formatLongDate } from "@/lib/format";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { formatEgp } from "@/lib/pricing";
import { getPublicPrices, listFaculties } from "@/lib/services/booking";
import { getPublicAttendeeCount, getPublicEvent, getPublicWorkshopSeats, workshopLeads } from "@/lib/services/events";
import { cn } from "@/lib/utils";
import { eventVenue } from "@/lib/venue";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

export default async function HomePage(props: PageProps<"/">) {
  const { locale, t } = await getI18n();
  const [{ display, registration, workshop }, prices, attendees, seats] = await Promise.all([
    getPublicEvent(),
    getPublicPrices(),
    getPublicAttendeeCount(),
    getPublicWorkshopSeats(),
  ]);
  // Workshop tickets are the priority: the page leads with them while they can be booked.
  const lead = workshopLeads(workshop.registration);
  const priceRows = ["workshop", "workshop_bus", "both", "both_buses", "summit", "summit_bus"].flatMap((code) =>
    prices.filter((p) => p.code === code),
  );
  const workshopPrice = prices.find((p) => p.code === "workshop")?.price_egp;
  const fromPrice =
    lead && workshopPrice !== undefined
      ? workshopPrice
      : prices.length > 0
        ? Math.min(...prices.map((p) => p.price_egp))
        : null;
  const search = await props.searchParams;
  const ar = locale === "ar";

  // Workshop day: live faculties and prices when the backend is set up, else the seeded defaults.
  const liveFaculties = workshop.event ? await listFaculties(workshop.event.id).catch(() => []) : [];
  const workshopFaculties =
    liveFaculties.length > 0
      ? liveFaculties.map((f) => ({
          name: ar ? f.name_ar : f.name_en,
          specialisations: ((ar ? f.specialisations_ar : f.specialisations_en) ?? "").split("\n").filter((x) => x.trim()).length,
        }))
      : workshopFacultiesFallback.map((f) => ({ name: f.name[locale], specialisations: f.specialisations }));
  const priceOf = (code: string, fallback: number) => prices.find((p) => p.code === code)?.price_egp ?? fallback;
  const workshopPrices = [
    { code: "workshop", label: t.workshopDay.priceWorkshop, price: priceOf("workshop", 250) },
    { code: "workshop_bus", label: t.workshopDay.priceWorkshopBus, price: priceOf("workshop_bus", 300) },
    { code: "both", label: t.workshopDay.priceBoth, price: priceOf("both", 300) },
  ];
  const workshopDay = programmeDays[0];
  const workshopDate = workshop.event
    ? (formatEventDate(workshop.event.starts_at, locale, false) ?? t.common.tba)
    : formatLongDate(workshopDay.date, locale);
  const workshopTime =
    workshop.event?.time_confirmed
      ? formatEventTimeRange(workshop.event.starts_at, workshop.event.ends_at, locale)
      : (workshopDay.time?.[locale] ?? null);

  const dateText = formatEventDate(display.starts_at, locale, false) ?? t.common.tba;
  const timeText = display.time_confirmed ? formatEventTimeRange(display.starts_at, display.ends_at, locale) : null;
  // The day cards follow the times saved in /admin/settings, like the rest of the page.
  const dayTimes = [workshopTime, timeText];
  // Null until the organisers announce it: every venue line below then reads "To be announced".
  const venue = eventVenue(display, locale);
  // The hero sells the workshop day while it can be booked, else the summit.
  const hero = lead
    ? { date: workshopDate, time: workshopTime, venue: workshopDay.venue?.[locale] ?? null }
    : { date: dateText, time: timeText, venue: venue?.name ?? null };
  const bookLabel = lead ? t.hero.workshopCta : undefined;
  const days = daysUntil(lead ? (workshop.event?.starts_at ?? workshopDay.date) : display.starts_at);
  const countdown =
    days === null ? null : days === 0 ? t.hero.today : days === 1 ? t.hero.dayToGo : fmt(t.hero.daysToGo, { days });

  return (
    <>
      {search.signed_out ? (
        <div className="mx-auto max-w-7xl px-4 pt-4 sm:px-6">
          <Alert tone="success" live>
            {t.auth.signedOut}
          </Alert>
        </div>
      ) : null}

      {/* HERO */}
      <section
        aria-labelledby="hero-title"
        className="relative overflow-hidden border-b-[3px] border-ink bg-[linear-gradient(180deg,#7b1fb0_0%,#5b069f_45%,#39009b_78%,#270099_100%)] text-blush-50"
      >
        <div className="pointer-events-none absolute inset-x-0 -top-72 bottom-0 bg-dots-light parallax" style={{ "--px": 0.25 } as React.CSSProperties} />
        <Sticker icon="compass" className="pointer-events-none absolute -end-14 -top-10 hidden w-44 opacity-30 xl:block" rotate={-10} parallax={0.2} />
        <Sticker icon="arrow" className="pointer-events-none absolute bottom-6 start-[38%] hidden w-28 opacity-30 lg:block" rotate={-20} parallax={-0.18} />
        <div className={cn("relative mx-auto grid max-w-7xl items-center gap-14 px-4 pb-24 pt-12 sm:px-6 lg:grid-cols-[1.08fr_0.92fr] lg:pb-28 lg:pt-20", lead && "max-sm:pt-5")}>
          <div>
            <p className={cn("anim-fade-up inline-flex items-center gap-2 rounded-full border-2 border-blush bg-white/10 px-4 py-1.5 font-display text-sm uppercase tracking-widest text-blush", lead && "max-sm:text-xs max-sm:tracking-wide")}>
              <span className="pulse-ring size-2 rounded-full bg-amber" aria-hidden />
              {lead ? t.hero.workshopEyebrow : t.hero.eyebrow}
            </p>
            {/* When selling the workshop, the title is one line per phrase and the phone spacing is tight, so the
                button and the seat counter's numbers fit the first screen. */}
            <h1 id="hero-title" className={cn("mt-6 font-display text-mega font-bold uppercase text-blush", lead && "max-sm:mt-4 max-sm:text-[11.3vw] max-sm:leading-[0.95] max-sm:rtl:text-[11vw] max-sm:rtl:leading-[1.1] lg:text-[3.4rem] lg:leading-[1.08] xl:text-[5rem]")}>
              <span className="anim-line">
                <span className="block" style={d(120)}>
                  {t.hero.titleA}
                </span>
              </span>
              <span className="anim-line">
                <span
                  className="block text-transparent [-webkit-text-stroke:2px_var(--color-blush)] sm:[-webkit-text-stroke:3px_var(--color-blush)]"
                  style={d(280)}
                >
                  {t.hero.titleB}
                </span>
              </span>
            </h1>
            <p className={cn("anim-fade-up mt-6 max-w-xl text-lg leading-relaxed text-blush-50/95 sm:text-xl", lead && "max-sm:mt-3 max-sm:text-base max-sm:leading-normal")} style={d(480)}>
              {lead ? fmt(t.hero.workshopDescription, { count: workshopFaculties.length }) : t.hero.description}
            </p>

            <div className={cn("anim-fade-up mt-8 grid gap-3 sm:flex sm:flex-wrap sm:items-center sm:gap-4 [&>a]:w-full sm:[&>a]:w-auto", lead && "max-sm:mt-4")} style={d(620)}>
              <RegisterCta state={registration} t={t} locale={locale} label={bookLabel} />
              {lead ? (
                <Button asChild size="lg" variant="outline">
                  <Link href={BOOK_SUMMIT_HREF}>{t.hero.summitCta}</Link>
                </Button>
              ) : venue ? (
                <Button asChild size="lg" variant="outline">
                  <Link href="#venue">
                    <MapPin aria-hidden />
                    {t.hero.ctaSecondary}
                  </Link>
                </Button>
              ) : null}
            </div>

            {lead && seats ? (
              <div className="anim-fade-up mt-4 sm:mt-6" style={d(700)}>
                <WorkshopSeatCounter initial={seats} t={t} locale={locale} />
              </div>
            ) : attendees !== null ? (
              <div className="anim-fade-up mt-6" style={d(700)}>
                <LiveAttendees initial={attendees} t={t} locale={locale} />
              </div>
            ) : null}

            <ul className="mt-8 flex flex-wrap gap-3 text-sm">
              <li style={d(760)} className="anim-fade-up inline-flex items-center gap-2 rounded-full border-2 border-ink bg-blush px-4 py-2 font-display font-semibold uppercase tracking-wide text-ink">
                <CalendarDays aria-hidden className="size-4" />
                {hero.date}
              </li>
              {hero.time ? (
                <li style={d(800)} className="anim-fade-up inline-flex items-center gap-2 rounded-full border-2 border-ink bg-white px-4 py-2 font-display font-semibold uppercase tracking-wide text-ink">
                  <Clock aria-hidden className="size-4" />
                  <span dir="auto">{hero.time}</span>
                </li>
              ) : null}
              {hero.venue ? (
                <li style={d(840)} className="anim-fade-up inline-flex items-center gap-2 rounded-full border-2 border-ink bg-white px-4 py-2 font-display font-semibold uppercase tracking-wide text-ink">
                  <MapPin aria-hidden className="size-4" />
                  {hero.venue}
                </li>
              ) : null}
              {countdown ? (
                <li style={d(920)} className="anim-fade-up inline-flex items-center gap-2 rounded-full border-2 border-ink bg-amber px-4 py-2 font-display font-semibold uppercase tracking-wide text-maroon">
                  <Clock aria-hidden className="size-4" />
                  {countdown}
                </li>
              ) : null}
            </ul>
          </div>

          <div className="anim-ticket-drop parallax w-full max-w-[600px] justify-self-center lg:justify-self-end" style={{ "--px": -0.06 } as React.CSSProperties}>
            <Tilt>
              <TicketArt t={t} locale={locale} dateText={hero.date} venueText={hero.venue ?? t.common.tba} workshop={lead} />
            </Tilt>
          </div>
        </div>
      </section>

      {/* MARQUEE */}
      <div className="marquee overflow-hidden border-b-[3px] border-ink bg-amber py-3 text-maroon" aria-hidden>
        <div className="flex w-max motion-desk:animate-marquee">
          {[0, 1].map((k) => (
            <div key={k} className="flex shrink-0 items-center gap-8 pe-8 font-display text-2xl font-bold uppercase tracking-wide sm:text-3xl">
              {Array.from({ length: 4 }, (_, i) => (
                <span key={i} className="flex items-center gap-8">
                  <span>Find ur path</span>
                  <span className="font-arabic">بوصلة</span>
                  <span>Shape ur future</span>
                  <Sticker icon="compass" className="size-9 motion-desk:animate-[spin_8s_linear_infinite]" />
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* WORKSHOP DAY */}
      <section id="workshop" aria-labelledby="workshop-title" className="scroll-mt-24 border-b-[3px] border-ink bg-lavender" data-testid="workshop-section">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <div className="grid gap-10 lg:grid-cols-[1.15fr_0.85fr]">
            <div>
              <p data-reveal="start" className="inline-flex items-center gap-2 rounded-full border-2 border-ink bg-white px-4 py-1.5 font-display text-sm font-bold uppercase tracking-widest text-violet">
                <GraduationCap aria-hidden className="size-4" />
                {t.workshopDay.eyebrow}
              </p>
              <h2 id="workshop-title" data-reveal="start" style={d(80)} className="mt-5 font-display text-giant font-bold uppercase">
                {t.workshopDay.heading}
              </h2>
              <div data-reveal="up" style={d(120)} className="mt-6 max-w-2xl rounded-[var(--radius-card)] border-brand bg-white p-5 rtl:mt-9 shadow-brutal sm:p-6" data-testid="workshop-hosts">
                <div className="flex items-center gap-3 sm:gap-7">
                  <Image src="/partners/uh.png" alt="University of Hertfordshire" width={480} height={92} sizes="320px" className="h-auto w-40 min-w-0 shrink sm:w-72" />
                  <span aria-hidden className="font-display text-3xl font-bold text-violet sm:text-4xl">
                    ×
                  </span>
                  <BouslaLogo className="h-12 w-auto shrink-0 text-ink sm:h-16" />
                </div>
                <p className="mt-4 text-lg font-bold leading-snug sm:text-xl">{t.workshopDay.hosts}</p>
              </div>
              <p data-reveal="start" style={d(160)} className="mt-6 max-w-2xl text-lg leading-relaxed text-ink/85">
                {t.workshopDay.lead}
              </p>

              <dl data-reveal="up" style={d(220)} className="mt-8 grid gap-3 sm:grid-cols-2" data-testid="workshop-facts">
                {[
                  { icon: CalendarDays, term: t.workshopDay.date, value: workshopDate },
                  { icon: Clock, term: t.workshopDay.time, value: workshopTime ?? t.programme.timeTba },
                  { icon: MapPin, term: t.workshopDay.where, value: t.workshopDay.whereValue },
                  { icon: GraduationCap, term: t.workshopDay.who, value: t.workshopDay.whoValue },
                ].map(({ icon: Icon, term, value }) => (
                  <div key={term} className="flex gap-3 rounded-2xl border-brand bg-white p-4 shadow-brutal-sm">
                    <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-violet" />
                    <div>
                      <dt className="font-display text-xs uppercase tracking-widest text-plum">{term}</dt>
                      <dd className="font-semibold" dir="auto">
                        {value}
                      </dd>
                    </div>
                  </div>
                ))}
              </dl>

              <h3 data-reveal="start" className="mt-10 font-display text-2xl font-bold uppercase">
                {fmt(t.workshopDay.facultiesHeading, { count: workshopFaculties.length })}
              </h3>
              <ul className="mt-4 flex flex-wrap gap-2.5" data-testid="workshop-faculties">
                {workshopFaculties.map((f, i) => (
                  <li
                    key={f.name}
                    data-reveal="pop"
                    style={d(i * 60)}
                    className="inline-flex items-baseline gap-2 rounded-full border-2 border-ink bg-white px-4 py-2 shadow-brutal-sm"
                  >
                    <span className="font-display text-base font-semibold uppercase leading-tight">{f.name}</span>
                    {f.specialisations > 0 ? (
                      <span className="text-xs font-semibold text-plum">
                        {f.specialisations === 1
                          ? t.workshopDay.specialisationOne
                          : fmt(t.workshopDay.specialisations, { count: f.specialisations })}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>

              <ol className="mt-8 space-y-3">
                {t.workshopDay.steps.map((step, i) => (
                  <li key={step} data-reveal="start" style={d(i * 120)} className="flex items-start gap-3">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-magenta font-display text-lg font-bold">
                      {i + 1}
                    </span>
                    <span className="pt-1">{step}</span>
                  </li>
                ))}
              </ol>
            </div>

            <div data-reveal="tilt" style={d(200)} className="relative self-start lg:sticky lg:top-28">
              <Sticker icon="pencil" className="absolute -end-4 -top-10 z-10 w-24" rotate={12} float wiggle />
              <div className="rounded-[var(--radius-card)] border-brand bg-white p-7 shadow-brutal">
                <h3 className="font-display text-lg uppercase tracking-[0.2em] text-plum">{t.workshopDay.pricesHeading}</h3>
                <dl className="mt-4 grid gap-2" data-testid="workshop-prices">
                  {workshopPrices.map((p) => (
                    <div key={p.code} className="flex items-baseline justify-between gap-3 border-b border-dashed border-ink/30 pb-2">
                      <dt className="font-semibold">{p.label}</dt>
                      <dd className="ltr-iso font-display text-2xl font-bold tabular-nums">{formatEgp(p.price, locale)}</dd>
                    </div>
                  ))}
                </dl>
                {seats && lead ? <WorkshopSeatCounter initial={seats} t={t} locale={locale} className="mt-6 shadow-none" /> : null}
                <div className="mt-6">
                  <RegisterCta
                    state={workshop.event ? workshop.registration : registration}
                    t={t}
                    locale={locale}
                    label={t.workshopDay.cta}
                    variant="dark"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ABOUT */}
      <section id="about" aria-labelledby="about-title" className="relative bg-paper bg-dots">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-28">
          <div className="grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:items-end">
            <h2 id="about-title" data-reveal="start" className="font-display text-giant font-bold uppercase">
              {t.about.heading}
            </h2>
            <div data-reveal="up" style={d(150)} className="space-y-4 text-lg leading-relaxed">
              <p className="font-semibold">{t.about.lead}</p>
              <p className="text-ink/85">{t.about.body}</p>
              <p className="flex items-start gap-2 rounded-xl border-2 border-dashed border-ink bg-white/70 p-3 text-base">
                <GraduationCap aria-hidden className="mt-0.5 size-5 shrink-0 text-violet" />
                {t.about.audience}
              </p>
            </div>
          </div>
          <ol className="mt-14 grid gap-6 md:grid-cols-3">
            {t.about.pillars.map((p, i) => (
              <li
                key={p.title}
                data-reveal="pop"
                style={d(i * 140)}
                className="card-hover rounded-[var(--radius-card)] border-brand bg-white p-6 shadow-brutal"
              >
                <span className="stamp inline-block font-display text-5xl font-bold text-magenta [-webkit-text-stroke:2px_var(--color-ink)]" style={{ "--sd": `${300 + i * 140}ms` } as React.CSSProperties}>
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="mt-3 font-display text-3xl font-bold uppercase">{p.title}</h3>
                <p className="mt-2 text-ink/80">{p.body}</p>
              </li>
            ))}
          </ol>
          <dl className="mt-12 grid grid-cols-2 gap-4 sm:grid-cols-4" data-testid="programme-stats">
            {programmeStats.map((st, i) => (
              <div key={st.label.en} data-reveal="up" style={d(i * 100)} className="flex flex-col rounded-2xl border-brand bg-ink p-4 text-center text-blush shadow-brutal-sm">
                <dt className="order-2 font-display text-sm uppercase tracking-widest text-blush/80">{st.label[locale]}</dt>
                <dd className="ltr-iso font-display text-5xl font-bold">{st.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* COMMUNITY */}
      <section aria-labelledby="community-title" className="border-t-[3px] border-ink bg-lavender">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <h2 id="community-title" data-reveal="start" className="font-display text-giant font-bold uppercase">
            {t.community.heading}
          </h2>
          <p data-reveal="start" style={d(120)} className="mt-3 rtl:mt-6 max-w-2xl text-lg text-ink/80">
            {t.community.intro}
          </p>
          <ul className="mt-10 grid gap-6 md:grid-cols-3" data-testid="community">
            {community.map((c, i) => (
              <li key={c.title.en} data-reveal="up" style={d(i * 120)} className="card-hover rounded-[var(--radius-card)] border-brand bg-white p-6 shadow-brutal">
                <p className="font-display text-6xl font-bold text-violet">
                  <span className="ltr-iso">{c.value}</span>
                </p>
                <p className="mt-1 font-display text-sm font-bold uppercase tracking-widest text-plum">{c.label[locale]}</p>
                <h3 className="mt-4 font-display text-2xl font-bold uppercase leading-tight">{c.title[locale]}</h3>
                <p className="mt-2 text-ink/80">{c.body[locale]}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* SEVEN ZONES */}
      <section aria-labelledby="expect-title" className="border-y-[3px] border-ink bg-blush">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <h2 id="expect-title" data-reveal="start" className="font-display text-giant font-bold uppercase">
              {t.expect.heading}
            </h2>
            <p data-reveal="end" className="max-w-sm text-sm font-semibold text-plum">
              {t.expect.note}
            </p>
          </div>
          <ol className="mt-14 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-4" data-testid="zones">
            {zones.map((z, i) => (
              <li
                key={z.en.title}
                data-reveal="tilt"
                style={d(i * 100)}
                className={cn(
                  "card-hover group relative rounded-[var(--radius-card)] border-brand bg-white p-6 pt-20 shadow-brutal",
                  i % 2 === 1 && "lg:mt-6",
                  i === zones.length - 1 && "sm:col-span-2 lg:col-span-1",
                )}
              >
                <Sticker icon={z.icon} className="absolute -top-8 start-5 w-24" rotate={i % 2 ? 8 : -8} wiggle />
                <span className="ltr-iso absolute end-5 top-5 font-display text-3xl font-bold text-magenta [-webkit-text-stroke:1.5px_var(--color-ink)]">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <h3 className="font-display text-2xl font-bold uppercase leading-tight">{z[locale].title}</h3>
                <p className="mt-2 text-ink/80">{z[locale].body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* PROGRAMME — two days */}
      <section id="programme" aria-labelledby="programme-title" className="scroll-mt-24 bg-paper bg-dots">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
          <h2 id="programme-title" data-reveal="start" className="font-display text-giant font-bold uppercase">
            {t.programme.heading}
          </h2>
          <p data-reveal="start" style={d(120)} className="mt-3 max-w-2xl text-lg text-ink/80">
            {t.programme.intro}
          </p>
          <ol className="mt-12 grid gap-8 lg:grid-cols-2">
            {programmeDays.map((day, i) => (
              <li
                key={day.date}
                data-reveal="up"
                style={d(i * 160)}
                className={cn(
                  "card-hover relative rounded-[var(--radius-card)] border-brand p-7 shadow-brutal",
                  i === programmeDays.length - 1 ? "bg-ink text-blush" : "bg-white",
                )}
              >
                <span className="inline-block rounded-full border-2 border-ink bg-magenta px-4 py-1 font-display text-sm font-bold uppercase tracking-widest text-ink">
                  {day.label[locale]}
                </span>
                <p className="mt-4 font-display text-3xl font-bold uppercase leading-tight">{formatLongDate(day.date, locale)}</p>
                <p className="mt-1 font-display text-xl uppercase tracking-wide opacity-90">{day.title[locale]}</p>
                <dl className="mt-5 space-y-2">
                  <div className="flex items-center gap-2">
                    <dt className="sr-only">{t.venue.heading}</dt>
                    <MapPin aria-hidden className="size-5 shrink-0" />
                    <dd className="font-semibold">{day.venue?.[locale] ?? venue?.name ?? t.common.tba}</dd>
                  </div>
                  <div className="flex items-center gap-2">
                    <dt className="sr-only">{t.venue.time}</dt>
                    <Clock aria-hidden className="size-5 shrink-0" />
                    <dd className="font-semibold" dir="auto">
                      {dayTimes[i] ?? day.time?.[locale] ?? t.programme.timeTba}
                    </dd>
                  </div>
                </dl>
                <p className="mt-4 opacity-85">{day.body[locale]}</p>
              </li>
            ))}
          </ol>
          {/* The summit's own counter, next to the summit day while the hero sells the workshop. */}
          {lead && seats && attendees !== null ? (
            <div data-reveal="up" className="mt-8 flex lg:justify-end">
              <LiveAttendees initial={attendees} t={t} locale={locale} />
            </div>
          ) : null}
          <p data-reveal="up" className="mt-10 rounded-2xl border-brand bg-magenta p-5 text-center font-display text-xl font-semibold uppercase shadow-brutal-sm">
            {t.programme.tagline}
          </p>
        </div>
      </section>

      {/* SPEAKERS & PARTNERS */}
      {speakers.length > 0 || partners.length > 0 ? (
        <section id="speakers" aria-labelledby="speakers-title" className="scroll-mt-24 border-y-[3px] border-ink bg-blush">
          <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:py-24">
            <h2 id="speakers-title" data-reveal="start" className="font-display text-giant font-bold uppercase">
              {t.programme.speakersHeading}
            </h2>
            <ul className="mt-10 grid grid-cols-2 gap-5 md:grid-cols-3 lg:grid-cols-5" data-testid="speakers">
              {speakers.map((sp, i) => (
                <li
                  key={sp.name.en}
                  data-reveal="pop"
                  style={d(i * 90)}
                  className="card-hover overflow-hidden rounded-[var(--radius-card)] border-brand bg-white shadow-brutal"
                >
                  <Image
                    src={sp.photo}
                    alt={sp.name[locale]}
                    width={480}
                    height={600}
                    sizes="(min-width: 1024px) 20vw, (min-width: 768px) 33vw, 50vw"
                    className="aspect-[4/5] w-full border-b-[3px] border-ink object-cover object-top"
                  />
                  <div className="p-4">
                    <p className="font-display text-xl font-bold uppercase leading-tight">{sp.name[locale]}</p>
                    <p className="mt-1 text-sm text-ink/75">{sp.role[locale]}</p>
                  </div>
                </li>
              ))}
            </ul>

            <h3 data-reveal="start" className="mt-16 font-display text-3xl font-bold uppercase">
              {t.programme.partnersHeading}
            </h3>
            <ul className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3" data-testid="partners">
              {partners.map((pt, i) => (
                <li
                  key={pt.name}
                  data-reveal="up"
                  style={d(i * 80)}
                  className="flex flex-col items-center justify-between gap-3 rounded-2xl border-brand bg-white p-4 text-center shadow-brutal-sm"
                >
                  <div className="flex h-20 w-full items-center justify-center">
                    {pt.logo ? (
                      <Image src={pt.logo} alt={pt.name} width={240} height={120} className="max-h-20 w-auto object-contain" />
                    ) : (
                      <span className="ltr-iso font-display text-2xl font-bold text-violet sm:text-3xl" aria-hidden>
                        {pt.name}
                      </span>
                    )}
                  </div>
                  <div>
                    <p className="font-display text-base font-bold uppercase leading-tight">{pt.name}</p>
                    <p className="text-xs font-semibold uppercase tracking-wide text-plum">{pt.role[locale]}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </section>
      ) : null}

      {/* FREE ADMISSION */}
      <section id="tickets" aria-labelledby="tickets-title" className="relative overflow-hidden bg-indigo text-blush-50">
        <div className="pointer-events-none absolute inset-0 bg-dots-light" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:py-28">
          <div>
            <h2 id="tickets-title" data-reveal="start" className="font-display text-giant font-bold uppercase text-blush">
              {t.tickets.heading}
            </h2>
            <h3 data-reveal="start" style={d(120)} className="mt-10 font-display text-3xl font-semibold uppercase text-amber">
              {t.steps.heading}
            </h3>
            <ol className="mt-6 space-y-5">
              {t.steps.items.map((s, i) => (
                <li key={s.title} data-reveal="start" style={d(220 + i * 160)} className="flex gap-4">
                  <span style={{ "--sd": `${420 + i * 160}ms` } as React.CSSProperties} className="stamp flex size-12 shrink-0 items-center justify-center rounded-full border-[3px] border-blush bg-blush font-display text-2xl font-bold text-ink">
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="font-display text-2xl font-semibold uppercase text-blush">{s.title}</h3>
                    <p className="text-blush-50/85">{s.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>

          <div data-reveal="tilt" style={d(200)} className="group relative mx-auto w-full max-w-md text-ink">
            <Sticker icon="ticket" className="absolute -end-6 -top-10 z-10 w-28" rotate={14} float delay={600} wiggle />
            <div className="rounded-[var(--radius-ticket)] border-brand bg-white shadow-[calc(var(--dir)*10px)_10px_0_0_var(--color-blush)]">
              <div className="p-7 pb-6">
                <p className="font-display text-lg uppercase tracking-[0.2em] text-plum">{lead && fromPrice !== null ? t.tickets.workshopLabel : t.tickets.label}</p>
                {fromPrice !== null ? (
                  <>
                    <p className="mt-2 font-display text-xl uppercase tracking-wide text-plum">{t.tickets.from}</p>
                    <p className="stamp font-display text-[clamp(4.5rem,18vw,7.5rem)] font-bold uppercase leading-[0.85]" style={{ "--sd": "650ms" } as React.CSSProperties}>
                      <span className="ltr-iso">{fromPrice}</span>
                    </p>
                    <p className="mt-2 inline-block rounded-lg bg-ink px-3 py-1 font-display text-2xl font-semibold text-blush">
                      {t.tickets.price}
                    </p>
                  </>
                ) : (
                  <p className="stamp mt-2 font-display text-[clamp(3.5rem,14vw,6rem)] font-bold uppercase leading-[0.85]" style={{ "--sd": "650ms" } as React.CSSProperties}>
                    {t.ticketArt.twoDays}
                  </p>
                )}
                {priceRows.length > 0 ? (
                  <dl className="mt-5 grid gap-1.5 text-sm" data-testid="price-list" aria-label={t.tickets.priceList}>
                    {priceRows.map((p) => (
                      <div key={p.code} className="flex items-baseline justify-between gap-3 border-b border-dashed border-ink/30 pb-1">
                        <dt>{(t.admin.paymentsPage.packages as Record<string, string>)[p.code] ?? p.code}</dt>
                        <dd className="ltr-iso font-display text-base font-semibold tabular-nums">{formatEgp(p.price_egp, locale)}</dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
              <div className="ticket-notch border-t-[3px] border-dashed border-ink [--notch-bg:var(--color-indigo)]" />
              <div className="p-7 pt-6">
                <ul className="space-y-2.5">
                  {t.tickets.bullets.map((b) => (
                    <li key={b} className="flex gap-3">
                      <span aria-hidden className="mt-1.5 size-3 shrink-0 rotate-45 border-2 border-ink bg-magenta" />
                      <span>{b}</span>
                    </li>
                  ))}
                </ul>
                <div className="mt-7">
                  <RegisterCta state={registration} t={t} locale={locale} label={bookLabel ?? t.tickets.cta} variant="dark" />
                  {lead ? (
                    <Link href={BOOK_SUMMIT_HREF} className="mt-4 inline-flex min-h-11 items-center font-semibold underline underline-offset-4">
                      {t.tickets.summitLink}
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* VENUE */}
      <section id="venue" aria-labelledby="venue-title" className="border-y-[3px] border-ink bg-sunset">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2 lg:items-end lg:py-24">
          <div>
            <h2 id="venue-title" data-reveal="start" className="font-display text-giant font-bold uppercase text-maroon">
              {t.venue.heading}
            </h2>
            {venue ? (
              <div
                data-reveal="up"
                style={d(220)}
                className="mt-8 overflow-hidden rounded-[var(--radius-card)] border-brand bg-white shadow-brutal"
                data-testid="venue-map"
              >
                <iframe
                  src={venue.embedUrl}
                  title={fmt(t.venue.mapTitle, { venue: venue.name })}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="block aspect-[4/3] w-full sm:aspect-[16/10]"
                />
              </div>
            ) : null}
          </div>
          <div data-reveal="end" style={d(150)} className="card-hover rounded-[var(--radius-card)] border-brand bg-white p-6 shadow-brutal sm:p-8">
            <p className="font-display text-4xl font-bold uppercase leading-tight text-maroon sm:text-5xl">{venue?.name ?? t.common.tba}</p>
            {!venue || venue.address ? (
              <p className="mt-3 flex items-start gap-2 text-lg">
                <MapPin aria-hidden className="mt-1 size-5 shrink-0 text-rust" />
                <span>{venue ? venue.address : t.venue.mapTba}</span>
              </p>
            ) : null}
            <dl className="mt-6 grid gap-4 border-t-[3px] border-dashed border-ink pt-6 sm:grid-cols-2">
              <div className="flex gap-3">
                <CalendarDays aria-hidden className="mt-1 size-6 text-rust" />
                <div>
                  <dt className="font-display text-sm uppercase tracking-widest text-rust">{t.venue.date}</dt>
                  <dd className="font-display text-xl font-semibold">{dateText}</dd>
                </div>
              </div>
              <div className="flex gap-3">
                <Clock aria-hidden className="mt-1 size-6 text-rust" />
                <div>
                  <dt className="font-display text-sm uppercase tracking-widest text-rust">{t.venue.time}</dt>
                  <dd className="font-display text-xl font-semibold">{timeText ?? t.venue.timeTba}</dd>
                </div>
              </div>
            </dl>
            <div className="mt-6 flex gap-3 rounded-2xl border-2 border-ink bg-blush p-4" data-testid="shuttle">
              <Bus aria-hidden className="mt-0.5 size-6 shrink-0 text-violet" />
              <div>
                <h3 className="font-display text-lg font-bold uppercase leading-tight">{t.venue.shuttleTitle}</h3>
                <p className="mt-1 text-sm text-ink/85">{t.venue.shuttleBody}</p>
              </div>
            </div>
            {venue ? (
              <div className="mt-6 flex flex-wrap gap-3">
                <Button asChild variant="sunset">
                  <a href={venue.directionsUrl} target="_blank" rel="noopener noreferrer">
                    <Navigation aria-hidden />
                    {t.venue.directions}
                  </a>
                </Button>
                <Button asChild variant="outline">
                  <a href={venue.mapUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden />
                    {t.venue.openMap}
                  </a>
                </Button>
              </div>
            ) : null}
            {display.contact_email || display.contact_phone ? (
              <div className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                <span className="font-display uppercase tracking-wide text-rust">{t.venue.contact}</span>
                {display.contact_email ? (
                  <a className="ltr-iso inline-flex items-center gap-1.5 underline underline-offset-4" href={`mailto:${display.contact_email}`}>
                    <Mail aria-hidden className="size-4" />
                    {display.contact_email}
                  </a>
                ) : null}
                {display.contact_phone ? (
                  <a className="ltr-iso inline-flex items-center gap-1.5 underline underline-offset-4" href={`tel:${display.contact_phone.replace(/\s/g, "")}`}>
                    <Phone aria-hidden className="size-4" />
                    {display.contact_phone}
                  </a>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section id="faq" aria-labelledby="faq-title" className="bg-paper bg-dots">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-[0.8fr_1.2fr] lg:py-28">
          <div className="relative">
            <h2 id="faq-title" data-reveal="start" className="font-display text-giant font-bold uppercase">
              {t.faq.heading}
            </h2>
            <div data-reveal="pop" style={d(200)}>
              <Sticker icon="exclaim" className="mt-6 hidden w-24 lg:block" rotate={-10} wiggle />
            </div>
          </div>
          <div className="space-y-4">
            {t.faq.items.map((item, i) => (
              <details
                key={item.q}
                data-reveal="up"
                style={d(i * 90)}
                className="faq card-hover group rounded-2xl border-brand bg-white shadow-brutal-sm open:shadow-brutal"
              >
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-2xl px-5 py-4 font-display text-xl font-semibold uppercase [&::-webkit-details-marker]:hidden">
                  {item.q}
                  <Plus aria-hidden className="size-6 shrink-0 transition-transform duration-300 ease-[var(--ease-spring)] group-open:rotate-45" />
                </summary>
                <p className="border-t-2 border-dashed border-ink/40 px-5 pb-5 pt-4 leading-relaxed text-ink/85">{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* MARQUEE (reverse) */}
      <div className="marquee overflow-hidden border-t-[3px] border-ink bg-ink py-3 text-blush" aria-hidden>
        <div className="flex w-max motion-desk:animate-marquee [animation-direction:reverse]">
          {[0, 1].map((k) => (
            <div key={k} className="flex shrink-0 items-center gap-8 pe-8 font-display text-2xl font-bold uppercase tracking-wide sm:text-3xl">
              {Array.from({ length: 4 }, (_, i) => (
                <span key={i} className="flex items-center gap-8">
                  <span>{t.ticketArt.twoDays} · {t.days.workshopShort} + {t.days.summitShort}</span>
                  <Sticker icon="ticket" className="size-10" rotate={-10} />
                  <span>{t.ticketArt.admitOne}</span>
                  <Sticker icon="bolt" className="size-9" rotate={10} />
                </span>
              ))}
            </div>
          ))}
        </div>
      </div>

      {/* FINAL CTA */}
      <section aria-labelledby="final-title" className="relative overflow-hidden border-t-[3px] border-ink bg-poster text-blush">
        <div className="pointer-events-none absolute inset-0 bg-dots-light" />
        <Sticker icon="arrow" className="absolute -start-6 top-10 hidden w-36 md:block" rotate={-12} parallax={-0.08} wiggle />
        <Sticker icon="handshake" className="absolute -end-4 bottom-8 hidden w-36 md:block" rotate={10} parallax={0.06} wiggle />
        <div className="relative mx-auto max-w-4xl px-4 py-24 text-center sm:px-6">
          <h2 id="final-title" data-reveal="zoom" className="font-display text-giant font-bold uppercase text-ink">
            {t.finalCta.heading}
          </h2>
          <p data-reveal="up" style={d(150)} className="mx-auto mt-5 max-w-xl text-lg text-blush-50">
            {t.finalCta.body}
          </p>
          <div data-reveal="pop" style={d(300)} className="mt-8 flex justify-center">
            <RegisterCta state={registration} t={t} locale={locale} label={bookLabel} size="xl" />
          </div>
        </div>
      </section>
    </>
  );
}
