/**
 * Rules for the public "students are going" counter (shared by the server
 * loader, the API route, the client component and the unit tests).
 *
 * The count is the people already confirmed outside the website (booked
 * through schools and partners before online booking opened) plus every seat
 * booked on the website. It only ever goes up as real bookings come in.
 */

/** Attendees confirmed outside the website, counted before any online booking. */
export const OFFLINE_ATTENDEES = 450;

/** How often an open page asks for the latest count. */
export const ATTENDEE_POLL_MS = 30_000;

export interface SeatCounts {
  active?: number;
  checked_in?: number;
  pending_payment?: number;
}

/** Seats booked on the website: the same seats that count against capacity. */
export function seatsTaken(stats: SeatCounts): number {
  const n = (v: number | undefined) => (Number.isFinite(v) && (v as number) > 0 ? Math.floor(v as number) : 0);
  return n(stats.active) + n(stats.checked_in) + n(stats.pending_payment);
}

/** The number shown to visitors. */
export function attendeeCount(taken: number): number {
  return OFFLINE_ATTENDEES + Math.max(0, Math.floor(Number.isFinite(taken) ? taken : 0));
}

/** Seats left once the offline attendees' seats are counted as taken. */
export function remainingAfterOffline(remaining: number): number {
  return Math.max(0, Math.floor(Number.isFinite(remaining) ? remaining : 0) - OFFLINE_ATTENDEES);
}
