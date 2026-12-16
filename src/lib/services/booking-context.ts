import "server-only";
import type { Day } from "@/lib/constants";
import type { DaySelection, TicketPackage } from "@/lib/pricing";
import type { BookingOptions } from "@/lib/validation";
import { getHeldDays, heldSelection, listFaculties, listPackages, type Faculty, type HeldDay } from "./booking";
import { computeRegistrationState, getEventDays, getPublicRemaining, type EventRow, type RegistrationState } from "./events";
import { getPointSeats, listTransportPoints, seatsLeft, type TransportPoint } from "./transport";

export interface DayContext {
  day: Day;
  event: EventRow;
  state: RegistrationState;
  points: (TransportPoint & { seatsLeft: number | null })[];
  /** The student already holds this day (paid, free, or waiting for payment). */
  held: HeldDay | null;
  /** Can be added in this booking. */
  bookable: boolean;
}

export interface BookingContext {
  days: DayContext[];
  faculties: Faculty[];
  packages: TicketPackage[];
  held: HeldDay[];
  heldSelection: DaySelection;
  options: BookingOptions;
  events: Record<Day, EventRow | null>;
}

/** Everything the booking form and the booking action need, for one student. */
export async function getBookingContext(userId: string | null): Promise<BookingContext> {
  const events = await getEventDays();
  const [held, packages, faculties] = await Promise.all([
    userId ? getHeldDays(userId, events) : Promise.resolve([]),
    listPackages(),
    events.workshop ? listFaculties(events.workshop.id) : Promise.resolve([]),
  ]);

  const days: DayContext[] = [];
  for (const day of ["workshop", "summit"] as const) {
    const event = events[day];
    if (!event) continue;
    const [remaining, list, taken] = await Promise.all([
      getPublicRemaining(event.id),
      listTransportPoints(event.id),
      getPointSeats(event.id),
    ]);
    const points = list.map((p) => ({ ...p, seatsLeft: seatsLeft(p, taken) }));
    const state = computeRegistrationState(event, remaining);
    // A registration cancelled because its payment expired doesn't count.
    const h = held.find((x) => x.day === day && x.status !== "cancelled" && x.status !== "revoked") ?? null;
    days.push({ day, event, state, points, held: h, bookable: state.kind === "open" && !h });
  }

  const open = (d: Day) => days.some((x) => x.day === d && x.bookable);
  const pointsFor = (d: Day) => days.find((x) => x.day === d)?.points.length ?? 0;
  return {
    days,
    faculties,
    packages,
    held,
    heldSelection: heldSelection(held),
    events,
    options: {
      summitOpen: open("summit"),
      workshopOpen: open("workshop"),
      summitTransport: pointsFor("summit") > 0,
      workshopTransport: pointsFor("workshop") > 0,
      faculties: faculties.length > 0,
    },
  };
}
