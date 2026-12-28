/**
 * Pure rules for the "register now" reminder (shared by the server loader,
 * the client component and the unit tests).
 *
 * The reminder only ever shows real numbers from the database. It never
 * invents scarcity: when the seat count is unknown it falls back to a plain
 * "places are limited" line.
 */
import type { Day } from "@/lib/constants";
import type { RegistrationState } from "@/lib/services/events";

/** localStorage key holding the time (ms) the visitor last dismissed the reminder. */
export const NUDGE_DISMISS_KEY = "bousla:workshop-nudge:dismissed-at";
/** How long a dismissal is remembered. */
export const NUDGE_SNOOZE_MS = 3 * 24 * 60 * 60 * 1000;
/** Show after this much scrolling (fraction of the viewport height)… */
export const NUDGE_SCROLL_FRACTION = 0.6;
/** …or after this long on the page, whichever comes first. */
export const NUDGE_DELAY_MS = 9000;

/**
 * Pages where the reminder would be noise or in the way: the registration and
 * sign-in flows themselves, the student's own ticket, organiser areas and
 * development harness pages.
 */
const HIDDEN_PREFIXES = ["/register", "/sign-in", "/admin", "/admin-login", "/auth", "/dashboard", "/staff", "/dev"];

export function isNudgeHiddenPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return HIDDEN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/** True while a previous dismissal is still within the snooze window. */
export function isNudgeSnoozed(dismissedAt: string | number | null | undefined, now = Date.now()): boolean {
  if (dismissedAt === null || dismissedAt === undefined || dismissedAt === "") return false;
  const at = typeof dismissedAt === "number" ? dismissedAt : Number(dismissedAt);
  if (!Number.isFinite(at) || at > now) return false; // corrupt or future value: ignore it
  return now - at < NUDGE_SNOOZE_MS;
}

export interface NudgeSeats {
  remaining: number;
  capacity: number;
}

export interface NudgeData {
  /** Which day the reminder sells: the workshop first, the summit once it can't be booked. */
  day: Day;
  /** Real seat counts, or null when they could not be loaded. */
  seats: NudgeSeats | null;
}

/** "Few seats" once fewer than 20 seats or 10% of capacity remain. */
export function isFewSeats(seats: NudgeSeats): boolean {
  return seats.remaining <= Math.max(20, Math.ceil(seats.capacity * 0.1));
}

/** Share of capacity already taken, 0–100, for the progress bar. */
export function takenPercent(seats: NudgeSeats): number {
  if (seats.capacity <= 0) return 100;
  const taken = Math.min(seats.capacity, Math.max(0, seats.capacity - seats.remaining));
  return Math.round((taken / seats.capacity) * 100);
}

/**
 * Whether to offer the reminder at all, from server-side facts. Returns null
 * when registration isn't open (closed, not yet, sold out, no backend) or the
 * viewer already holds a ticket or is an organiser.
 */
export function decideNudge(input: {
  day: Day;
  registration: RegistrationState;
  stats: { remaining: number; capacity: number } | null;
  viewer: { hasTicket: boolean; isStaff: boolean } | null;
}): NudgeData | null {
  if (input.registration.kind !== "open") return null;
  if (input.viewer?.hasTicket || input.viewer?.isStaff) return null;
  const s = input.stats;
  const seats =
    s && Number.isFinite(s.remaining) && Number.isFinite(s.capacity) && s.capacity > 0 && s.remaining > 0
      ? { remaining: Math.min(s.remaining, s.capacity), capacity: s.capacity }
      : null;
  return { day: input.day, seats };
}
