import "server-only";
import { DAYS, type Day } from "@/lib/constants";
import { getEventDays, type EventRow } from "./events";

export interface AdminDay {
  day: Day;
  event: EventRow;
  /** Days that exist (have an event row), in calendar order. */
  available: Day[];
}

/**
 * Which day an admin page is showing, from `?day=`. Defaults to the summit
 * (the original event), else the workshop. Null when no event is set up.
 */
export async function resolveAdminDay(raw: unknown): Promise<AdminDay | null> {
  const events = await getEventDays();
  const available = DAYS.filter((d) => events[d]);
  if (available.length === 0) return null;
  const wanted = typeof raw === "string" && (DAYS as readonly string[]).includes(raw) ? (raw as Day) : null;
  const day = wanted && events[wanted] ? wanted : events.summit ? "summit" : available[0];
  return { day, event: events[day]!, available };
}
