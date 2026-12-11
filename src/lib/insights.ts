import { EVENT_TIME_ZONE, SCHOOL_YEARS, type Governorate, type SchoolYear, type TicketStatus } from "./constants";

/**
 * Pure aggregation for the admin overview. Kept free of server/database
 * imports so it can be unit-tested and rendered from fixtures.
 */

export interface InsightRow {
  registration_id: string;
  full_name: string;
  school_name: string;
  school_year: SchoolYear;
  governorate: Governorate | string;
  ticket_status: TicketStatus;
  registered_at: string;
  checked_in_at: string | null;
}

export interface DayCount {
  /** Cairo calendar day, YYYY-MM-DD. */
  day: string;
  count: number;
}

export interface RecentItem {
  registration_id: string;
  full_name: string;
  school_name: string;
  at: string;
  status: TicketStatus;
}

export interface DashboardInsights {
  daily: DayCount[];
  today: number;
  last7: number;
  prev7: number;
  byYear: { key: SchoolYear; count: number }[];
  topGovernorates: { key: string; count: number }[];
  otherGovernorates: number;
  recentRegistrations: RecentItem[];
  recentCheckins: RecentItem[];
  checkinsLastHour: number;
  lastCheckinAt: string | null;
}

const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: EVENT_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** YYYY-MM-DD of an instant in Cairo. */
export function cairoDay(d: Date | string): string {
  return dayFormatter.format(typeof d === "string" ? new Date(d) : d);
}

/** Adds whole days to a YYYY-MM-DD string (calendar arithmetic, DST-safe). */
export function shiftDay(day: string, delta: number): string {
  const [y, m, d] = day.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + delta));
  return t.toISOString().slice(0, 10);
}

const isConfirmed = (s: TicketStatus) => s === "active" || s === "checked_in";

export function buildInsights(rows: InsightRow[], now = new Date(), days = 14, topN = 6): DashboardInsights {
  const today = cairoDay(now);
  const first = shiftDay(today, -(days - 1));
  const byDay = new Map<string, number>();
  let last7 = 0;
  let prev7 = 0;
  const weekStart = shiftDay(today, -6);
  const prevStart = shiftDay(today, -13);

  const years = new Map<SchoolYear, number>(SCHOOL_YEARS.map((y) => [y, 0]));
  const govs = new Map<string, number>();
  let checkinsLastHour = 0;
  let lastCheckinAt: string | null = null;
  const hourAgo = now.getTime() - 60 * 60 * 1000;

  for (const r of rows) {
    // Registrations over time count every sign-up, including later cancellations,
    // so the trend shows demand rather than current seat usage.
    const day = cairoDay(r.registered_at);
    if (day >= first && day <= today) byDay.set(day, (byDay.get(day) ?? 0) + 1);
    if (day >= weekStart && day <= today) last7++;
    else if (day >= prevStart && day < weekStart) prev7++;

    if (isConfirmed(r.ticket_status)) {
      years.set(r.school_year, (years.get(r.school_year) ?? 0) + 1);
      govs.set(r.governorate, (govs.get(r.governorate) ?? 0) + 1);
    }
    if (r.checked_in_at) {
      const t = new Date(r.checked_in_at).getTime();
      if (t >= hourAgo && t <= now.getTime()) checkinsLastHour++;
      if (!lastCheckinAt || t > new Date(lastCheckinAt).getTime()) lastCheckinAt = r.checked_in_at;
    }
  }

  const daily: DayCount[] = [];
  for (let i = 0; i < days; i++) {
    const day = shiftDay(first, i);
    daily.push({ day, count: byDay.get(day) ?? 0 });
  }

  const govSorted = [...govs.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const topGovernorates = govSorted.slice(0, topN).map(([key, count]) => ({ key, count }));
  const otherGovernorates = govSorted.slice(topN).reduce((s, [, c]) => s + c, 0);

  const toItem = (r: InsightRow, at: string): RecentItem => ({
    registration_id: r.registration_id,
    full_name: r.full_name,
    school_name: r.school_name,
    at,
    status: r.ticket_status,
  });
  const recentRegistrations = [...rows]
    .sort((a, b) => b.registered_at.localeCompare(a.registered_at))
    .slice(0, 6)
    .map((r) => toItem(r, r.registered_at));
  const recentCheckins = rows
    .filter((r) => r.checked_in_at)
    .sort((a, b) => new Date(b.checked_in_at!).getTime() - new Date(a.checked_in_at!).getTime())
    .slice(0, 6)
    .map((r) => toItem(r, r.checked_in_at!));

  return {
    daily,
    today: byDay.get(today) ?? 0,
    last7,
    prev7,
    byYear: SCHOOL_YEARS.map((key) => ({ key, count: years.get(key) ?? 0 })),
    topGovernorates,
    otherGovernorates,
    recentRegistrations,
    recentCheckins,
    checkinsLastHour,
    lastCheckinAt,
  };
}

export type CountdownState =
  | { kind: "unscheduled" }
  | { kind: "days"; days: number }
  | { kind: "today" }
  | { kind: "live" }
  | { kind: "ended" };

/** Where the event is relative to now, counted in Cairo calendar days. */
export function eventCountdown(startsAt: string | null, endsAt: string | null, now = new Date()): CountdownState {
  if (!startsAt) return { kind: "unscheduled" };
  const start = new Date(startsAt);
  const end = endsAt ? new Date(endsAt) : null;
  if (end && now >= end) return { kind: "ended" };
  if (now >= start) {
    // Without an end time, treat the event as over after its start day.
    if (!end && cairoDay(now) > cairoDay(start)) return { kind: "ended" };
    return { kind: "live" };
  }
  const today = cairoDay(now);
  const startDay = cairoDay(start);
  if (today === startDay) return { kind: "today" };
  const [a, b] = [today, startDay].map((d) => {
    const [y, m, dd] = d.split("-").map(Number);
    return Date.UTC(y, m - 1, dd);
  });
  return { kind: "days", days: Math.round((b - a) / 86_400_000) };
}
