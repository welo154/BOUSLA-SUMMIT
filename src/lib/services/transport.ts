import "server-only";
import { cache } from "react";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import type { TransportPointInput } from "@/lib/validation";

export interface TransportPoint {
  id: string;
  name_en: string;
  name_ar: string;
  details_en: string | null;
  details_ar: string | null;
  /** "HH:MM:SS" Cairo wall clock, or null. */
  pickup_time: string | null;
  sort_order: number;
  is_active: boolean;
  /** Seats at this point; null = no limit (or before the 15 Dec upgrade). */
  seat_limit: number | null;
  /** Map position (bus tracking upgrade, 13 Dec); null = not set. */
  latitude: number | null;
  longitude: number | null;
}

export interface TransportSummary {
  needs_transport: number;
  own_transport: number;
  unanswered: number;
  /** Riders (active + checked-in tickets) per pickup point id. */
  points: Record<string, number>;
  /** Riders who are parents (15 Dec upgrade). */
  parents_on_bus?: number;
  /** Seats held per point, including tickets waiting for payment (what seat limits count). */
  held?: Record<string, number>;
}

/** The student's transport answer as stored on the registration. */
export interface TransportChoice {
  needsTransport: boolean | null;
  point: TransportPoint | null;
}

const POINT_COLUMNS = "id, name_en, name_ar, details_en, details_ar, pickup_time, sort_order, is_active";
const LOCATION_COLUMNS = "latitude, longitude";

/** Pickup points of an event, in display order. Students only get active ones. */
export const listTransportPoints = cache(async (eventId: string, includeHidden = false): Promise<TransportPoint[]> => {
  const run = (columns: string) => {
    let q = adminClient().from("transport_points").select(columns).eq("event_id", eventId);
    if (!includeHidden) q = q.eq("is_active", true);
    return q.order("sort_order", { ascending: true }).order("name_en", { ascending: true });
  };
  let { data, error } = await run(`${POINT_COLUMNS}, ${LOCATION_COLUMNS}, seat_limit`);
  // 42703: a column from a later upgrade isn't there yet (bus tracking 13 Dec, seat limits 15 Dec).
  if (error?.code === "42703") ({ data, error } = await run(`${POINT_COLUMNS}, ${LOCATION_COLUMNS}`));
  if (error?.code === "42703") ({ data, error } = await run(POINT_COLUMNS));
  if (error) {
    log.error("transport.list_failed", { error: error.message });
    return [];
  }
  return ((data ?? []) as unknown as Partial<TransportPoint>[]).map(withDefaults);
});

function withDefaults(p: Partial<TransportPoint>): TransportPoint {
  return { seat_limit: null, latitude: null, longitude: null, ...p } as TransportPoint;
}

/** Seats taken at each active pickup point that has a seat limit (empty before the upgrade). */
export const getPointSeats = cache(async (eventId: string): Promise<Record<string, number>> => {
  const { data, error } = await adminClient().rpc("transport_point_seats", { p_event_id: eventId });
  if (error) {
    if (error.code !== "PGRST202" && error.code !== "42883") log.error("transport.seats_failed", { error: error.message });
    return {};
  }
  return (data ?? {}) as Record<string, number>;
});

/** Seats left at a point (null = no limit). */
export function seatsLeft(point: Pick<TransportPoint, "id" | "seat_limit">, taken: Record<string, number>): number | null {
  return point.seat_limit === null ? null : Math.max(point.seat_limit - (taken[point.id] ?? 0), 0);
}

/**
 * False when the transport migration hasn't been applied to this database
 * yet (admin pages show a "run the database update" notice).
 */
export const transportSchemaReady = cache(async (): Promise<boolean> => {
  const { error } = await adminClient().from("transport_points").select("id").limit(1);
  if (!error) return true;
  log.warn("transport.schema_check_failed", { code: error.code });
  return !(error.code === "42P01" || error.code === "PGRST205" || /transport_points/i.test(error.message));
});

/** The signed-in student's registration id + transport answer (caller verified ownership). */
export async function getTransportChoice(
  userId: string,
  eventId: string,
): Promise<(TransportChoice & { registrationId: string }) | null> {
  const run = (columns: string) => {
    const select: string = `id, needs_transport, transport_points (${columns})`;
    return adminClient()
      .from("registrations")
      .select(select)
      .eq("user_id", userId)
      .eq("event_id", eventId)
      .maybeSingle<{ id: string; needs_transport: boolean | null; transport_points: unknown }>();
  };
  let { data, error } = await run(`${POINT_COLUMNS}, ${LOCATION_COLUMNS}`);
  if (error?.code === "42703") ({ data, error } = await run(POINT_COLUMNS));
  if (error) {
    log.error("transport.choice_load_failed", { error: error.message });
    return null;
  }
  if (!data) return null;
  const raw = data.transport_points as unknown as Partial<TransportPoint> | null;
  const point = raw ? withDefaults(raw) : null;
  return { registrationId: data.id as string, needsTransport: data.needs_transport as boolean | null, point };
}

export async function getTransportSummary(eventId: string): Promise<TransportSummary | null> {
  const { data, error } = await adminClient().rpc("transport_summary", { p_event_id: eventId });
  if (error) {
    log.error("transport.summary_failed", { error: error.message });
    return null;
  }
  return data as TransportSummary;
}

export type TransportOutcome = { outcome: string; count?: number; id?: string };

export async function setTransportChoice(
  actorId: string,
  registrationId: string,
  needsTransport: boolean,
  transportPointId: string | null,
): Promise<TransportOutcome> {
  const { data, error } = await adminClient().rpc("set_transport_choice", {
    p_actor_id: actorId,
    p_registration_id: registrationId,
    p_needs_transport: needsTransport,
    p_transport_point_id: transportPointId,
  });
  if (error) {
    log.error("transport.set_choice_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as TransportOutcome;
}

export async function saveTransportPoint(adminId: string, eventId: string, point: TransportPointInput): Promise<TransportOutcome> {
  const { id, ...rest } = point;
  const { data, error } = await adminClient().rpc("save_transport_point", {
    p_admin_id: adminId,
    p_event_id: eventId,
    p_point_id: id ?? null,
    p_data: rest,
  });
  if (error) {
    log.error("transport.save_point_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as TransportOutcome;
}

export async function deleteTransportPoint(adminId: string, pointId: string): Promise<TransportOutcome> {
  const { data, error } = await adminClient().rpc("delete_transport_point", { p_admin_id: adminId, p_point_id: pointId });
  if (error) {
    log.error("transport.delete_point_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as TransportOutcome;
}
