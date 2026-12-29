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
import { bookParentTicket, bookTickets, getOpenOrder, registerStaff, type BookOutcome } from "@/lib/services/booking";
import { bookFailure } from "@/lib/booking-outcome";
import { sendTicketLinkEmail } from "@/lib/services/email/auth-email";
import { findOrCreateStudentAccount, startSession, ticketLinkUrl } from "@/lib/services/student-access";
import { adminClient } from "@/lib/supabase/admin";
import { getBookingContext } from "@/lib/services/booking-context";
import { checkPromoCode, checkStaffCode } from "@/lib/services/promo-codes";
import { promoCodeInputSchema, type PromoDiscount } from "@/lib/promo";
import { enqueueTicketEmail } from "@/lib/services/tickets";
import { getTransportChoice, setTransportChoice } from "@/lib/services/transport";
import { createUserClient } from "@/lib/supabase/server";
import {
  bookingSchemaFor,
  emailSchema,
  parentBookingSchemaFor,
  parentFieldsSchema,
  profileUpdateSchema,
  staffBookingSchemaFor,
  toTransportChoice,
  transportChoiceSchema,
} from "@/lib/validation";

export type FieldErrors = Partial<Record<string, string>>;

export type BookActionResult =
  | {
      ok: true;
      orderStatus: "paid" | "awaiting_payment";
      /** False when the email already had an account: the ticket link is in their inbox instead. */
      signedIn: boolean;
      email: string;
      /**
       * A brand-new account the server couldn't sign in (sign-in rate limit):
       * a one-time sign-in token for the browser to finish it with.
       */
      handoff?: string;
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
        /** The grade isn't allowed on a day the student already holds. */
        | "grade_locked"
        | "transport_full"
        /** This email is registered as the other kind of attendee (student vs parent). */
        | "wrong_audience"
        | "price_unavailable"
        /** The promo code can't be used (see fieldErrors.promoCode for why). */
        | "promo"
        /** This email already has a booking; we emailed them their ticket link. */
        | "email_registered";
      day?: Day;
      email?: string;
      /** With wrong_audience: what the email is registered as. */
      registeredAs?: "student" | "parent";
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

export type BookingFailure = Extract<BookActionResult, { ok: false }>;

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
  return mapBookOutcome(result);
}

/** Turns a booking outcome (students or parents) into the form's answer. */
function mapBookOutcome(result: BookOutcome): { ok: true; orderStatus: "paid" | "awaiting_payment" } | BookingFailure {
  if (result.outcome === "booked") {
    deliverSoon();
    revalidatePath("/dashboard");
    updateTag(EVENT_STATS_CACHE_TAG);
    return { ok: true, orderStatus: "orderStatus" in result ? result.orderStatus : "awaiting_payment" };
  }
  return bookFailure(result);
}

/** Books a parent's summit ticket for one account (signed in or just created). */
async function bookParentFor(
  account: { id: string; email: string },
  input: unknown,
): Promise<{ ok: true; orderStatus: "paid" | "awaiting_payment" } | BookingFailure> {
  const ctx = await getBookingContext(account.id);
  if (!ctx.events.summit) return { ok: false, formError: "failed" };
  const parsed = parentBookingSchemaFor(ctx.options).safeParse(input);
  if (!parsed.success) {
    const fieldErrors = toFieldErrors(parsed.error.issues);
    // The summit closed (or sold out / is already held) while the form was open.
    if (fieldErrors.wantSummit) return { ok: false, formError: "closed", day: "summit" };
    return { ok: false, fieldErrors };
  }
  const limit = await rateLimit("register", account.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };
  const result = await bookParentTicket(account, ctx.events.summit.id, parsed.data, ctx.options.summitTransport, await getLocale());
  return mapBookOutcome(result);
}

/** A staff member's free workshop ticket. The staff code decides, not the registration window. */
async function bookStaffFor(
  account: { id: string; email: string },
  input: unknown,
): Promise<{ ok: true; orderStatus: "paid" | "awaiting_payment" } | BookingFailure> {
  const ctx = await getBookingContext(account.id);
  if (!ctx.events.workshop) return { ok: false, formError: "failed" };
  const parsed = staffBookingSchemaFor(ctx.options.workshopTransport).safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  const limit = await rateLimit("register", account.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };
  const result = await registerStaff(account, ctx.events.workshop.id, parsed.data, ctx.options.workshopTransport, await getLocale());
  return mapBookOutcome(result);
}

type Audience = "student" | "parent" | "staff";

const BOOKERS = { student: bookFor, parent: bookParentFor, staff: bookStaffFor } as const;

/** Validates everything but the email, with no account yet (one submit shows every problem). */
async function previewFor(audience: Audience, input: unknown) {
  const { options } = await getBookingContext(null);
  if (audience === "staff") return staffBookingSchemaFor(options.workshopTransport).safeParse(input);
  return audience === "parent" ? parentBookingSchemaFor(options).safeParse(input) : bookingSchemaFor(options).safeParse(input);
}

async function bookAs(audience: Audience, input: unknown): Promise<BookActionResult> {
  if (!isBackendConfigured()) return { ok: false, formError: "failed" };
  if (await isLikelyBot(audience === "student" ? "registration.submit" : `registration.${audience}`)) return { ok: false, formError: "failed" };

  const user = await getCurrentUser();
  if (user?.email) {
    const r = await BOOKERS[audience]({ id: user.id, email: user.email }, input);
    return r.ok ? { ...r, signedIn: true, email: user.email } : r;
  }
  return registerWithEmail(audience, input);
}

/** A student books the summit and/or the workshop day. */
export async function bookAction(input: unknown): Promise<BookActionResult> {
  return bookAs("student", input);
}

/** A parent books the summit (and the bus). */
export async function bookParentAction(input: unknown): Promise<BookActionResult> {
  return bookAs("parent", input);
}

/** A staff member registers for the workshop day with a staff code. */
export async function bookStaffAction(input: unknown): Promise<BookActionResult> {
  return bookAs("staff", input);
}

/**
 * One-step registration: the email comes with the rest of the form. No
 * verification link or code; the confirmation email carries a personal
 * "Open my ticket" link for coming back later.
 */
async function registerWithEmail(audience: Audience, input: unknown): Promise<BookActionResult> {
  const rawEmail = typeof input === "object" && input !== null ? (input as { email?: unknown }).email : undefined;
  const parsedEmail = emailSchema.safeParse(rawEmail ?? "");
  // Check every other field first (with no account yet) so one submit shows every problem.
  const preview = await previewFor(audience, input);
  if (!parsedEmail.success || !preview.success) {
    const fieldErrors = preview.success ? {} : toFieldErrors(preview.error.issues);
    if (fieldErrors.wantSummit && audience === "parent") return { ok: false, formError: "closed", day: "summit" };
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

  const r = await BOOKERS[audience]({ id: account.userId, email: account.email }, input);
  if (!r.ok) {
    // Don't leave an empty account behind when the booking itself failed.
    if (account.created) await adminClient().auth.admin.deleteUser(account.userId).catch(() => null);
    return r;
  }
  // Only a brand-new account is signed in here; an existing one gets back in
  // through the ticket link in the email it just received.
  const session = account.created ? await startSession(account.email) : null;
  const signedIn = session?.signedIn === true;
  const handoff = session && !session.signedIn ? (session.handoff ?? undefined) : undefined;
  log.info("guest.registered", { created: account.created, signedIn, handoff: !!handoff });
  return { ...r, signedIn, email: account.email, ...(handoff ? { handoff } : {}) };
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
    // A day the student holds doesn't allow the new grade (profiles_grade_guard).
    if (/grade_locked/.test(error.message)) return { ok: false, fieldErrors: { schoolYear: "grade_locked" } };
    log.error("profile.update_failed", { error: error.message });
    return { ok: false, formError: "failed" };
  }
  revalidatePath("/dashboard");
  return { ok: true };
}

/** A parent edits their own details (not their child's email, which the parent limit counted). */
export async function updateParentProfileAction(input: unknown): Promise<ProfileActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, formError: "auth" };
  const parsed = parentFieldsSchema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: toFieldErrors(parsed.error.issues) };
  const limit = await rateLimit("profile", user.id);
  if (!limit.allowed) return { ok: false, formError: "rate_limited" };

  const d = parsed.data;
  const supabase = await createUserClient();
  const { error } = await supabase
    .from("profiles")
    .update({
      full_name: d.fullName,
      phone: d.phone,
      governorate: d.governorate,
      relation: d.relation,
      child_name: d.childName,
      child_school: d.childSchool,
      child_grade: d.childGrade,
      occupation: d.occupation,
      education_level: d.educationLevel,
      heard_from: d.heardFrom,
      interests: d.interests.length ? d.interests : null,
      marketing_opt_in: d.marketingOptIn,
    })
    .eq("id", user.id)
    .eq("attendee_type", "parent");
  if (error) {
    log.error("profile.parent_update_failed", { error: error.message });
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
    case "transport_full":
      return { ok: false, fieldErrors: { transportPointId: "transport_point_full" } };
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

export type LinkResendResult = { outcome: "sent" | "rate_limited" | "failed" };

/**
 * "Email my ticket link again" on the screen after registering, for a
 * student who isn't signed in on this device. Only ever emails the address's
 * owner, and answers the same whether or not the address is registered.
 */
export async function resendTicketLinkAction(rawEmail: unknown): Promise<LinkResendResult> {
  if (!isBackendConfigured() || !isEmailConfigured()) return { outcome: "failed" };
  const parsed = emailSchema.safeParse(rawEmail ?? "");
  if (!parsed.success) return { outcome: "failed" };
  const email = parsed.data;
  if (await isLikelyBot("registration.resend_link")) return { outcome: "failed" };

  const [byIp, byEmail] = await Promise.all([rateLimit("linkResendIp", await clientIp()), rateLimit("resend", `email:${email}`)]);
  if (!byIp.allowed || !byEmail.allowed) return { outcome: "rate_limited" };

  const db = adminClient();
  const { data: profile } = await db.from("profiles").select("id, email").eq("email", email).limit(1).maybeSingle();
  if (!profile) return { outcome: "sent" };
  const { data: ticket } = await db
    .from("tickets")
    .select("id")
    .eq("user_id", profile.id)
    .in("status", ["active", "checked_in", "pending_payment"])
    .limit(1)
    .maybeSingle();
  if (!ticket) return { outcome: "sent" };

  const ok = await sendTicketLinkEmail(profile.email, await ticketLinkUrl(profile.id), await getLocale());
  log.info("guest.link_resent", { ok });
  return { outcome: ok ? "sent" : "failed" };
}

export type PromoActionResult =
  | { ok: true; discount: PromoDiscount }
  | { ok: false; error: PromoProblem };

type PromoProblem = "promo_invalid" | "promo_expired" | "promo_used_up" | "promo_already_used" | "promo_staff_code" | "rate_limited" | "failed";

/** Cleans a typed code and applies the shared limits, before asking the database about it. */
async function promoRequest(input: unknown): Promise<{ code: string; userId: string | null } | { error: PromoProblem }> {
  if (!isBackendConfigured()) return { error: "failed" };
  const parsed = promoCodeInputSchema.safeParse(input);
  if (!parsed.success || !parsed.data) return { error: "promo_invalid" };
  if (await isLikelyBot("promo.check")) return { error: "failed" };
  const user = await getCurrentUser();
  const limit = await rateLimit("promoCheck", user?.id ?? (await clientIp()));
  if (!limit.allowed) return { error: "rate_limited" };
  return { code: parsed.data, userId: user?.id ?? null };
}

/** The booking form's "Apply" button: checks a school promo code and returns its discount. */
export async function checkPromoAction(input: unknown): Promise<PromoActionResult> {
  const req = await promoRequest(input);
  if ("error" in req) return { ok: false, error: req.error };
  const r = await checkPromoCode(req.userId, req.code);
  if (r.outcome === "valid") return { ok: true, discount: r.discount };
  if (r.outcome === "error") return { ok: false, error: "failed" };
  return { ok: false, error: `promo_${r.outcome}` };
}

export type StaffCodeResult = { ok: true; code: string; busPrice: number } | { ok: false; error: PromoProblem };

/** The staff form's first step: checks a staff code and returns the bus price it gives. */
export async function checkStaffCodeAction(input: unknown): Promise<StaffCodeResult> {
  const req = await promoRequest(input);
  if ("error" in req) return { ok: false, error: req.error };
  const r = await checkStaffCode(req.userId, req.code);
  if (r.outcome === "valid") return { ok: true, code: r.code, busPrice: r.busPrice };
  if (r.outcome === "error") return { ok: false, error: "failed" };
  return { ok: false, error: `promo_${r.outcome}` };
}
