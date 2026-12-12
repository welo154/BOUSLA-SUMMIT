import type { Day } from "./constants";

/** One row of the price list (public.ticket_packages). */
export interface TicketPackage {
  code: string;
  includes_summit: boolean;
  summit_bus: boolean;
  includes_workshop: boolean;
  workshop_bus: boolean;
  price_egp: number;
}

/** Which days (and buses) a student books or already holds. */
export interface DaySelection {
  summit: boolean;
  summitBus: boolean;
  workshop: boolean;
  workshopBus: boolean;
}

export const NOTHING: DaySelection = { summit: false, summitBus: false, workshop: false, workshopBus: false };

/** Display order of the price list in admin. */
export const PACKAGE_ORDER = [
  "summit",
  "summit_bus",
  "workshop",
  "workshop_bus",
  "both",
  "both_summit_bus",
  "both_workshop_bus",
  "both_buses",
] as const;

/** Price of a combination, or null when it isn't sold. Mirrors private.package_price. */
export function packagePrice(packages: TicketPackage[], s: DaySelection): number | null {
  if (!s.summit && !s.workshop) return 0;
  const row = packages.find(
    (p) =>
      p.includes_summit === s.summit &&
      p.summit_bus === (s.summit && s.summitBus) &&
      p.includes_workshop === s.workshop &&
      p.workshop_bus === (s.workshop && s.workshopBus),
  );
  return row ? row.price_egp : null;
}

/**
 * What a booking costs: the combined package minus what the student already
 * holds (mirrors book_tickets). Null when a combination isn't sold.
 */
export function bookingPrice(packages: TicketPackage[], want: DaySelection, held: DaySelection = NOTHING): number | null {
  const combined: DaySelection = {
    summit: held.summit || want.summit,
    summitBus: want.summit ? want.summitBus : held.summitBus,
    workshop: held.workshop || want.workshop,
    workshopBus: want.workshop ? want.workshopBus : held.workshopBus,
  };
  const next = packagePrice(packages, combined);
  const before = packagePrice(packages, held);
  if (next === null || before === null) return null;
  return Math.max(next - before, 0);
}

/** Savings of booking both days together versus separately (for the UI). */
export function bundleSaving(packages: TicketPackage[], s: DaySelection): number {
  if (!s.summit || !s.workshop) return 0;
  const both = packagePrice(packages, s);
  const a = packagePrice(packages, { ...NOTHING, summit: true, summitBus: s.summitBus });
  const b = packagePrice(packages, { ...NOTHING, workshop: true, workshopBus: s.workshopBus });
  if (both === null || a === null || b === null) return 0;
  return Math.max(a + b - both, 0);
}

/** Price of one day on its own (with or without the bus). */
export function dayPrice(packages: TicketPackage[], day: Day, bus: boolean): number | null {
  return packagePrice(packages, day === "summit" ? { ...NOTHING, summit: true, summitBus: bus } : { ...NOTHING, workshop: true, workshopBus: bus });
}

export function formatEgp(amount: number, locale: "en" | "ar"): string {
  const n = new Intl.NumberFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB").format(amount);
  return locale === "ar" ? `${n} جنيه` : `EGP ${n}`;
}
