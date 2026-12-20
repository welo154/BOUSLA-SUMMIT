import type { BookingDay, FacultyOption } from "@/components/student/booking-form";
import type { Locale } from "@/lib/constants";
import { formatDateTime, formatEventDate, formatEventTimeRange } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import type { BookingContext } from "@/lib/services/booking-context";

/** The days as the booking form shows them (public registration and the admin "add" page). */
export function toBookingDays(ctx: BookingContext, t: Dictionary, locale: Locale): BookingDay[] {
  const ar = locale === "ar";
  return ctx.days.map((d) => {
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
}

/** The workshop's faculties as the booking form shows them. */
export function toFacultyOptions(ctx: BookingContext, locale: Locale): FacultyOption[] {
  const ar = locale === "ar";
  return ctx.faculties.map((f) => {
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
}
