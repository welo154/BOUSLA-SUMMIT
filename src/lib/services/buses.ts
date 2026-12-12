import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { BusBoard, BusStopView, BusView } from "@/lib/bus-tracking";
import type { Day } from "@/lib/constants";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import type { BusInput } from "@/lib/validation";
import { venueLocation } from "@/lib/venue";
import { resolveUserEmails } from "./admin";
import { getTransportSummary } from "./transport";

export type BusOutcome = { outcome: string; id?: string };

const BUS_COLUMNS =
  "id, event_id, name, plate, moderator_id, sort_order, trip_started_at, trip_finished_at, last_lat, last_lng, last_accuracy_m, last_heading, last_speed_mps, last_battery, last_seen_at, last_source, tracker_token_created_at";
const STOP_COLUMNS =
  "bus_id, point_id, position, reached_at, transport_points (name_en, name_ar, pickup_time, latitude, longitude)";

/** How far back the admin map draws each bus's trail. */
const TRAIL_WINDOW_MS = 60 * 60_000;
const TRAIL_MAX_POINTS = 240;

interface BusRow {
  id: string;
  event_id: string;
  name: string;
  plate: string | null;
  moderator_id: string | null;
  sort_order: number;
  trip_started_at: string | null;
  trip_finished_at: string | null;
  last_lat: number | null;
  last_lng: number | null;
  last_accuracy_m: number | null;
  last_heading: number | null;
  last_speed_mps: number | null;
  last_battery: number | null;
  last_seen_at: string | null;
  last_source: "web" | "app" | null;
  tracker_token_created_at: string | null;
}

interface StopRow {
  bus_id: string;
  point_id: string;
  position: number;
  reached_at: string | null;
  transport_points: {
    name_en: string;
    name_ar: string;
    pickup_time: string | null;
    latitude: number | null;
    longitude: number | null;
  } | null;
}

/**
 * False until supabase/upgrade-2026-12-13-bus-tracking.sql has been run
 * (the admin page then shows a "run the database update" notice).
 */
export async function busSchemaReady(): Promise<boolean> {
  const { error } = await adminClient().from("buses").select("id").limit(1);
  if (!error) return true;
  log.warn("buses.schema_check_failed", { code: error.code });
  return !(error.code === "42P01" || error.code === "PGRST205" || /buses/i.test(error.message));
}

// Moderator emails change rarely; the live map asks every few seconds.
const emailCache = new Map<string, { email: string | null; at: number }>();
async function moderatorEmails(ids: (string | null)[]): Promise<Map<string, string | null>> {
  const now = Date.now();
  const missing = [...new Set(ids.filter((v): v is string => Boolean(v)))].filter((id) => {
    const hit = emailCache.get(id);
    return !hit || now - hit.at > 5 * 60_000;
  });
  if (missing.length) {
    const found = await resolveUserEmails(missing);
    for (const id of missing) emailCache.set(id, { email: found.get(id) ?? null, at: now });
  }
  return new Map(ids.filter((v): v is string => Boolean(v)).map((id) => [id, emailCache.get(id)?.email ?? null]));
}

function thin<T>(rows: T[], max: number): T[] {
  if (rows.length <= max) return rows;
  const step = rows.length / max;
  const out: T[] = [];
  for (let i = 0; i < max; i++) out.push(rows[Math.floor(i * step)]);
  out.push(rows[rows.length - 1]);
  return out;
}

function toView(bus: BusRow, stops: StopRow[], riders: Record<string, number>, email: string | null, trail: [number, number][]): BusView {
  return {
    id: bus.id,
    name: bus.name,
    plate: bus.plate,
    sortOrder: bus.sort_order,
    moderatorEmail: email,
    tripStartedAt: bus.trip_started_at,
    tripFinishedAt: bus.trip_finished_at,
    position:
      bus.last_lat != null && bus.last_lng != null && bus.last_seen_at
        ? {
            lat: bus.last_lat,
            lng: bus.last_lng,
            accuracyM: bus.last_accuracy_m,
            headingDeg: bus.last_heading,
            speedMps: bus.last_speed_mps,
            seenAt: bus.last_seen_at,
          }
        : null,
    battery: bus.last_battery,
    source: bus.last_source,
    trackerLinkedAt: bus.tracker_token_created_at,
    stops: stops
      .filter((s) => s.bus_id === bus.id)
      .sort((a, b) => a.position - b.position)
      .map(
        (s): BusStopView => ({
          pointId: s.point_id,
          position: s.position,
          name_en: s.transport_points?.name_en ?? "—",
          name_ar: s.transport_points?.name_ar ?? "—",
          pickupTime: s.transport_points?.pickup_time ?? null,
          location:
            s.transport_points?.latitude != null && s.transport_points.longitude != null
              ? { lat: s.transport_points.latitude, lng: s.transport_points.longitude }
              : null,
          reachedAt: s.reached_at,
          riders: riders[s.point_id] ?? 0,
        }),
      ),
    trail,
  };
}

async function loadStops(busIds: string[]): Promise<StopRow[]> {
  if (busIds.length === 0) return [];
  const { data, error } = await adminClient().from("bus_stops").select(STOP_COLUMNS).in("bus_id", busIds);
  if (error) throw new Error(`Could not load bus stops: ${error.message}`);
  return (data ?? []) as unknown as StopRow[];
}

/** Where a day's buses go: the summit venue is known; the workshop's isn't mapped yet. */
function destinationFor(day: Day): BusBoard["destination"] {
  if (day === "summit") {
    return { lat: venueLocation.lat, lng: venueLocation.lng, name_en: "Seven Pillars International School", name_ar: "مدرسة سفن بيلارز الدولية" };
  }
  return null;
}

/** Everything the admin live map shows for one day. Caller must be an admin. */
export async function getBusBoard(eventId: string, day: Day): Promise<BusBoard> {
  const db = adminClient();
  const { data, error } = await db.from("buses").select(BUS_COLUMNS).eq("event_id", eventId).order("sort_order").order("name");
  if (error) throw new Error(`Could not load buses: ${error.message}`);
  const buses = (data ?? []) as BusRow[];
  const ids = buses.map((b) => b.id);
  const since = new Date(Date.now() - TRAIL_WINDOW_MS).toISOString();
  const [stops, summary, emails, pings] = await Promise.all([
    loadStops(ids),
    getTransportSummary(eventId),
    moderatorEmails(buses.map((b) => b.moderator_id)),
    ids.length
      ? db
          .from("bus_pings")
          .select("bus_id, lat, lng, recorded_at")
          .in("bus_id", ids)
          .gte("recorded_at", since)
          .order("recorded_at", { ascending: true })
          .limit(5000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (pings.error) log.warn("buses.trail_failed", { error: pings.error.message });
  const trailRows = (pings.data ?? []) as { bus_id: string; lat: number; lng: number }[];
  return {
    generatedAt: new Date().toISOString(),
    destination: destinationFor(day),
    buses: buses.map((b) =>
      toView(
        b,
        stops,
        summary?.points ?? {},
        b.moderator_id ? (emails.get(b.moderator_id) ?? null) : null,
        thin(
          trailRows.filter((p) => p.bus_id === b.id).map((p): [number, number] => [p.lat, p.lng]),
          TRAIL_MAX_POINTS,
        ),
      ),
    ),
  };
}

export interface ModeratorBus extends BusView {
  eventId: string;
}

/**
 * Buses this person rides with (their own), or every bus of the given events
 * for an admin. Caller passes the signed-in user's id.
 */
export async function listOperableBuses(userId: string, isAdmin: boolean, eventIds: string[]): Promise<ModeratorBus[]> {
  if (eventIds.length === 0) return [];
  let q = adminClient().from("buses").select(BUS_COLUMNS).in("event_id", eventIds);
  if (!isAdmin) q = q.eq("moderator_id", userId);
  const { data, error } = await q.order("sort_order").order("name");
  if (error) {
    log.error("buses.moderator_list_failed", { error: error.message });
    return [];
  }
  const buses = (data ?? []) as BusRow[];
  const stops = await loadStops(buses.map((b) => b.id));
  const summaries = new Map(
    await Promise.all(eventIds.map(async (id) => [id, (await getTransportSummary(id))?.points ?? {}] as const)),
  );
  return buses.map((b) => ({ ...toView(b, stops, summaries.get(b.event_id) ?? {}, null, []), eventId: b.event_id }));
}

async function call(fn: string, args: Record<string, unknown>, logKey: string): Promise<BusOutcome> {
  const { data, error } = await adminClient().rpc(fn, args);
  if (error) {
    log.error(logKey, { error: error.message });
    return { outcome: "error" };
  }
  return data as BusOutcome;
}

export function saveBus(adminId: string, eventId: string, bus: BusInput): Promise<BusOutcome> {
  const { id, ...rest } = bus;
  return call("save_bus", { p_admin_id: adminId, p_event_id: eventId, p_bus_id: id ?? null, p_data: rest }, "buses.save_failed");
}

export const deleteBus = (adminId: string, busId: string) =>
  call("delete_bus", { p_admin_id: adminId, p_bus_id: busId }, "buses.delete_failed");

export const resetBusTrip = (adminId: string, busId: string) =>
  call("reset_bus_trip", { p_admin_id: adminId, p_bus_id: busId }, "buses.reset_failed");

export const setPointLocation = (adminId: string, pointId: string, lat: number | null, lng: number | null) =>
  call(
    "set_transport_point_location",
    { p_admin_id: adminId, p_point_id: pointId, p_lat: lat, p_lng: lng },
    "buses.point_location_failed",
  );

export const reportBusLocation = (
  userId: string,
  busId: string,
  p: { lat: number; lng: number; accuracy: number | null; heading: number | null; speed: number | null; battery: number | null },
) =>
  call(
    "bus_report_location",
    {
      p_user_id: userId,
      p_bus_id: busId,
      p_lat: p.lat,
      p_lng: p.lng,
      p_accuracy_m: p.accuracy,
      p_heading: p.heading,
      p_speed_mps: p.speed,
      p_battery: p.battery,
    },
    "buses.ping_failed",
  );

export const markBusStop = (userId: string, busId: string, pointId: string, reached: boolean, at: { lat: number; lng: number } | null) =>
  call(
    "bus_mark_stop",
    { p_user_id: userId, p_bus_id: busId, p_point_id: pointId, p_reached: reached, p_lat: at?.lat ?? null, p_lng: at?.lng ?? null },
    "buses.stop_failed",
  );

export const finishBusTrip = (userId: string, busId: string, finished: boolean) =>
  call("bus_finish_trip", { p_user_id: userId, p_bus_id: busId, p_finished: finished }, "buses.finish_failed");

export interface CheckpointRow {
  id: string;
  name_en: string;
  name_ar: string;
  pickup_time: string | null;
  sort_order: number;
  is_active: boolean;
  latitude: number | null;
  longitude: number | null;
}

/** All of a day's pickup checkpoints (hidden ones too) with their map positions. */
export async function listCheckpoints(eventId: string): Promise<CheckpointRow[]> {
  const { data, error } = await adminClient()
    .from("transport_points")
    .select("id, name_en, name_ar, pickup_time, sort_order, is_active, latitude, longitude")
    .eq("event_id", eventId)
    .order("sort_order")
    .order("name_en");
  if (error) throw new Error(`Could not load checkpoints: ${error.message}`);
  return (data ?? []) as CheckpointRow[];
}

/**
 * New secret link for the bus's tracker app (replaces any old one). Returns
 * the token to show once; only its hash is stored.
 */
export async function createTrackerToken(userId: string, busId: string): Promise<BusOutcome & { token?: string }> {
  const token = `bus${randomBytes(24).toString("base64url")}`;
  const r = await call(
    "set_bus_tracker_token",
    { p_user_id: userId, p_bus_id: busId, p_token_hash: `\\x${createHash("sha256").update(token).digest("hex")}` },
    "buses.tracker_link_failed",
  );
  return r.outcome === "updated" ? { ...r, token } : r;
}

export const revokeTrackerToken = (userId: string, busId: string) =>
  call("set_bus_tracker_token", { p_user_id: userId, p_bus_id: busId, p_token_hash: null }, "buses.tracker_off_failed");
