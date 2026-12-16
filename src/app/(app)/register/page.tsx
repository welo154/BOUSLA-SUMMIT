import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthPanel } from "@/components/site/page-shell";
import { BookingForm } from "@/components/student/booking-form";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { formatDateTime, formatEventDate, formatEventTimeRange } from "@/lib/format";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/services/auth";
import { bookingSchemaReady, getOpenOrder, getPaymentSettings } from "@/lib/services/booking";
import { getBookingContext } from "@/lib/services/booking-context";
import { getPublicEvent } from "@/lib/services/events";
import { createUserClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Get tickets", robots: { index: false } };

export default async function RegisterPage(props: PageProps<"/register">) {
  const { day, as } = await props.searchParams;
  const preselect = day === "workshop" || day === "summit" ? day : undefined;
  const { locale, t } = await getI18n();
  const { configured, event } = await getPublicEvent();
  const ar = locale === "ar";

  if (!configured || !event || !(await bookingSchemaReady())) {
    return (
      <AuthPanel title={t.auth.registerTitle}>
        <Alert tone="warning" live>
          {t.common.notConfigured}
        </Alert>
        <Button asChild variant="outline" className="mt-6">
          <Link href="/">{t.common.backHome}</Link>
        </Button>
      </AuthPanel>
    );
  }

  // No sign-up or email verification first: a visitor without a session gets
  // the same form plus an email field, and books in one step.
  const user = await getCurrentUser();

  // A booking waiting for payment is finished on the dashboard first.
  if (user && (await getOpenOrder(user.id))) redirect("/dashboard");

  const [ctx, settings] = await Promise.all([getBookingContext(user?.id ?? null), getPaymentSettings()]);
  const anyHeld = ctx.days.some((d) => d.held);
  const anyBookable = ctx.days.some((d) => d.bookable);
  // Everything is booked already → the dashboard holds the ticket.
  if (anyHeld && !anyBookable && ctx.days.every((d) => d.held)) redirect("/dashboard");

  if (!anyBookable) {
    const first = ctx.days.find((d) => !d.held);
    const state = first?.state;
    const message =
      state?.kind === "sold_out"
        ? t.register.soldOut
        : state?.kind === "not_yet"
          ? fmt(t.tickets.opensAt, { date: formatDateTime(state.opensAt, locale) })
          : t.booking.noDays;
    return (
      <AuthPanel title={t.auth.registerTitle}>
        <Alert tone={state?.kind === "sold_out" ? "danger" : "warning"} live>
          {message}
        </Alert>
        {anyHeld ? (
          <Button asChild className="mt-6">
            <Link href="/dashboard">{t.booking.goToTicket}</Link>
          </Button>
        ) : null}
      </AuthPanel>
    );
  }

  // Prefill from an existing profile (students adding the other day).
  const profile = user ? await loadProfile(user.id) : null;
  // Signed-in people book as what they registered as; visitors pick a tab.
  const audience: "student" | "parent" = profile
    ? profile.attendee_type === "parent"
      ? "parent"
      : "student"
    : as === "parent"
      ? "parent"
      : "student";
  const parent = audience === "parent";
  // Parents only need the summit to be open.
  if (parent && !ctx.days.some((d) => d.day === "summit" && d.bookable)) {
    const summit = ctx.days.find((d) => d.day === "summit");
    if (summit?.held) redirect("/dashboard");
    return (
      <AuthPanel title={t.parent.title}>
        {profile ? null : <AudienceTabs t={t} audience={audience} preselect={preselect} />}
        <Alert tone={summit?.state.kind === "sold_out" ? "danger" : "warning"} live>
          {summit?.state.kind === "sold_out" ? t.register.soldOut : t.booking.noDays}
        </Alert>
      </AuthPanel>
    );
  }

  const days = ctx.days.map((d) => {
    const time = d.event.time_confirmed ? formatEventTimeRange(d.event.starts_at, d.event.ends_at, locale) : null;
    const date = formatEventDate(d.event.starts_at, locale, false) ?? t.common.tba;
    const unavailable = d.held
      ? d.held.status === "pending_payment"
        ? { kind: "pending" as const, text: t.booking.awaitingPayment }
        : { kind: "held" as const, text: t.booking.alreadyHave }
      : d.state.kind === "open"
        ? null
        : {
            kind: "closed" as const,
            text:
              d.state.kind === "sold_out"
                ? t.booking.unavailableSoldOut
                : d.state.kind === "not_yet"
                  ? fmt(t.booking.unavailableNotYet, { date: formatDateTime(d.state.opensAt, locale) })
                  : t.booking.unavailableClosed,
          };
    return {
      day: d.day,
      title: t.days[d.day],
      dateText: time ? `${date} · ${time}` : date,
      venueText: (ar ? d.event.venue_name_ar : d.event.venue_name_en) ?? t.common.tba,
      bookable: d.bookable,
      unavailable,
      points: d.points.map((p) => ({
        id: p.id,
        name_en: p.name_en,
        name_ar: p.name_ar,
        details_en: p.details_en,
        details_ar: p.details_ar,
        pickup_time: p.pickup_time,
        seatsLeft: p.seatsLeft,
      })),
    };
  });

  const faculties = ctx.faculties.map((f) => {
    const spec = (ar ? f.specialisations_ar : f.specialisations_en) ?? "";
    return {
      id: f.id,
      name: ar ? f.name_ar : f.name_en,
      description: (ar ? f.description_ar : f.description_en) ?? null,
      specialisations: spec
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      seatsLeft: f.capacity === null ? null : Math.max(f.capacity - f.taken, 0),
    };
  });

  return (
    <AuthPanel
      wide
      title={parent ? t.parent.title : anyHeld ? t.booking.addTitle : t.booking.title}
      intro={
        parent
          ? user
            ? fmt(t.parent.intro, { email: "⁨" + (user.email ?? "") + "⁩" })
            : t.parent.introGuest
          : anyHeld
            ? t.booking.addIntro
            : user
              ? fmt(t.booking.intro, { email: "⁨" + (user.email ?? "") + "⁩" })
              : t.booking.introGuest
      }
      sticker="pencil"
    >
      {profile ? null : <AudienceTabs t={t} audience={audience} preselect={preselect} />}
      {user ? null : (
        <p className="-mt-2 mb-8 text-sm" data-testid="have-ticket">
          {t.booking.haveTicket}{" "}
          <Link href="/sign-in?next=%2Fdashboard" className="font-semibold underline underline-offset-4">
            {t.booking.haveTicketLink}
          </Link>
        </p>
      )}
      <BookingForm
        key={parent ? "parent" : "student"}
        t={t}
        locale={locale}
        days={days}
        faculties={faculties}
        packages={ctx.packages}
        held={ctx.heldSelection}
        options={ctx.options}
        holdHours={settings.hold_hours}
        preselect={preselect}
        guest={!user}
        audience={audience}
        initial={
          profile && !parent
            ? {
                fullName: profile.full_name as string,
                schoolName: (profile.school_name as string | null) ?? "",
                schoolYear: (profile.school_year as string | null) ?? "",
                governorate: profile.governorate as string,
                phone: (profile.phone as string | null) ?? "",
                marketingOptIn: profile.marketing_opt_in as boolean,
                certificateType: (profile.certificate_type as string | null) ?? "",
              }
            : undefined
        }
      />
    </AuthPanel>
  );
}

type RegisterProfile = {
  full_name: string;
  school_name: string | null;
  school_year: string | null;
  governorate: string;
  phone: string | null;
  marketing_opt_in: boolean;
  certificate_type: string | null;
  attendee_type?: "student" | "parent";
};

async function loadProfile(userId: string): Promise<RegisterProfile | null> {
  const supabase = await createUserClient();
  const base = "full_name, school_name, school_year, governorate, phone, marketing_opt_in, certificate_type";
  let { data, error } = await supabase.from("profiles").select(`${base}, attendee_type`).eq("id", userId).maybeSingle();
  // 42703: attendee_type not added yet (upgrade-2026-12-15-parents-and-grades.sql).
  if (error?.code === "42703") ({ data, error } = await supabase.from("profiles").select(base).eq("id", userId).maybeSingle());
  return (data as RegisterProfile | null) ?? null;
}
