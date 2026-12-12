"use server";

import { revalidatePath, updateTag } from "next/cache";
import { after } from "next/server";
import { RESEND_COOLDOWN_SECONDS, type Day } from "@/lib/constants";
import { isEmailConfigured } from "@/lib/env";
import { getLocale } from "@/lib/i18n/server";
import { log } from "@/lib/log";
import { isLikelyBot } from "@/lib/security/bot";
import { rateLimit } from "@/lib/security/rate-limit";
import { getCurrentUser } from "@/lib/services/auth";
import { processOutbox } from "@/lib/services/email/outbox";
import { EVENT_STATS_CACHE_TAG, getEventDays, getEventForDay } from "@/lib/services/events";
import { bookTickets } from "@/lib/services/booking";
import { getBookingContext } from "@/lib/services/booking-context";
import { enqueueTicketEmail } from "@/lib/services/tickets";
import { getTransportChoice, listTransportPoints, setTransportChoice } from "@/lib/services/transport";
import { createUserClient } from "@/lib/supabase/server";
import { bookingSchemaFor, profileUpdateSchema, toTransportChoice, transportChoiceSchema } from "@/lib/validation";

export type FieldErrors = Partial<Record<string, string>>;

export type BookActionResult =
  | { ok: true; orderStatus: "paid" | "awaiting_payment" }
  | {
      ok: false;
      fieldErrors?: FieldErrors;
      formError?:
        | "closed"
        | "sold_out"
        | "failed"
        | "rate_limited"
        | "auth"
        | "transport_changed"
        | "pending_order"
        | "already_registered"
        | "faculty_full"
        | "grade_not_allowed"
        | "price_unavailable";
      day?: Day;
    };

function toFieldErrors(issues: { path: PropertyKey[]; message: string }[]): FieldErrors {
  const out: FieldErrors = {};
  for (const i of issues) {
    const key = String(i.path[0] ?? "form");
    out[key] ??= i.message;
  }
  return out;
}

/** Best-effort immediate delivery; the cron worker retries anything left. */
function deliverSoon() {
  if (!isEmailConfigured()) return;
  after(async () => {
    try {
      await processOutbox(5);
    } catch (err) {
      log.error("outbox.inline_delivery_failed", { error: err instanceof Error ? err.message : "unknown" });
    }
  });
}

export async function bookAction(input: unknown): Promise<BookActionResult> {
  const user = await getCurrentUser();
  // Only verified email addresses can book.
  if (!user?.email || !user.email_confirmed_at) return { ok: false, formError: "auth" };
  if (await isLikelyBot("registration.submit")) return { ok: false, formError: "failed" };

  const ctx = await getBookingContext(user.id);
  if (ctx.days.length === 0) return { ok: false, formError: "failed" };

  const parsed = bookingSchemaFor(ctx.options).safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  // Ignore days that can't be booked right now (the form only offers open ones).
  const data = {
    ...parsed.data,
    wantSummit: parsed.data.wantSummit && ctx.options.summitOpen,
    wantWorkshop: parsed.data.wantWorkshop && ctx.options.workshopOpen,
  };

  const limit = await rateLimit("register", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };

  const result = await bookTickets(
    { id: user.id, email: user.email },
    ctx.events,
    data,
    { summit: ctx.options.summitTransport, workshop: ctx.options.workshopTransport },
    await getLocale(),
  );
  const day = "day" in result ? result.day : undefined;
  switch (result.outcome) {
    case "booked":
      deliverSoon();
      revalidatePath("/dashboard");
      updateTag(EVENT_STATS_CACHE_TAG);
      return { ok: true, orderStatus: "orderStatus" in result ? result.orderStatus : "awaiting_payment" };
    case "closed":
    case "event_not_found":
      return { ok: false, formError: "closed", day };
    case "sold_out":
      return { ok: false, formError: "sold_out", day };
    case "pending_order":
      return { ok: false, formError: "pending_order" };
    case "already_registered":
      return { ok: false, formError: "already_registered", day };
    case "grade_not_allowed":
      return { ok: false, fieldErrors: { schoolYear: "grade_not_allowed" }, formError: "grade_not_allowed" };
    case "faculty_required":
    case "invalid_faculty":
      return { ok: false, fieldErrors: { facultyId: "faculty_unavailable" }, formError: "faculty_full" };
    case "faculty_full":
      return { ok: false, fieldErrors: { facultyId: "faculty_full" }, formError: "faculty_full" };
    // Points changed while the form was open (e.g. one was hidden).
    case "transport_required":
      return {
        ok: false,
        fieldErrors: { [day === "workshop" ? "workshopBus" : "summitBus"]: "transport_required" },
        formError: "transport_changed",
      };
    case "invalid_transport":
      return {
        ok: false,
        fieldErrors: { [day === "workshop" ? "workshopPointId" : "summitPointId"]: "transport_point_unavailable" },
        formError: "transport_changed",
      };
    case "package_unavailable":
      return { ok: false, formError: "price_unavailable" };
    default:
      return { ok: false, formError: "failed" };
  }
}

export type ProfileActionResult = { ok: true } | { ok: false; fieldErrors?: FieldErrors; formError?: "rate_limited" | "failed" | "auth" };

export async function updateProfileAction(input: unknown): Promise<ProfileActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, formError: "auth" };
  const parsed = profileUpdateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  const limit = await rateLimit("profile", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };

  // User-scoped client: RLS + column grants restrict this to allowed fields
  // of the caller's own profile.
  const supabase = await createUserClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: parsed.data.fullName,
      school_name: parsed.data.schoolName,
      school_year: parsed.data.schoolYear,
      governorate: parsed.data.governorate,
      phone: parsed.data.phone,
      marketing_opt_in: parsed.data.marketingOptIn,
      // Only sent once set, so profiles created before certificate types keep saving.
      ...(parsed.data.certificateType ? { certificate_type: parsed.data.certificateType } : {}),
    })
    .eq("id", user.id);
  if (error) {
    log.error("profile.update_failed", { error: error.message });
    return { ok: false, formError: "failed" };
  }
  revalidatePath("/dashboard");
  return { ok: true };
}

export type TransportActionResult =
  | { ok: true }
  | { ok: false; fieldErrors?: FieldErrors; formError?: "rate_limited" | "failed" | "auth" | "locked" | "bus_locked" | "no_registration" };

/** Student changes their own pickup point for one day (until check-in opens). */
export async function updateTransportAction(input: unknown): Promise<TransportActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, formError: "auth" };
  const day: Day = typeof input === "object" && input !== null && (input as { day?: unknown }).day === "workshop" ? "workshop" : "summit";
  const parsed = transportChoiceSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  const limit = await rateLimit("profile", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };
  const event = await getEventForDay(day);
  if (!event) return { ok: false, formError: "failed" };

  // Resolve the caller's own registration server-side; never trust a client id.
  const current = await getTransportChoice(user.id, event.id);
  if (!current) return { ok: false, formError: "no_registration" };

  const choice = toTransportChoice(parsed.data);
  const r = await setTransportChoice(user.id, current.registrationId, choice.needsTransport === true, choice.transportPointId);
  switch (r.outcome) {
    case "updated":
      revalidatePath("/dashboard");
      return { ok: true };
    case "locked":
      return { ok: false, formError: "locked" };
    case "bus_locked":
      return { ok: false, formError: "bus_locked" };
    case "invalid_transport":
      return { ok: false, fieldErrors: { transportPointId: "transport_point_unavailable" } };
    case "transport_required":
      return { ok: false, fieldErrors: { transportPointId: "transport_point_required" } };
    default:
      return { ok: false, formError: "failed" };
  }
}

export type ResendActionResult =
  | { outcome: "queued"; emailConfigured: boolean }
  | { outcome: "cooldown"; retryAfterSeconds: number }
  | { outcome: "error" | "rate_limited" | "auth" | "no_ticket" };

export async function resendTicketEmailAction(): Promise<ResendActionResult> {
  const user = await getCurrentUser();
  if (!user) return { outcome: "auth" };
  const limit = await rateLimit("resend", user.id);
  if (!limit.allowed) return { outcome: "rate_limited" };
  const days = await getEventDays();
  const eventIds = [days.workshop?.id, days.summit?.id].filter((x): x is string => !!x);
  if (eventIds.length === 0) return { outcome: "error" };

  // Look up the caller's own ticket through RLS; never trust a client-sent id.
  // Both days share one QR, so one email (for the earliest valid day) is enough.
  const supabase = await createUserClient();
  const { data: ticket } = await supabase
    .from("tickets")
    .select("id")
    .eq("user_id", user.id)
    .in("event_id", eventIds)
    .in("status", ["active", "checked_in"])
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!ticket) return { outcome: "no_ticket" };

  const result = await enqueueTicketEmail(user.id, ticket.id, RESEND_COOLDOWN_SECONDS);
  if (result.outcome === "queued") {
    deliverSoon();
    return { outcome: "queued", emailConfigured: isEmailConfigured() };
  }
  if (result.outcome === "cooldown") return result;
  if (result.outcome === "no_ticket") return { outcome: "no_ticket" };
  return { outcome: "error" };
}
