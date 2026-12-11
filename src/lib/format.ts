import { EVENT_TIME_ZONE, type Locale } from "./constants";

const intlLocale = (locale: Locale) => (locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB");

export function formatEventDate(iso: string | null, locale: Locale, timeConfirmed: boolean): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  const date = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: EVENT_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
  if (!timeConfirmed) return date;
  const time = new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: EVENT_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(d);
  return `${date} · ${time}`;
}

export function formatEventTime(iso: string | null, locale: Locale): string | null {
  if (!iso) return null;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: EVENT_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

/** "2:00 PM – 10:00 PM" (Cairo), or just the start when there's no end. */
export function formatEventTimeRange(startIso: string | null, endIso: string | null, locale: Locale): string | null {
  const start = formatEventTime(startIso, locale);
  if (!start) return null;
  const end = formatEventTime(endIso, locale);
  return end ? `${start} – ${end}` : start;
}

/** Long weekday + date in Cairo, e.g. "Saturday, 30 January 2027". */
export function formatLongDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: EVENT_TIME_ZONE,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(iso));
}

export function formatDateTime(iso: string | null, locale: Locale): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: EVENT_TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(iso));
}

/** Converts an ISO instant into the value for <input type="datetime-local"> in Cairo time. */
export function toCairoLocalInput(iso: string | null): string {
  if (!iso) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: EVENT_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Interprets a datetime-local value as Cairo wall-clock time and returns ISO (UTC). */
export function fromCairoLocalInput(value: string): string | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Find Cairo's offset at that instant (handles DST) by formatting back.
  const offsetAt = (ts: number) => {
    const local = toCairoLocalInput(new Date(ts).toISOString());
    const [, ly, lmo, ld, lh, lmi] = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)!.map(Number);
    return Date.UTC(ly, lmo - 1, ld, lh, lmi) - ts;
  };
  let ts = asUtc - offsetAt(asUtc);
  ts = asUtc - offsetAt(ts);
  return new Date(ts).toISOString();
}

/** Whole days from now until the event day (Cairo), or null if past/unknown. */
export function daysUntil(iso: string | null, now = new Date()): number | null {
  if (!iso) return null;
  const day = (d: Date) => toCairoLocalInput(d.toISOString()).slice(0, 10);
  const diff = Date.parse(`${day(new Date(iso))}T00:00:00Z`) - Date.parse(`${day(now)}T00:00:00Z`);
  const days = Math.round(diff / 86_400_000);
  return days >= 0 ? days : null;
}

/** Formats a "HH:MM[:SS]" wall-clock time (e.g. a pickup time) for display. */
export function formatClockTime(time: string | null, locale: Locale): string | null {
  const m = time ? /^([01][0-9]|2[0-3]):([0-5][0-9])/.exec(time) : null;
  if (!m) return null;
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "UTC",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(Date.UTC(2000, 0, 1, Number(m[1]), Number(m[2]))));
}

/** "HH:MM:SS" → "HH:MM" for <input type="time">. */
export function toTimeInput(time: string | null): string {
  return time ? time.slice(0, 5) : "";
}

/** "11 Dec" for a YYYY-MM-DD calendar day (no time-zone shift). */
export function formatShortDay(day: string, locale: Locale, withWeekday = false): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(withWeekday ? { weekday: "short" as const } : {}),
  }).format(new Date(Date.UTC(y, m - 1, d, 12)));
}
