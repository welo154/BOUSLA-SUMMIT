import "server-only";
import { decideNudge, type NudgeData } from "@/lib/register-nudge";
import { log } from "@/lib/log";
import { getViewer } from "@/lib/services/auth";
import { getPublicEvent, getPublicRemaining, getPublicWorkshopSeats } from "@/lib/services/events";
import { createUserClient } from "@/lib/supabase/server";

/** Does the signed-in user already hold a ticket for either day? (RLS-scoped read.) */
async function viewerHasTicket(userId: string): Promise<boolean> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("tickets")
    .select("id")
    .eq("user_id", userId)
    .limit(1);
  if (error) {
    log.error("nudge.ticket_lookup_failed", { error: error.message });
    // Unsure: don't nag someone who may already be registered.
    return true;
  }
  return data.length > 0;
}

/**
 * Data for the "register now" reminder, or null when it shouldn't be offered.
 * Never throws: a failure here must not break the page around it.
 */
export async function getRegisterNudge(): Promise<NudgeData | null> {
  // Development-only: preview the reminder on real pages without a backend,
  // e.g. DEV_NUDGE_PREVIEW=137/600 (remaining/capacity). Ignored in production.
  const preview = process.env.NODE_ENV !== "production" ? process.env.DEV_NUDGE_PREVIEW : undefined;
  if (preview) {
    const [remaining, capacity] = preview.split("/").map(Number);
    return decideNudge({ day: "workshop", registration: { kind: "open" }, stats: { remaining, capacity }, viewer: null });
  }
  try {
    const { event, registration, workshop } = await getPublicEvent();
    if (!event || registration.kind !== "open") return null;
    // Workshop seats first; the summit only once the workshop can't be booked.
    const day = workshop.registration.kind === "open" ? "workshop" : "summit";

    // Same short-lived cached count the public register button uses, so the
    // reminder adds no stats query per page view.
    const loadStats = async () => {
      if (day === "workshop") return getPublicWorkshopSeats();
      const remaining = await getPublicRemaining(event.id);
      return remaining === null ? null : { remaining, capacity: event.capacity };
    };
    const [stats, viewer] = await Promise.all([loadStats(), getViewer().catch(() => null)]);
    const viewerFacts = viewer
      ? { isStaff: viewer.isTeam, hasTicket: await viewerHasTicket(viewer.user.id) }
      : null;
    return decideNudge({ day, registration, stats, viewer: viewerFacts });
  } catch (error) {
    log.error("nudge.load_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
