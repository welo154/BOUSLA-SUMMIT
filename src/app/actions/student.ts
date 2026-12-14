"use server";

import { revalidatePath, updateTag } from "next/cache";
import { after } from "next/server";
import { RESEND_COOLDOWN_SECONDS, type Day } from "@/lib/constants";
import { isBackendConfigured, isEmailConfigured } from "@/lib/env";
import { getLocale } from "@/lib/i18n/server";
import { log } from "@/lib/log";
import { isLikelyBot } from "@/lib/security/bot";
import { rateLimit } from "@/lib/security/rate-limit";
import { clientIp } from "@/lib/security/request";
import { getCurrentUser } from "@/lib/services/auth";
import { processOutbox } from "@/lib/services/email/outbox";
import { EVENT_STATS_CACHE_TAG, getEventDays, getEventForDay } from "@/lib/services/events";
import { bookTickets, getOpenOrder } from "@/lib/services/booking";
import { sendTicketLinkEmail } from "@/lib/services/email/auth-email";
import { findOrCreateStudentAccount, startSession, ticketLinkUrl } from "@/lib/services/student-access";
import { adminClient } from "@/lib/supabase/admin";
import { getBookingContext } from "@/lib/services/booking-context";
import { enqueueTicketEmail } from "@/lib/services/tickets";
import { getTransportChoice, setTransportChoice } from "@/lib/services/transport";
import { createUserClient } from "@/lib/supabase/server";
import { bookingSchemaFor, emailSchema, profileUpdateSchema, toTransportChoice, transportChoiceSchema } from "@/lib/validation";

export type FieldErrors = Partial<Record<string, string>>;

export type BookActionResult =
  | {
      ok: true;
      orderStatus: "paid" | "awaiting_payment";
      /** False when the email already had an account: the ticket link is in their inbox instead. */
      signedIn: boolean;
      email: string;
    }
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
        | "price_unavailable"
        /** This email already has a booking; we emailed them their ticket link. */
        | "email_registered";
      day?: Day;
      email?: string;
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

type BookingFailure = Extract<BookActionResult, { ok: false }>;

/**
 * Books for one account. Used both for a signed-in student and for a new
 * registration straight from the form (no session yet).
 */
async function bookFor(
  account: { id: string; email: string },
  input: unknown,
): Promise<{ ok: true; orderStatus: "paid" | "awaiting_payment" } | BookingFailure> {
  const ctx = await getBookingContext(account.id);
  if (ctx.days.length === 0) return { ok: false, formError: "failed" };

  const parsed = bookingSchemaFor(ctx.options).safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  // Ignore days that can't be booked right now (the form only offers open ones).
  const data = {
    ...parsed.data,
    wantSummit: parsed.data.wantSummit && ctx.options.summitOpen,
    wantWorkshop: parsed.data.wantWorkshop && ctx.options.workshopOpen,
  };

  const limit = await rateLimit("register", account.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };

  const result = await bookTickets(
    account,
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

export async function bookAction(input: unknown): Promise<BookActionResult> {
  if (!isBackendConfigured()) return { ok: false, formError: "failed" };
  if (await isLikelyBot("registration.submit")) return { ok: false, formError: "failed" };

  const user = await getCurrentUser();
  if (user?.email) {
    const r = await bookFor({ id: user.id, email: user.email }, input);
    return r.ok ? { ...r, signedIn: true, email: user.email } : r;
  }
  return registerWithEmail(input);
}

/**
 * One-step registration: the email comes with the rest of the form. No
 * verification link or code; the confirmation email carries a personal
 * "Open my ticket" link for coming back later.
 */
async function registerWithEmail(input: unknown): Promise<BookActionResult> {
  const rawEmail = typeof input === "object" && input !== null ? (input as { email?: unknown }).email : undefined;
  const parsedEmail = emailSchema.safeParse(rawEmail ?? "");
  // Check every other field first (with no account yet) so one submit shows every problem.
  const preview = bookingSchemaFor((await getBookingContext(null)).options).safeParse(input);
  if (!parsedEmail.success || !preview.success) {
    const fieldErrors = preview.success ? {} : toFieldErrors(preview.error.issues);
    if (!parsedEmail.success) fieldErrors.email = rawEmail ? "invalid_email" : "required";
    return { ok: false, fieldErrors };
  }
  const email = parsedEmail.data;

  const ip = await clientIp();
  const [byIp, byEmail] = await Promise.all([rateLimit("registerIp", ip), rateLimit("registerEmail", email)]);
  if (!byIp.allowed || !byEmail.allowed) {
    log.warn("guest.register_limited", { byIp: !byIp.allowed, byEmail: !byEmail.allowed });
    return { ok: false, formError: "rate_limited" };
  }

  const account = await findOrCreateStudentAccount(email);
  if (!account) return { ok: false, formError: "failed" };

  if (!account.created) {
    // Never book on top of, or reveal, someone's existing booking from an
    // anonymous form: email the owner their ticket link instead.
    const [ctx, open] = await Promise.all([getBookingContext(account.userId), getOpenOrder(account.userId)]);
    if (open || ctx.held.some((h) => h.status !== "cancelled" && h.status !== "revoked")) {
      const limit = await rateLimit("resend", account.userId);
      if (limit.allowed && isEmailConfigured()) {
        await sendTicketLinkEmail(account.email, await ticketLinkUrl(account.userId), await getLocale());
      }
      log.info("guest.email_already_registered");
      return { ok: false, formError: "email_registered", email: account.email };
    }
  }

  const r = await bookFor({ id: account.userId, email: account.email }, input);
  if (!r.ok) {
    // Don't leave an empty account behind when the booking itself failed.
    if (account.created) await adminClient().auth.admin.deleteUser(account.userId).catch(() => null);
    return r;
  }
  // Only a brand-new account is signed in here; an existing one gets back in
  // through the ticket link in the email it just received.
  const signedIn = account.created ? await startSession(account.email) : false;
  log.info("guest.registered", { created: account.created, signedIn });
  return { ...r, signedIn, email: account.email };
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
