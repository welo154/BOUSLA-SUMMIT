import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthPanel } from "@/components/site/page-shell";
import { StaffCodeLink } from "@/components/student/staff-code-link";
import { StaffRegisterForm } from "@/components/student/staff-register-form";
import { BookingForm } from "@/components/student/booking-form";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { toBookingDays, toFacultyOptions } from "@/lib/booking-view";
import { formatDateTime } from "@/lib/format";
import { AudienceTabs } from "@/components/student/audience-tabs";
import { normalizePromoCode } from "@/lib/promo";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/services/auth";
import { bookingSchemaReady, getOpenOrder, getPaymentSettings } from "@/lib/services/booking";
import { isBackendConfigured } from "@/lib/env";
import { getBookingContext } from "@/lib/services/booking-context";
import { getPublicEvent } from "@/lib/services/events";
import { createUserClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Get tickets", robots: { index: false } };

export default async function RegisterPage(props: PageProps<"/register">) {
  const { day, as, promo } = await props.searchParams;
  // Workshop tickets are the priority: plain /register links (shared QR, old
  // posts) arrive with the workshop day picked too, unless they ask for the summit.
  const preselect = day === "summit" ? "summit" : "workshop";
  // Independent lookups run together instead of one after another.
  const [{ locale, t }, { configured, event }, schemaReady, user] = await Promise.all([
    getI18n(),
    getPublicEvent(),
    // Without a backend (local preview) the schema check would throw.
    isBackendConfigured() ? bookingSchemaReady() : Promise.resolve(false),
    getCurrentUser(),
  ]);

  if (!configured || !event || !schemaReady) {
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
  // Visitors have no booking to expire, so their booking options start loading
  // right away; for signed-in people, expiring old payment holds (inside
  // getOpenOrder) has to finish first so their held days are current.
  const visitorCtx = user ? null : getBookingContext(null);
  const [openOrder, settings, profile] = await Promise.all([
    user ? getOpenOrder(user.id) : Promise.resolve(null),
    getPaymentSettings(),
    // Prefill from an existing profile (students adding the other day).
    user ? loadProfile(user.id) : Promise.resolve(null),
  ]);

  // A booking waiting for payment is finished on the dashboard first.
  if (openOrder) redirect("/dashboard");

  const ctx = await (visitorCtx ?? getBookingContext(user!.id));

  const anyHeld = ctx.days.some((d) => d.held);
  // Staff use their own form. Their code decides, so it works while public
  // registration is closed.
  if (as === "staff" && ctx.events.workshop) {
    if (anyHeld) redirect("/dashboard");
    const workshop = ctx.days.find((d) => d.day === "workshop");
    return (
      <AuthPanel
        wide
        title={t.staffTicket.title}
        intro={user ? fmt(t.staffTicket.introSignedIn, { email: "\u2068" + (user.email ?? "") + "\u2069" }) : t.staffTicket.intro}
        sticker="pencil"
      >
        {workshop?.state.kind === "sold_out" ? (
          <Alert tone="danger" className="mb-6">
            {t.staffTicket.full}
          </Alert>
        ) : null}
        <StaffRegisterForm
          t={t}
          locale={locale}
          day={toBookingDays(ctx, t, locale).find((d) => d.day === "workshop")!}
          faculties={toFacultyOptions(ctx, locale)}
          holdHours={settings.hold_hours}
          guest={!user}
          initialCode={typeof promo === "string" ? normalizePromoCode(promo).slice(0, 40) : ""}
          initial={profile ? { fullName: profile.full_name, phone: profile.phone ?? "" } : undefined}
        />
        <p className="mt-8 text-sm">
          <Link href="/register" className="font-semibold underline underline-offset-4">
            {t.staffTicket.notStaff}
          </Link>
        </p>
      </AuthPanel>
    );
  }

  const anyBookable = ctx.days.some((d) => d.bookable);
  // Everything is booked already → the dashboard holds the ticket.
  if (anyHeld && !anyBookable && ctx.days.every((d) => d.held)) redirect("/dashboard");

  // A staff ticket is changed by organisers, not topped up with a student booking.
  if (anyHeld && profile?.attendee_type === "staff") redirect("/dashboard");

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

  const days = toBookingDays(ctx, t, locale);
  const faculties = toFacultyOptions(ctx, locale);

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
      {anyHeld ? null : <StaffCodeLink t={t} />}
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
                governorate: profile.governorate ?? "",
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
  governorate: string | null;
  phone: string | null;
  marketing_opt_in: boolean;
  certificate_type: string | null;
  attendee_type?: "student" | "parent" | "staff";
};

async function loadProfile(userId: string): Promise<RegisterProfile | null> {
  const supabase = await createUserClient();
  const base = "full_name, school_name, school_year, governorate, phone, marketing_opt_in, certificate_type";
  let { data, error } = await supabase.from("profiles").select(`${base}, attendee_type`).eq("id", userId).maybeSingle();
  // 42703: attendee_type not added yet (upgrade-2026-12-15-parents-and-grades.sql).
  if (error?.code === "42703") ({ data, error } = await supabase.from("profiles").select(base).eq("id", userId).maybeSingle());
  return (data as RegisterProfile | null) ?? null;
}
