import QRCode from "qrcode";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarPlus, Hourglass } from "lucide-react";
import { Sticker } from "@/components/brand/stickers";
import { InstallAppCard } from "@/components/pwa/install-app";
import { OfflineTicketSync } from "@/components/pwa/offline-ticket-sync";
import { DashboardTicketSection, type DashboardPlace } from "@/components/student/dashboard-view";
import { PaymentPanel } from "@/components/student/payment-panel";
import { ParentProfileForm } from "@/components/student/parent-profile-form";
import { ProfileForm } from "@/components/student/profile-form";
import type { TicketDayRow } from "@/components/student/ticket-card";
import { TransportPanel } from "@/components/student/transport-panel";
import { updateTransportAction } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import type { Day, Locale, TicketStatus } from "@/lib/constants";
import { formatDateTime, formatEventDate } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { bookingPrice, formatEgp } from "@/lib/pricing";
import { requireViewer } from "@/lib/services/auth";
import { getPaymentSettings, getLatestExpiredOrder, getOpenOrder, listFaculties, type StudentOrder } from "@/lib/services/booking";
import { getBookingContext } from "@/lib/services/booking-context";
import type { EventRow } from "@/lib/services/events";
import { getOwnerTicketQr, getStudentDashboard } from "@/lib/services/tickets";
import { isTransportLocked, ticketTransportText } from "@/lib/transport";
import { venueDirectionsUrl, venueLocation, venueMapUrl } from "@/lib/venue";

export const metadata: Metadata = { title: "My ticket", robots: { index: false } };

/** "Workshop day + bus · Bousla Summit" */
function orderText(order: StudentOrder, t: Dictionary): string {
  const parts: string[] = [];
  if (order.includes_workshop) parts.push(order.workshop_bus ? `${t.days.workshop} + ${t.payment.withBus}` : t.days.workshop);
  if (order.includes_summit) parts.push(order.summit_bus ? `${t.days.summit} + ${t.payment.withBus}` : t.days.summit);
  return parts.join(" · ");
}

function placeFor(day: Day, event: EventRow, locale: Locale, t: Dictionary): DashboardPlace {
  const ar = locale === "ar";
  const venueText = (ar ? event.venue_name_ar : event.venue_name_en) ?? t.common.tba;
  if (day === "summit") {
    return {
      key: day,
      title: fmt(t.dashboard.venueFor, { day: t.days[day] }),
      venueText,
      address: venueLocation.fullAddress[locale],
      mapUrl: venueMapUrl(event.map_url),
      directionsUrl: venueDirectionsUrl(),
    };
  }
  const address = (ar ? event.venue_address_ar : event.venue_address_en) ?? null;
  const query = encodeURIComponent([event.venue_name_en, event.venue_address_en].filter(Boolean).join(", "));
  return {
    key: day,
    title: fmt(t.dashboard.venueFor, { day: t.days[day] }),
    venueText,
    address,
    mapUrl: event.map_url || `https://www.google.com/maps/search/?api=1&query=${query}`,
    directionsUrl: `https://www.google.com/maps/dir/?api=1&destination=${query}&travelmode=driving`,
  };
}

/** The ticket's headline status across all booked days. */
function overallStatus(statuses: string[]): TicketStatus {
  for (const s of ["active", "checked_in", "pending_payment", "revoked", "cancelled"] as const) {
    if (statuses.includes(s)) return s;
  }
  return "cancelled";
}

export default async function DashboardPage(props: PageProps<"/dashboard">) {
  const viewer = await requireViewer("/dashboard");
  const { locale, t } = await getI18n();
  const search = await props.searchParams;
  const ctx = await getBookingContext(viewer.user.id);
  // The installed app opens here. A team member with no ticket of their own
  // goes straight to their job (scanner, payments or admin) instead.
  if (search.source === "app" && viewer.isTeam && ctx.held.length === 0) {
    redirect(viewer.isAdmin ? "/admin" : viewer.isStaff ? "/staff/scan" : viewer.isApprover ? "/admin/payments" : "/staff/bus");
  }
  const { events } = ctx;
  const anyEvent = events.summit ?? events.workshop;

  if (!anyEvent) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <Alert tone="warning" live>
          {t.common.notConfigured}
        </Alert>
      </div>
    );
  }

  const [{ profile }, openOrder, expiredOrder, settings, faculties] = await Promise.all([
    getStudentDashboard(viewer.user.id, anyEvent.id),
    getOpenOrder(viewer.user.id),
    getLatestExpiredOrder(viewer.user.id),
    getPaymentSettings(),
    events.workshop ? listFaculties(events.workshop.id, true) : Promise.resolve([]),
  ]);
  const ar = locale === "ar";
  const name = profile?.full_name ?? viewer.email;
  const isParent = profile?.attendee_type === "parent";
  const parentOf = isParent && profile?.child_name ? fmt(t.parent.parentOf, { name: profile.child_name }) : null;

  // Days on the ticket. A booking whose payment hold ran out is not shown.
  const held = ctx.held.filter((h) => h.status !== "cancelled");
  const shown = held.length > 0 ? held : ctx.held.slice(0, 1);
  const status = overallStatus(shown.map((h) => h.status));
  const activeTicket = shown.find((h) => h.status === "active") ?? null;
  const qr = activeTicket ? await getOwnerTicketQr(viewer.user.id, activeTicket.ticketId) : null;
  const reference = shown[0]?.reference ?? "";

  const dayRows: TicketDayRow[] = [];
  const transportTexts: string[] = [];
  const transportPanels: React.ReactNode[] = [];
  for (const h of shown) {
    const dayCtx = ctx.days.find((d) => d.day === h.day);
    const event = events[h.day];
    if (!event) continue;
    const point = dayCtx?.points.find((p) => p.id === h.pointId) ?? null;
    const transportText = ticketTransportText(h.needsTransport, point, locale, t.transport.ownTransport);
    const faculty = h.facultyId ? faculties.find((f) => f.id === h.facultyId) : null;
    const note =
      h.status === "checked_in" && h.checkedInAt
        ? fmt(t.dashboard.dayCheckedIn, { time: formatDateTime(h.checkedInAt, locale) })
        : h.status === "pending_payment"
          ? t.dashboard.dayPending
          : h.status === "active"
            ? null
            : t.dashboard.dayCancelled;
    dayRows.push({
      key: h.day,
      title: t.days[h.day],
      dateText: formatEventDate(event.starts_at, locale, event.time_confirmed) ?? t.common.tba,
      venueText: (ar ? event.venue_name_ar : event.venue_name_en) ?? t.common.tba,
      detail: faculty ? `${t.dashboard.faculty}: ${ar ? faculty.name_ar : faculty.name_en}` : null,
      transportText,
      note,
    });
    if (transportText) transportTexts.push(shown.length > 1 ? `${t.days[`${h.day}Short`]}: ${transportText}` : transportText);

    // Students on the bus can switch meeting point; the bus itself is part of what they paid for.
    if (h.status === "active" && h.needsTransport && dayCtx && dayCtx.points.length > 0) {
      transportPanels.push(
        <TransportPanel
          key={h.day}
          t={t}
          locale={locale}
          title={shown.length > 1 ? fmt(t.transport.titleFor, { day: t.days[h.day] }) : undefined}
          // Their own point never shows as full to them.
          points={dayCtx.points.map((p) => (p.id === h.pointId ? { ...p, seatsLeft: null } : p))}
          needsTransport={h.needsTransport}
          currentPoint={point}
          locked={isTransportLocked(event, h.status)}
          save={updateTransportAction}
          extra={{ day: h.day }}
          pointOnly
        />,
      );
    }
  }

  const primary = events[shown[0]?.day ?? "summit"] ?? anyEvent;
  const eventTitle = shown.length > 1 ? t.days.both : shown[0] ? t.days[shown[0].day] : ar ? primary.title_ar : primary.title_en;
  const dateText = dayRows.map((r) => (dayRows.length > 1 ? `${r.title}: ${r.dateText}` : r.dateText)).join(" · ") || t.common.tba;
  const venueText = [...new Set(dayRows.map((r) => r.venueText))].join(" · ") || t.common.tba;
  const transportText = transportTexts.join(" · ") || null;
  const checkedIn = shown.find((h) => h.checkedInAt);
  const places = shown.flatMap((h) => (events[h.day] ? [placeFor(h.day, events[h.day]!, locale, t)] : []));

  // Add the other day, for the difference in price.
  const paidDays = shown.filter((h) => h.status === "active" || h.status === "checked_in");
  // Parents come to the summit only, so there's nothing to add.
  const addable = !openOrder && !isParent && paidDays.length > 0 ? ctx.days.find((d) => d.bookable) : undefined;
  const addPrice = addable
    ? bookingPrice(ctx.packages, { ...ctx.heldSelection, [addable.day]: true }, ctx.heldSelection)
    : null;

  const instapay = {
    address: settings.instapay_address,
    accountName: settings.account_name,
    phone: settings.phone,
    note: (ar ? settings.notes_ar : settings.notes_en) ?? null,
    link: settings.payment_link,
    linkQrSvg:
      settings.payment_link && openOrder
        ? await QRCode.toString(settings.payment_link, {
            type: "svg",
            margin: 1,
            errorCorrectionLevel: "M",
            color: { dark: "#1a0066", light: "#ffffff" },
          }).catch(() => null)
        : null,
  };

  const sideTop = (
    <>
      {openOrder && (openOrder.status === "awaiting_payment" || openOrder.status === "in_review") ? (
        <PaymentPanel
          t={t}
          locale={locale}
          amount={openOrder.amount_egp}
          discount={openOrder.discount_egp ?? 0}
          status={openOrder.status}
          orderText={orderText(openOrder, t)}
          holdExpiresAt={openOrder.hold_expires_at}
          holdText={openOrder.hold_expires_at ? formatDateTime(openOrder.hold_expires_at, locale) : null}
          receiptSentText={openOrder.receipt_uploaded_at ? formatDateTime(openOrder.receipt_uploaded_at, locale) : null}
          reviewNote={openOrder.review_note}
          instapay={instapay}
        />
      ) : null}
      {addable && addPrice !== null ? (
        <Card className="p-6" data-testid="add-day">
          <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
            <CalendarPlus aria-hidden className="size-6" />
            {fmt(t.payment.addDayTitle, { day: t.days[addable.day] })}
          </h2>
          <p className="mt-2 text-ink/80">{fmt(t.payment.addDayBody, { price: formatEgp(addPrice, locale) })}</p>
          <Button asChild className="mt-4" size="sm">
            <Link href="/register">{t.payment.addDayCta}</Link>
          </Button>
        </Card>
      ) : null}
      {transportPanels}
    </>
  );

  const hasTicket = shown.length > 0;
  const headline = hasTicket
    ? status === "pending_payment"
      ? t.dashboard.holdNotice
      : fmt(t.dashboard.bookedFor, { days: shown.length > 1 ? t.days.both : t.days[shown[0].day] })
    : t.dashboard.notRegistered;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="no-print mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-5xl font-bold uppercase leading-none sm:text-6xl" dir="auto">
            {profile ? fmt(t.dashboard.welcome, { name: profile.full_name.split(" ")[0] }) : t.common.dashboard}
          </h1>
          <p className="mt-2 text-lg text-ink/80" data-testid="dashboard-headline">
            {headline}
          </p>
        </div>
        <Sticker icon="compass" className="hidden w-20 sm:block" rotate={10} />
      </div>

      {search.booked && openOrder ? (
        <Alert tone="success" live className="no-print mb-8">
          {fmt(t.dashboard.bookedNotice, { hours: settings.hold_hours })}
        </Alert>
      ) : search.welcome && hasTicket ? (
        <Alert tone="success" live className="no-print mb-8">
          {headline}
        </Alert>
      ) : null}

      {!openOrder && expiredOrder && paidDays.length === 0 ? (
        <Card className="no-print mb-8 max-w-xl p-7" data-testid="hold-expired">
          <p className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
            <Hourglass aria-hidden className="size-6" />
            {t.payment.expiredTitle}
          </p>
          <p className="mt-2 text-ink/80">{t.payment.expiredBody}</p>
          <Button asChild className="mt-6">
            <Link href="/register">{t.payment.bookAgain}</Link>
          </Button>
        </Card>
      ) : null}

      {!hasTicket ? (
        expiredOrder && !openOrder ? null : (
          <Card className="max-w-xl p-7">
            <p className="font-display text-2xl font-bold uppercase">{t.dashboard.notRegistered}</p>
            <p className="mt-2 text-ink/80">{t.dashboard.notRegisteredBody}</p>
            <Button asChild className="mt-6">
              <Link href="/register">{t.dashboard.completeRegistration}</Link>
            </Button>
          </Card>
        )
      ) : (
        <DashboardTicketSection
          t={t}
          locale={locale}
          holderName={name}
          reference={reference}
          status={status}
          qr={qr}
          eventTitle={eventTitle}
          dateText={dateText}
          venueText={venueText}
          checkedInText={
            shown.length === 1 && checkedIn?.checkedInAt
              ? fmt(t.dashboard.checkedInAt, { time: formatDateTime(checkedIn.checkedInAt, locale) })
              : null
          }
          canResend={paidDays.length > 0}
          mapUrl={primary.map_url}
          transportText={transportText}
          days={shown.length > 1 || events.workshop ? dayRows : null}
          sideTop={sideTop}
          places={places}
          parentOf={parentOf}
        />
      )}

      {/* Active ticket whose QR failed to load: keep whatever copy the device already has. */}
      {activeTicket && !qr ? null : (
        <OfflineTicketSync
          ticket={
            activeTicket && qr
              ? { holderName: name, reference, qrSvg: qr.svg, eventTitle, dateText, venueText, transportText, locale }
              : null
          }
        />
      )}
      {paidDays.length > 0 ? <InstallAppCard t={t.pwa} className="mt-12 max-w-2xl" /> : null}

      {profile ? (
        <section aria-labelledby="profile-heading" className="no-print mt-14 max-w-2xl">
          <h2 id="profile-heading" className="font-display text-3xl font-bold uppercase">
            {t.dashboard.profileTitle}
          </h2>
          <p className="mb-5 mt-1 text-sm text-ink/70">
            {t.auth.email}: <span className="ltr-iso font-semibold">{profile.email}</span>
          </p>
          <Card className="p-6">
            {isParent ? (
              <ParentProfileForm
                t={t}
                locale={locale}
                initial={{
                  fullName: profile.full_name,
                  phone: profile.phone ?? "",
                  governorate: profile.governorate,
                  relation: profile.relation ?? "",
                  childName: profile.child_name ?? "",
                  childSchool: profile.child_school ?? "",
                  childGrade: profile.child_grade ?? "",
                  occupation: profile.occupation ?? "",
                  educationLevel: profile.education_level ?? "",
                  heardFrom: profile.heard_from ?? "",
                  interests: profile.interests ?? [],
                  marketingOptIn: profile.marketing_opt_in,
                }}
              />
            ) : (
            <ProfileForm
              t={t}
              locale={locale}
              initial={{
                fullName: profile.full_name,
                schoolName: profile.school_name ?? "",
                schoolYear: profile.school_year ?? "",
                governorate: profile.governorate,
                phone: profile.phone ?? "",
                marketingOptIn: profile.marketing_opt_in,
                certificateType: profile.certificate_type ?? "",
              }}
            />
            )}
          </Card>
        </section>
      ) : null}
    </div>
  );
}
