"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { DAYS } from "@/lib/constants";
import { rateLimit } from "@/lib/security/rate-limit";
import { authorize, getViewer } from "@/lib/services/auth";
import { publicEnv } from "@/lib/env-public";
import {
  createTrackerToken,
  deleteBus,
  finishBusTrip,
  markBusStop,
  reportBusLocation,
  resetBusTrip,
  revokeTrackerToken,
  saveBus,
  setPointLocation,
} from "@/lib/services/buses";
import { getEventForDay } from "@/lib/services/events";
import { resolveShortMapLink } from "@/lib/services/map-links";
import { busFinishSchema, busPingSchema, busSchema, busStopSchema, pointLocationSchema } from "@/lib/validation";

export interface BusActionState {
  outcome: string | null;
  fieldErrors?: Record<string, string>;
}

export interface TrackerLinkState extends BusActionState {
  /** Shown once: the app's device identifier. */
  token?: string;
  /** The app's server URL. */
  serverUrl?: string;
}

/* ---------------------------------------------------------------------------
 * Moderator (the person riding the bus). The database re-checks that the
 * signed-in user is this bus's moderator, or an admin.
 * ------------------------------------------------------------------------- */

/** One location update from the moderator's phone (sent every ~10 s). */
export async function busPingAction(input: unknown): Promise<BusActionState> {
  const viewer = await getViewer();
  if (!viewer) return { outcome: "auth" };
  const parsed = busPingSchema.safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const { busId, ...p } = parsed.data;
  const r = await reportBusLocation(viewer.user.id, busId, p);
  return { outcome: r.outcome };
}

async function moderatorGuard(): Promise<{ userId: string } | { error: BusActionState }> {
  const viewer = await getViewer();
  if (!viewer) return { error: { outcome: "auth" } };
  const limit = await rateLimit("busAction", viewer.user.id);
  if (!limit.allowed) return { error: { outcome: "rate_limited" } };
  return { userId: viewer.user.id };
}

export async function busStopAction(input: unknown): Promise<BusActionState> {
  const g = await moderatorGuard();
  if ("error" in g) return g.error;
  const parsed = busStopSchema.safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const { busId, pointId, reached, lat, lng } = parsed.data;
  const at = lat != null && lng != null ? { lat, lng } : null;
  const r = await markBusStop(g.userId, busId, pointId, reached, at);
  revalidatePath("/staff/bus");
  return { outcome: r.outcome };
}

export async function busFinishAction(input: unknown): Promise<BusActionState> {
  const g = await moderatorGuard();
  if ("error" in g) return g.error;
  const parsed = busFinishSchema.safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await finishBusTrip(g.userId, parsed.data.busId, parsed.data.finished);
  revalidatePath("/staff/bus");
  return { outcome: r.outcome };
}

/**
 * New tracker-app link for a bus (moderator or admin). The old link stops
 * working at once. The token is returned once and never stored in clear.
 */
export async function createTrackerLinkAction(input: unknown): Promise<TrackerLinkState> {
  const g = await moderatorGuard();
  if ("error" in g) return g.error;
  const parsed = z.object({ busId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await createTrackerToken(g.userId, parsed.data.busId);
  revalidatePath("/staff/bus");
  revalidatePath("/admin/buses");
  if (r.outcome !== "updated" || !r.token) return { outcome: r.outcome };
  return { outcome: "updated", token: r.token, serverUrl: `${publicEnv.siteUrl}/api/track` };
}

export async function revokeTrackerLinkAction(input: unknown): Promise<BusActionState> {
  const g = await moderatorGuard();
  if ("error" in g) return g.error;
  const parsed = z.object({ busId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await revokeTrackerToken(g.userId, parsed.data.busId);
  revalidatePath("/staff/bus");
  revalidatePath("/admin/buses");
  return { outcome: r.outcome };
}

/* ---------------------------------------------------------------------------
 * Admin: buses, routes, moderators and checkpoint map positions
 * ------------------------------------------------------------------------- */

async function adminGuard(): Promise<{ adminId: string } | { error: BusActionState }> {
  const viewer = await authorize("admin");
  if (!viewer) return { error: { outcome: "forbidden" } };
  const limit = await rateLimit("adminAction", viewer.user.id);
  if (!limit.allowed) return { error: { outcome: "rate_limited" } };
  return { adminId: viewer.user.id };
}

function firstIssues(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) out[String(i.path[0] ?? "form")] ??= i.message;
  return out;
}

export async function saveBusAction(input: unknown, day: unknown): Promise<BusActionState> {
  const g = await adminGuard();
  if ("error" in g) return g.error;
  const d = z.enum(DAYS).safeParse(day);
  if (!d.success) return { outcome: "bad_request" };
  const event = await getEventForDay(d.data);
  if (!event) return { outcome: "not_found" };
  const parsed = busSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  const r = await saveBus(g.adminId, event.id, parsed.data);
  revalidatePath("/admin/buses");
  return { outcome: r.outcome };
}

export async function deleteBusAction(input: unknown): Promise<BusActionState> {
  const g = await adminGuard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await deleteBus(g.adminId, parsed.data.id);
  revalidatePath("/admin/buses");
  return { outcome: r.outcome };
}

export async function resetBusTripAction(input: unknown): Promise<BusActionState> {
  const g = await adminGuard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await resetBusTrip(g.adminId, parsed.data.id);
  revalidatePath("/admin/buses");
  return { outcome: r.outcome };
}

export async function setPointLocationAction(input: unknown): Promise<BusActionState> {
  const g = await adminGuard();
  if ("error" in g) return g.error;
  const parsed = pointLocationSchema.safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await setPointLocation(g.adminId, parsed.data.pointId, parsed.data.lat, parsed.data.lng);
  revalidatePath("/admin/buses");
  return { outcome: r.outcome };
}

/**
 * Reads the position behind a short Google Maps link (maps.app.goo.gl/…),
 * which only says where it points once it is opened. Outcomes: resolved |
 * no_position | invalid | forbidden | rate_limited | bad_request
 */
export async function resolveMapLinkAction(input: unknown): Promise<BusActionState & { lat?: number; lng?: number }> {
  const g = await adminGuard();
  if ("error" in g) return g.error;
  const parsed = z.object({ link: z.string().trim().min(8).max(2000) }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await resolveShortMapLink(parsed.data.link);
  return r.outcome === "resolved" ? { outcome: "resolved", lat: r.location.lat, lng: r.location.lng } : { outcome: r.outcome };
}
