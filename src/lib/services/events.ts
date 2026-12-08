import "server-only";
import { cache } from "react";
import { fallbackEvent } from "@/content/site";
import { isBackendConfigured, serverEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";

export interface EventRow {
  id: string;
  slug: string;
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
}

const EVENT_COLUMNS =
  "id, slug, title_en, title_ar, description_en, description_ar, starts_at, ends_at, time_confirmed, venue_name_en, venue_name_ar, venue_address_en, venue_address_ar, map_url, capacity, registration_open, registration_opens_at, registration_closes_at, checkin_opens_at, checkin_closes_at, contact_email, contact_phone";

/** The configured (EVENT_SLUG) published event, or null if unavailable. */
export const getCurrentEvent = cache(async (): Promise<EventRow | null> => {
  if (!isBackendConfigured()) return null;
  const { data, error } = await adminClient()
    .from("events")
    .select(EVENT_COLUMNS)
    .eq("slug", serverEnv().EVENT_SLUG)
    .eq("is_published", true)
    .maybeSingle();
  if (error) {
    log.error("events.load_failed", { error: error.message });
    return null;
  }
  return (data as EventRow | null) ?? null;
});

export const getEventStats = cache(async (eventId: string): Promise<EventStats | null> => {
  const { data, error } = await adminClient().rpc("event_stats", { p_event_id: eventId });
  if (error) {
    log.error("events.stats_failed", { error: error.message });
    return null;
  }
  return data as EventStats;
});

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
}

export const getPublicEvent = cache(async (): Promise<PublicEvent> => {
  const event = await getCurrentEvent();
  if (!event) {
    return { configured: false, event: null, display: fallbackEvent, registration: { kind: "unavailable" } };
  }
  const stats = await getEventStats(event.id);
  return {
    configured: true,
    event,
    display: event,
    registration: computeRegistrationState(event, stats ? stats.remaining : null),
  };
});
