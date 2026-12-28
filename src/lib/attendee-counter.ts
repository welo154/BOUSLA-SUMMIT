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
 * Workshop seats reserved outside the website (through schools and partners),
 * confirmed by the organisers on 28 Dec 2026, when the website had no workshop
 * bookings yet. Every website booking counts on top.
 */
export const OFFLINE_WORKSHOP_RESERVATIONS = 518;

/** All workshop seats, offline and website together. */
export const WORKSHOP_TOTAL_SEATS = 1500;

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

/** Summit seats left once the offline attendees are counted as taken. */
export function remainingAfterOffline(remaining: number): number {
  return Math.max(0, Math.floor(Number.isFinite(remaining) ? remaining : 0) - OFFLINE_ATTENDEES);
}

/** The public workshop counter: reserved + remaining always add up to capacity. */
export interface WorkshopSeats {
  reserved: number;
  remaining: number;
  capacity: number;
}

/**
 * `taken` and `dbRemaining` are the website's own numbers. The capacity saved
 * in /admin/settings limits website bookings, so seats left are whichever is
 * smaller: what the total leaves after the offline seats, or what the website
 * may still sell. Null when the numbers are unusable (the page hides the counter).
 */
export function workshopSeats(
  taken: number,
  dbRemaining: number,
  offline: number = OFFLINE_WORKSHOP_RESERVATIONS,
  total: number = WORKSHOP_TOTAL_SEATS,
): WorkshopSeats | null {
  if (!Number.isFinite(taken) || !Number.isFinite(dbRemaining)) return null;
  const reserved = offline + Math.max(0, Math.floor(taken));
  const remaining = Math.max(0, Math.min(Math.floor(dbRemaining), total - reserved));
  return { reserved, remaining, capacity: reserved + remaining };
}
