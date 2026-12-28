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

/**
 * Workshop seats reserved outside the website (through schools and partners).
 * They count as reserved and come off the seats left, exactly like the
 * summit's offline attendees. Only set this to a number the organisers have
 * confirmed: visitors decide based on it.
 */
export const OFFLINE_WORKSHOP_RESERVATIONS = 0;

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

/** Seats left once the seats confirmed offline are counted as taken. */
export function remainingAfterOffline(remaining: number, offline: number = OFFLINE_ATTENDEES): number {
  return Math.max(0, Math.floor(Number.isFinite(remaining) ? remaining : 0) - offline);
}

/** The public workshop counter: reserved + remaining always add up to capacity. */
export interface WorkshopSeats {
  reserved: number;
  remaining: number;
  capacity: number;
}

/** Null when there is no capacity to count against (the page then hides the counter). */
export function workshopSeats(
  taken: number,
  capacity: number,
  offline: number = OFFLINE_WORKSHOP_RESERVATIONS,
): WorkshopSeats | null {
  if (!Number.isFinite(taken) || !Number.isFinite(capacity) || capacity <= 0) return null;
  const reserved = Math.min(capacity, Math.max(0, Math.floor(taken)) + offline);
  return { reserved, remaining: capacity - reserved, capacity };
}
