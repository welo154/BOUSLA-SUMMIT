import "server-only";
import { decideNudge, type NudgeData } from "@/lib/register-nudge";
import { log } from "@/lib/log";
import { getViewer } from "@/lib/services/auth";
import { getPublicEvent, getPublicRemaining } from "@/lib/services/events";
import { createUserClient } from "@/lib/supabase/server";

/** Does the signed-in user already hold a ticket for this event? (RLS-scoped read.) */
async function viewerHasTicket(userId: string, eventId: string): Promise<boolean> {
  const supabase = await createUserClient();
  const { data, error } = await supabase
    .from("tickets")
    .select("id")
    .eq("user_id", userId)
    .eq("event_id", eventId)
    .maybeSingle();
  if (error) {
    log.error("nudge.ticket_lookup_failed", { error: error.message });
    // Unsure: don't nag someone who may already be registered.
    return true;
  }
  return Boolean(data);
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
    return decideNudge({ registration: { kind: "open" }, stats: { remaining, capacity }, viewer: null });
  }
  try {
    const { event, registration } = await getPublicEvent();
    if (!event || registration.kind !== "open") return null;

    // Same short-lived cached count the public register button uses, so the
    // reminder adds no stats query per page view.
    const [remaining, viewer] = await Promise.all([getPublicRemaining(event.id), getViewer().catch(() => null)]);
    const stats = remaining === null ? null : { remaining, capacity: event.capacity };
    const viewerFacts = viewer
      ? { isStaff: viewer.isStaff, hasTicket: await viewerHasTicket(viewer.user.id, event.id) }
      : null;
    return decideNudge({ registration, stats, viewer: viewerFacts });
  } catch (error) {
    log.error("nudge.load_failed", { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}
