import "server-only";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { fallbackEvent } from "@/content/site";
import {
  OFFLINE_WORKSHOP_RESERVATIONS,
  attendeeCount,
  remainingAfterOffline,
  seatsTaken,
  workshopSeats,
  type WorkshopSeats,
} from "@/lib/attendee-counter";
import { isBackendConfigured, serverEnv } from "@/lib/env";
import { log } from "@/lib/log";
import type { Day } from "@/lib/constants";
import { adminClient } from "@/lib/supabase/admin";

export interface EventRow {
  id: string;
  slug: string;
  kind: Day;
  title_en: string;
  title_ar: string;
  description_en: string;
  description_ar: string;
  starts_at: string | null;
  ends_at: string | null;
  time_confirmed: boolean;
  venue_name_en: string | null;
  venue_name_ar: string | null;
  venue_address_en: string | null;
  venue_address_ar: string | null;
  map_url: string | null;
  capacity: number;
  registration_open: boolean;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  checkin_opens_at: string | null;
  checkin_closes_at: string | null;
  contact_email: string | null;
  contact_phone: string | null;
}

export interface EventStats {
  registrations: number;
  active: number;
  checked_in: number;
  cancelled: number;
  revoked: number;
  capacity: number;
  remaining: number;
  email_failed: number;
  pending_payment?: number;
  /** Seats held by parents (15 Dec upgrade). */
  parents?: number;
}

const EVENT_COLUMNS =
  "id, slug, kind, title_en, title_ar, description_en, description_ar, starts_at, ends_at, time_confirmed, venue_name_en, venue_name_ar, venue_address_en, venue_address_ar, map_url, capacity, registration_open, registration_opens_at, registration_closes_at, checkin_opens_at, checkin_closes_at, contact_email, contact_phone";

/** Cache tags for the shared event data (see updateTag calls in admin actions). */
export const EVENT_CACHE_TAG = "event";
export const EVENT_STATS_CACHE_TAG = "event-stats";

// The event row is read on almost every page but changes only when an
// organiser saves settings, so it is cached across requests (and expired
// immediately by updateTag on save). This saves a database round trip on
// every page view.
const loadCurrentEvent = unstable_cache(
  async (slug: string): Promise<EventRow | null> => {
    const query = async (columns: string) =>
      (await adminClient().from("events").select(columns).eq("slug", slug).eq("is_published", true).maybeSingle()) as {
        data: Record<string, unknown> | null;
        error: { code?: string; message: string } | null;
      };
    let { data, error } = await query(EVENT_COLUMNS);
    // Database not upgraded yet (no `kind` column): keep the summit working.
    if (error && (error.code === "42703" || /kind/.test(error.message))) {
      ({ data, error } = await query(EVENT_COLUMNS.replace("kind, ", "")));
      if (data) data = { ...data, kind: slug === serverEnv().WORKSHOP_EVENT_SLUG ? "workshop" : "summit" };
    }
    // Throwing keeps a transient failure out of the cache.
    if (error) throw new Error(error.message);
    return (data as unknown as EventRow | null) ?? null;
  },
  ["current-event"],
  { tags: [EVENT_CACHE_TAG], revalidate: 60 },
);

/** The configured (EVENT_SLUG) published event, or null if unavailable. */
export const getCurrentEvent = cache(async (): Promise<EventRow | null> => {
  if (!isBackendConfigured()) return null;
  try {
    return await loadCurrentEvent(serverEnv().EVENT_SLUG);
  } catch (e) {
    log.error("events.load_failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
});

/** The workshop day (WORKSHOP_EVENT_SLUG), or null if not set up / not migrated. */
export const getWorkshopEvent = cache(async (): Promise<EventRow | null> => {
  if (!isBackendConfigured()) return null;
  try {
    return await loadCurrentEvent(serverEnv().WORKSHOP_EVENT_SLUG);
  } catch (e) {
    log.error("events.workshop_load_failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
});

/** Both days (either may be null). */
export const getEventDays = cache(async (): Promise<Record<Day, EventRow | null>> => {
  const [summit, workshop] = await Promise.all([getCurrentEvent(), getWorkshopEvent()]);
  return { summit, workshop };
});

export async function getEventForDay(day: Day): Promise<EventRow | null> {
  return day === "workshop" ? getWorkshopEvent() : getCurrentEvent();
}

export const getEventStats = cache(async (eventId: string): Promise<EventStats | null> => {
  const { data, error } = await adminClient().rpc("event_stats", { p_event_id: eventId });
  if (error) {
    log.error("events.stats_failed", { error: error.message });
    return null;
  }
  return data as EventStats;
});

// Seat counts for the public pages only: the "register" / "sold out" button,
// the reminder and the live attendee counter. Cached for a few seconds so a
// busy landing page doesn't run the stats query on every view; the
// register_for_event function enforces capacity itself, and admin pages keep
// using the uncached getEventStats.
const loadPublicSeats = unstable_cache(
  async (eventId: string): Promise<{ remaining: number; taken: number; capacity: number }> => {
    const { data, error } = await adminClient().rpc("event_stats", { p_event_id: eventId });
    if (error) throw new Error(error.message);
    const stats = data as EventStats;
    return { remaining: stats.remaining, taken: seatsTaken(stats), capacity: stats.capacity };
  },
  ["event-public-seats-v2"],
  { tags: [EVENT_STATS_CACHE_TAG], revalidate: 15 },
);

/**
 * Seats left as the public sees them. On the summit day the people confirmed
 * offline (OFFLINE_ATTENDEES) hold seats too, so they are taken off here: with
 * 1,000 seats and nobody booked online yet, visitors see 550 left, and the
 * booking form treats the day as sold out once those 550 are gone. Workshop
 * seats reserved offline (OFFLINE_WORKSHOP_RESERVATIONS) work the same way.
 */
export async function getPublicRemaining(eventId: string): Promise<number | null> {
  try {
    const [{ remaining }, { summit, workshop }] = await Promise.all([loadPublicSeats(eventId), getEventDays()]);
    if (summit?.id === eventId) return remainingAfterOffline(remaining);
    if (workshop?.id === eventId) return remainingAfterOffline(remaining, OFFLINE_WORKSHOP_RESERVATIONS);
    return remaining;
  } catch (e) {
    log.error("events.stats_failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/**
 * The public attendee counter: people confirmed offline plus seats booked on
 * the website for the summit. Null when the count can't be loaded, so the
 * page hides the counter instead of showing a made-up number.
 */
export async function getPublicAttendeeCount(): Promise<number | null> {
  // Development-only preview without a backend, e.g. DEV_ATTENDEES_PREVIEW=23
  // (seats booked online). Ignored in production.
  const preview = process.env.NODE_ENV !== "production" ? process.env.DEV_ATTENDEES_PREVIEW : undefined;
  if (preview) return attendeeCount(Number(preview));
  const event = await getCurrentEvent();
  if (!event) return null;
  try {
    return attendeeCount((await loadPublicSeats(event.id)).taken);
  } catch (e) {
    log.error("events.stats_failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

/**
 * The public workshop counter (reserved / left / capacity). Capacity is the
 * workshop's own, saved in /admin/settings. Null when it can't be loaded, so
 * pages hide the counter instead of showing made-up numbers.
 */
export async function getPublicWorkshopSeats(): Promise<WorkshopSeats | null> {
  // Development-only preview without a backend, e.g. DEV_WORKSHOP_PREVIEW=40/300
  // (seats booked online/capacity). Ignored in production.
  const preview = process.env.NODE_ENV !== "production" ? process.env.DEV_WORKSHOP_PREVIEW : undefined;
  if (preview) {
    const [taken, capacity] = preview.split("/").map(Number);
    return workshopSeats(taken, capacity);
  }
  const event = await getWorkshopEvent();
  if (!event) return null;
  try {
    const { taken, capacity } = await loadPublicSeats(event.id);
    return workshopSeats(taken, capacity);
  } catch (e) {
    log.error("events.stats_failed", { error: e instanceof Error ? e.message : String(e) });
    return null;
  }
}

export type RegistrationState =
  | { kind: "open" }
  | { kind: "not_yet"; opensAt: string }
  | { kind: "closed" }
  | { kind: "sold_out" }
  | { kind: "unavailable" };

export function computeRegistrationState(
  event: Pick<EventRow, "registration_open" | "registration_opens_at" | "registration_closes_at"> | null,
  remaining: number | null,
  now = new Date(),
): RegistrationState {
  if (!event) return { kind: "unavailable" };
  if (!event.registration_open) return { kind: "closed" };
  if (event.registration_opens_at && now < new Date(event.registration_opens_at)) {
    return { kind: "not_yet", opensAt: event.registration_opens_at };
  }
  if (event.registration_closes_at && now >= new Date(event.registration_closes_at)) return { kind: "closed" };
  if (remaining !== null && remaining <= 0) return { kind: "sold_out" };
  return { kind: "open" };
}

/** One state for "can I book anything?": open beats not-yet beats the summit's own state. */
export function combineRegistrationStates(summit: RegistrationState, workshop: RegistrationState | null): RegistrationState {
  if (!workshop) return summit;
  if (summit.kind === "open" || workshop.kind === "open") return { kind: "open" };
  if (summit.kind === "not_yet" && workshop.kind === "not_yet")
    return Date.parse(summit.opensAt) <= Date.parse(workshop.opensAt) ? summit : workshop;
  if (summit.kind === "not_yet") return summit;
  if (workshop.kind === "not_yet") return workshop;
  if (summit.kind === "sold_out" && workshop.kind === "sold_out") return summit;
  return summit.kind === "unavailable" ? workshop : summit;
}

/**
 * Workshop tickets are the priority: pages lead with them until the workshop
 * day is sold out, closed or not open yet, then fall back to general wording.
 * ("unavailable" = no backend; the register page explains that itself.)
 */
export function workshopLeads(workshop: RegistrationState): boolean {
  return workshop.kind === "open" || workshop.kind === "unavailable";
}

/** Public view model: real event if configured, otherwise the documented fallback. */
export interface PublicEvent {
  configured: boolean;
  event: EventRow | null;
  display: Pick<
    EventRow,
    | "title_en"
    | "title_ar"
    | "starts_at"
    | "ends_at"
    | "time_confirmed"
    | "venue_name_en"
    | "venue_name_ar"
    | "venue_address_en"
    | "venue_address_ar"
    | "map_url"
    | "contact_email"
    | "contact_phone"
  >;
  registration: RegistrationState;
  /** The workshop day on its own (for the landing page's workshop section). */
  workshop: { event: EventRow | null; registration: RegistrationState };
}

export const getPublicEvent = cache(async (): Promise<PublicEvent> => {
  const event = await getCurrentEvent();
  if (!event) {
    return {
      configured: false,
      event: null,
      display: fallbackEvent,
      registration: { kind: "unavailable" },
      workshop: { event: null, registration: { kind: "unavailable" } },
    };
  }
  const workshop = await getWorkshopEvent();
  const [remaining, workshopRemaining] = await Promise.all([
    getPublicRemaining(event.id),
    workshop ? getPublicRemaining(workshop.id) : Promise.resolve(null),
  ]);
  const summitState = computeRegistrationState(event, remaining);
  const workshopState = workshop ? computeRegistrationState(workshop, workshopRemaining) : null;
  return {
    configured: true,
    event,
    display: event,
    // Booking is open when either day can be booked.
    registration: combineRegistrationStates(summitState, workshopState),
    workshop: { event: workshop, registration: workshopState ?? { kind: "unavailable" } },
  };
});
