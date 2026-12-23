import type { Locale } from "./constants";
import { formatClockTime } from "./format";

/** Bilingual pickup point fields needed for display (client-safe). */
export interface PickupPointLabel {
  name_en: string;
  name_ar: string;
  details_en: string | null;
  details_ar: string | null;
  pickup_time: string | null;
  /** Map position set by an admin in Buses (null = not on the map yet). */
  latitude?: number | null;
  longitude?: number | null;
}

export function pointName(p: Pick<PickupPointLabel, "name_en" | "name_ar">, locale: Locale): string {
  return locale === "ar" ? p.name_ar : p.name_en;
}

export function pointDetails(p: PickupPointLabel, locale: Locale): string | null {
  return (locale === "ar" ? p.details_ar : p.details_en) || null;
}

/** Google Maps link to the pickup point, or null when it isn't on the map. */
export function pointMapUrl(p: Pick<PickupPointLabel, "latitude" | "longitude">): string | null {
  if (p.latitude == null || p.longitude == null) return null;
  return `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`;
}

/** "Nasr City · 7:30 am" — name plus pickup time when one is set. */
export function pointSummary(p: PickupPointLabel, locale: Locale): string {
  const time = formatClockTime(p.pickup_time, locale);
  return time ? `${pointName(p, locale)} · ${time}` : pointName(p, locale);
}

/**
 * Students can change their transport answer while their ticket is active
 * and before check-in opens / the event starts (mirrors set_transport_choice).
 */
export function isTransportLocked(
  event: { checkin_opens_at: string | null; starts_at: string | null },
  ticketStatus: string,
  now = new Date(),
): boolean {
  if (ticketStatus !== "active") return true;
  const passed = (iso: string | null) => iso !== null && Date.parse(iso) <= now.getTime();
  return passed(event.checkin_opens_at) || passed(event.starts_at);
}

/** Text for the ticket: "Nasr City · 7:30 am", "Own transport", or null when never asked. */
export function ticketTransportText(
  needsTransport: boolean | null,
  point: PickupPointLabel | null,
  locale: Locale,
  ownTransportLabel: string,
): string | null {
  if (needsTransport === null) return null;
  if (needsTransport && point) return pointSummary(point, locale);
  return needsTransport ? null : ownTransportLabel;
}
