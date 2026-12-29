"use server";

import { revalidatePath, updateTag } from "next/cache";
import { after } from "next/server";
import { ADMIN_RESEND_COOLDOWN_SECONDS } from "@/lib/constants";
import { isEmailConfigured } from "@/lib/env";
import { fromCairoLocalInput } from "@/lib/format";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/security/rate-limit";
import { resetStaffPassword, saveStaffMember, setTicketStatus, setUserRole, updateEventSettings } from "@/lib/services/admin";
import { normalizePermissions } from "@/lib/staff-permissions";
import { authorize } from "@/lib/services/auth";
import { deleteFaculty, reviewOrder, saveFaculty, savePackagePrices, savePaymentSettings, saveStaffBusPrice } from "@/lib/services/booking";
import { processOutbox } from "@/lib/services/email/outbox";
import { DAYS } from "@/lib/constants";
import { EVENT_CACHE_TAG, EVENT_STATS_CACHE_TAG, getCurrentEvent, getEventForDay } from "@/lib/services/events";
import { enqueueTicketEmail } from "@/lib/services/tickets";
import { deleteTransportPoint, saveTransportPoint, setTransportChoice } from "@/lib/services/transport";
import {
  adminParentEditSchema,
  adminPaymentChoiceSchema,
  adminStaffEditSchema,
  adminStudentEditSchema,
  bookingSchemaFor,
  emailSchema,
  parentBookingSchemaFor,
  type ParentFieldsData,
  type ProfileUpdateData,
  adminTransportChoiceSchema,
  eventSettingsSchema,
  facultySchema,
  orderReviewSchema,
  packagePricesSchema,
  paymentSettingsSchema,
  roleChangeSchema,
  staffAccessSchema,
  staffBusPriceSchema,
  staffTicketSchemaFor,
  type StaffFieldsData,
  ticketActionSchema,
  toTransportChoice,
  transportPointSchema,
} from "@/lib/validation";
import { z } from "zod";
import { generatePromoCodes, normalizePromoCode, PROMO_CODE_PATTERN, promoBatchSchema, promoCodesSourceSchema } from "@/lib/promo";
import {
  addPromoCodes,
  createPromoBatch,
  deletePromoBatch,
  deletePromoCode,
  listPromoCodes,
  setPromoCodeActive,
  updatePromoBatch,
  type PromoCodeRow,
} from "@/lib/services/promo-codes";
import type { BookActionResult, TransportActionResult } from "./student";
import { bookFailure } from "@/lib/booking-outcome";
import { getLocale } from "@/lib/i18n/server";
import { adminAddAttendee, adminAddStaffTicket, type AddOutcome, adminDeleteAttendee, adminUpdateAttendee } from "@/lib/services/admin-students";
import { getBookingContext } from "@/lib/services/booking-context";

export interface AdminActionState {
  outcome: string | null;
  count?: number;
  allocated?: number;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;
  emailConfigured?: boolean;
  /** Shown once to the organiser after adding a team member or resetting a password. */
  tempPassword?: string;
  email?: string;
  /** With code_taken: the codes that already exist. */
  codes?: string[];
}

async function guard(role: "admin" | "approver" = "admin"): Promise<{ adminId: string; isAdmin: boolean } | { error: AdminActionState }> {
  const viewer = await authorize(role);
  if (!viewer) return { error: { outcome: "forbidden" } };
  const limit = await rateLimit("adminAction", viewer.user.id);
  if (!limit.allowed) return { error: { outcome: "rate_limited" } };
  return { adminId: viewer.user.id, isAdmin: viewer.isAdmin };
}

export async function ticketStatusAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = ticketActionSchema.safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await setTicketStatus(g.adminId, parsed.data.ticketId, parsed.data.action, parsed.data.reason);
  updateTag(EVENT_STATS_CACHE_TAG);
  revalidatePath("/admin", "layout");
  return { outcome: r.outcome };
}

export async function adminResendAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = ticketActionSchema.pick({ ticketId: true }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await enqueueTicketEmail(g.adminId, parsed.data.ticketId, ADMIN_RESEND_COOLDOWN_SECONDS);
  if (r.outcome === "queued" && isEmailConfigured()) {
    after(async () => {
      await processOutbox(5).catch((err) => log.error("outbox.inline_failed", { error: String(err) }));
    });
  }
  revalidatePath("/admin", "layout");
  return {
    outcome: r.outcome,
    retryAfterSeconds: r.outcome === "cooldown" ? r.retryAfterSeconds : undefined,
    emailConfigured: isEmailConfigured(),
  };
}

/** The event for a day sent by an admin form (defaults to the summit). */
async function eventFor(day: unknown) {
  const parsed = z.enum(DAYS).safeParse(day);
  return parsed.success ? getEventForDay(parsed.data) : getCurrentEvent();
}

const DATE_FIELDS = ["starts_at", "ends_at", "registration_opens_at", "registration_closes_at", "checkin_opens_at", "checkin_closes_at"] as const;

export async function saveSettingsAction(_prev: AdminActionState, formData: FormData): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const event = await eventFor(formData.get("day"));
  if (!event) return { outcome: "not_found" };

  const raw: Record<string, unknown> = {};
  for (const key of [
    "title_en",
    "title_ar",
    "description_en",
    "description_ar",
    "venue_name_en",
    "venue_name_ar",
    "venue_address_en",
    "venue_address_ar",
    "map_url",
    "capacity",
    "contact_email",
    "contact_phone",
  ]) {
    raw[key] = String(formData.get(key) ?? "");
  }
  // datetime-local inputs are Cairo wall-clock times.
  for (const key of DATE_FIELDS) {
    const v = String(formData.get(key) ?? "");
    raw[key] = v ? (fromCairoLocalInput(v) ?? "invalid") : "";
  }
  raw.time_confirmed = formData.get("time_confirmed") === "on";
  raw.registration_open = formData.get("registration_open") === "on";

  const parsed = eventSettingsSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
    return { outcome: "invalid", fieldErrors };
  }
  const r = await updateEventSettings(g.adminId, event.id, parsed.data);
  updateTag(EVENT_CACHE_TAG);
  updateTag(EVENT_STATS_CACHE_TAG);
  revalidatePath("/", "layout");
  return { outcome: r.outcome, allocated: r.allocated };
}

export async function roleAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = roleChangeSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: { email: "invalid_email" } };
  const r = await setUserRole(g.adminId, parsed.data.email, parsed.data.role, parsed.data.grant);
  revalidatePath("/admin/staff");
  return { outcome: r.outcome };
}

/** Add a team member or change what they may do ([] removes them from the team). */
export async function saveStaffAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = staffAccessSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: { email: "invalid_email" } };
  const r = await saveStaffMember(g.adminId, parsed.data.email, normalizePermissions(parsed.data.permissions), parsed.data.busIds);
  revalidatePath("/admin/staff");
  if (parsed.data.busIds) revalidatePath("/admin/buses");
  return { outcome: r.outcome, tempPassword: r.tempPassword, email: r.email };
}

/** A new one-time password for a team member, shown once to the organiser. */
export async function resetStaffPasswordAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ userId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await resetStaffPassword(g.adminId, parsed.data.userId);
  return { outcome: r.outcome, tempPassword: r.tempPassword, email: r.email };
}

function firstIssues(issues: { path: PropertyKey[]; message: string }[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of issues) out[String(i.path[0] ?? "form")] ??= i.message;
  return out;
}

/** Create or update a pickup point. */
export async function saveTransportPointAction(input: unknown, day?: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const event = await eventFor(day);
  if (!event) return { outcome: "not_found" };
  const parsed = transportPointSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  const r = await saveTransportPoint(g.adminId, event.id, parsed.data);
  revalidatePath("/", "layout");
  return { outcome: r.outcome };
}

export async function deleteTransportPointAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await deleteTransportPoint(g.adminId, parsed.data.id);
  revalidatePath("/", "layout");
  return { outcome: r.outcome, count: r.count };
}

/** Admin override of a student's transport answer (bound to the registration id). */
export async function adminSetTransportAction(registrationId: string, input: unknown): Promise<TransportActionResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, formError: g.error.outcome === "rate_limited" ? "rate_limited" : "auth" };
  const parsed = adminTransportChoiceSchema.safeParse({ ...(input as object), registrationId });
  if (!parsed.success) return { ok: false, fieldErrors: firstIssues(parsed.error.issues) };
  const choice = toTransportChoice(parsed.data);
  const r = await setTransportChoice(g.adminId, registrationId, choice.needsTransport === true, choice.transportPointId);
  revalidatePath("/admin", "layout");
  if (r.outcome === "updated") return { ok: true };
  if (r.outcome === "invalid_transport") return { ok: false, fieldErrors: { transportPointId: "transport_point_unavailable" } };
  if (r.outcome === "transport_required") return { ok: false, fieldErrors: { transportPointId: "transport_point_required" } };
  return { ok: false, formError: "failed" };
}

/* ---------------------------------------------------------------------------
 * Payments (InstaPay receipts) and the workshop's faculties
 * ------------------------------------------------------------------------- */

/** Approve / send back / cancel a booking. Approving issues the QR ticket and emails it. */
export async function reviewOrderAction(input: unknown): Promise<AdminActionState> {
  // Payment approvers may approve and send back; cancelling stays with admins.
  const g = await guard("approver");
  if ("error" in g) return g.error;
  const parsed = orderReviewSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  if (parsed.data.action === "cancel" && !g.isAdmin) return { outcome: "forbidden" };
  const r = await reviewOrder(g.adminId, parsed.data.orderId, parsed.data.action, parsed.data.note || null);
  // Approving queues the ticket email(s); sending back queues a "new receipt please" email.
  if (isEmailConfigured() && r.outcome === "updated" && parsed.data.action !== "cancel") {
    after(async () => {
      await processOutbox(5).catch((err) => log.error("outbox.inline_failed", { error: String(err) }));
    });
  }
  updateTag(EVENT_STATS_CACHE_TAG);
  revalidatePath("/admin", "layout");
  return { outcome: r.outcome === "updated" ? (parsed.data.action === "approve" ? "approved" : parsed.data.action === "reject" ? "rejected" : "cancelled") : r.outcome };
}

export async function savePricesAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = packagePricesSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  const r = await savePackagePrices(g.adminId, parsed.data);
  revalidatePath("/", "layout");
  return { outcome: r.outcome };
}

/** What staff pay for the workshop bus (applies to staff added from now on). */
export async function saveStaffBusPriceAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = staffBusPriceSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid" };
  const r = await saveStaffBusPrice(g.adminId, parsed.data);
  revalidatePath("/admin", "layout");
  return { outcome: r.outcome };
}

export async function savePaymentSettingsAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = paymentSettingsSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  const r = await savePaymentSettings(g.adminId, parsed.data);
  revalidatePath("/", "layout");
  return { outcome: r.outcome };
}

export async function saveFacultyAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const event = await getEventForDay("workshop");
  if (!event) return { outcome: "not_found" };
  const parsed = facultySchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  const r = await saveFaculty(g.adminId, event.id, parsed.data);
  revalidatePath("/", "layout");
  return { outcome: r.outcome };
}

export async function deleteFacultyAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await deleteFaculty(g.adminId, parsed.data.id);
  revalidatePath("/", "layout");
  return { outcome: r.outcome, count: r.count };
}

/* ---------------------------------------------------------------------------
 * School promo codes (admins only)
 * ------------------------------------------------------------------------- */

function promoExpiry(value: string): string | null | "invalid" {
  if (!value) return null;
  return fromCairoLocalInput(value) ?? "invalid";
}

function promoResult(r: { outcome: string; count?: number; field?: string; codes?: string[] }): AdminActionState {
  if (r.outcome === "invalid") return { outcome: "invalid", fieldErrors: { [r.field ?? "form"]: "required" } };
  return { outcome: r.outcome, count: r.count, codes: r.codes };
}

/**
 * Creates a promo code: the name the organiser types is the code students
 * enter (e.g. TAJAN-BOUSLA), usable by up to `uses_per_code` students, each once.
 */
export async function createPromoBatchAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const batch = promoBatchSchema.safeParse(input);
  if (!batch.success) return { outcome: "invalid", fieldErrors: firstIssues(batch.error.issues) };
  const code = normalizePromoCode(batch.data.name);
  if (!PROMO_CODE_PATTERN.test(code)) return { outcome: "invalid", fieldErrors: { name: "promo_code_format" } };
  const expires = promoExpiry(batch.data.expires_at);
  if (expires === "invalid") return { outcome: "invalid", fieldErrors: { expires_at: "invalid_date" } };
  const r = await createPromoBatch(g.adminId, { ...batch.data, name: code }, expires, [code]);
  revalidatePath("/admin/promo-codes");
  if (r.outcome === "code_taken") return { outcome: "invalid", fieldErrors: { name: "promo_code_taken" } };
  return { ...promoResult(r), codes: r.outcome === "created" ? [code] : undefined };
}

export async function updatePromoBatchAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const id = z.object({ id: z.uuid() }).safeParse(input);
  const batch = promoBatchSchema.safeParse(input);
  if (!id.success) return { outcome: "bad_request" };
  if (!batch.success) return { outcome: "invalid", fieldErrors: firstIssues(batch.error.issues) };
  const expires = promoExpiry(batch.data.expires_at);
  if (expires === "invalid") return { outcome: "invalid", fieldErrors: { expires_at: "invalid_date" } };
  const r = await updatePromoBatch(g.adminId, id.data.id, batch.data, expires);
  revalidatePath("/admin/promo-codes");
  return promoResult(r);
}

export async function addPromoCodesAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const obj = (typeof input === "object" && input ? input : {}) as { source?: unknown };
  const id = z.object({ id: z.uuid() }).safeParse(input);
  const source = promoCodesSourceSchema.safeParse(obj.source);
  if (!id.success) return { outcome: "bad_request" };
  if (!source.success) return { outcome: "invalid", fieldErrors: firstIssues(source.error.issues) };
  const make = () => (source.data.mode === "generate" ? generatePromoCodes(source.data.count, source.data.prefix) : source.data.codes);
  let r = await addPromoCodes(g.adminId, id.data.id, make());
  if (r.outcome === "code_taken" && source.data.mode === "generate") r = await addPromoCodes(g.adminId, id.data.id, make());
  revalidatePath("/admin/promo-codes");
  return promoResult(r);
}

export async function deletePromoBatchAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await deletePromoBatch(g.adminId, parsed.data.id);
  revalidatePath("/admin/promo-codes");
  return promoResult(r);
}

export async function setPromoCodeActiveAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid(), active: z.boolean() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await setPromoCodeActive(g.adminId, parsed.data.id, parsed.data.active);
  revalidatePath("/admin/promo-codes");
  return promoResult(r);
}

export async function deletePromoCodeAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await deletePromoCode(g.adminId, parsed.data.id);
  revalidatePath("/admin/promo-codes");
  return promoResult(r);
}

/** The codes of one list, for the expanded list on the admin screen. */
export async function listPromoCodesAction(input: unknown): Promise<PromoCodeRow[] | null> {
  const viewer = await authorize("admin");
  if (!viewer) return null;
  const parsed = z.object({ id: z.uuid() }).safeParse(input);
  if (!parsed.success) return null;
  return listPromoCodes(parsed.data.id);
}

/* ---------------------------------------------------------------------------
 * Students and parents: add, edit, delete (full admins only)
 * ------------------------------------------------------------------------- */

export type AdminAddResult = BookActionResult & { registrationId?: string | null };

/**
 * An admin adds a student or parent by hand. Same checks as the public form
 * (window, capacity, buses, faculties, price). `payment` "paid" issues the
 * ticket right away; "later" sends the usual InstaPay payment email.
 */
export async function adminAddAttendeeAction(audience: unknown, input: unknown): Promise<AdminAddResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, formError: g.error.outcome === "rate_limited" ? "rate_limited" : "auth" };
  const who = audience === "parent" ? "parent" : "student";
  const raw = (typeof input === "object" && input !== null ? input : {}) as Record<string, unknown>;
  const { options } = await getBookingContext(null);
  const schema = who === "parent" ? parentBookingSchemaFor(options) : bookingSchemaFor(options);
  const parsed = schema.safeParse(raw);
  const email = emailSchema.safeParse(raw.email ?? "");
  if (!parsed.success || !email.success) {
    const fieldErrors = parsed.success ? {} : firstIssues(parsed.error.issues);
    if (fieldErrors.wantSummit && who === "parent") return { ok: false, formError: "closed", day: "summit" };
    if (!email.success) fieldErrors.email = raw.email ? "invalid_email" : "required";
    return { ok: false, fieldErrors };
  }
  const paid = adminPaymentChoiceSchema.parse(raw.payment) === "paid";
  return addResult(await adminAddAttendee(g.adminId, who, email.data, parsed.data, paid, await getLocale()));
}

/** An admin adds a staff member to the workshop day: free, paying only for the bus. */
export async function adminAddStaffTicketAction(input: unknown): Promise<AdminAddResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, formError: g.error.outcome === "rate_limited" ? "rate_limited" : "auth" };
  const { options } = await getBookingContext(null);
  const parsed = staffTicketSchemaFor(options.workshopTransport).safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: firstIssues(parsed.error.issues) };
  const paid = (input as { payment?: unknown }).payment === "paid";
  return addResult(await adminAddStaffTicket(g.adminId, parsed.data, paid, await getLocale()));
}

/** What the "add" forms show for an outcome; sends the queued email when it worked. */
function addResult(r: AddOutcome): AdminAddResult {
  switch (r.outcome) {
    case "booked":
      if (isEmailConfigured()) {
        after(async () => {
          await processOutbox(5).catch((err) => log.error("outbox.inline_failed", { error: String(err) }));
        });
      }
      updateTag(EVENT_STATS_CACHE_TAG);
      revalidatePath("/admin", "layout");
      return { ok: true, orderStatus: r.orderStatus, signedIn: false, email: r.email, registrationId: r.registrationId };
    case "email_registered":
      return { ok: false, formError: "email_registered", email: r.email, registrationId: r.registrationId };
    case "staff_account":
      return { ok: false, fieldErrors: { email: "staff_account" } };
    case "account_failed":
      return { ok: false, formError: "failed" };
    default:
      return bookFailure(r.result);
  }
}

export type AdminEditResult =
  | { ok: true; emailChanged: boolean; ticketEmailQueued: boolean }
  | { ok: false; fieldErrors?: Record<string, string>; formError?: string };

/** An admin edits a student's or parent's details (bound to the registration id). */
export async function adminUpdateAttendeeAction(registrationId: string, audience: unknown, input: unknown): Promise<AdminEditResult> {
  const g = await guard();
  if ("error" in g) return { ok: false, formError: g.error.outcome ?? "forbidden" };
  if (!z.uuid().safeParse(registrationId).success) return { ok: false, formError: "bad_request" };
  const schema = audience === "parent" ? adminParentEditSchema : audience === "staff" ? adminStaffEditSchema : adminStudentEditSchema;
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, fieldErrors: firstIssues(parsed.error.issues) };
  const { email, ...fields } = parsed.data;
  const r = await adminUpdateAttendee(
    g.adminId,
    registrationId,
    audience === "parent"
      ? { email, audience: "parent", fields: fields as ParentFieldsData }
      : audience === "staff"
        ? { email, audience: "staff", fields: fields as Omit<StaffFieldsData, "email"> }
        : { email, audience: "student", fields: fields as ProfileUpdateData },
  );
  if (r.outcome === "updated") {
    if (r.ticketEmailQueued && isEmailConfigured()) {
      after(async () => {
        await processOutbox(5).catch((err) => log.error("outbox.inline_failed", { error: String(err) }));
      });
    }
    revalidatePath("/admin", "layout");
    return { ok: true, emailChanged: r.emailChanged, ticketEmailQueued: r.ticketEmailQueued };
  }
  if (r.outcome === "email_taken") return { ok: false, fieldErrors: { email: "email_taken" } };
  if (r.outcome === "staff_account") return { ok: false, fieldErrors: { email: "staff_email_locked" } };
  if (r.outcome === "grade_locked") return { ok: false, fieldErrors: { schoolYear: "grade_locked" } };
  return { ok: false, formError: r.outcome };
}

/** Deletes a student or parent with every booking, payment and receipt. */
export async function adminDeleteAttendeeAction(input: unknown): Promise<AdminActionState> {
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = z.object({ registrationId: z.uuid() }).safeParse(input);
  if (!parsed.success) return { outcome: "bad_request" };
  const r = await adminDeleteAttendee(g.adminId, parsed.data.registrationId);
  if (r.outcome === "deleted") {
    updateTag(EVENT_STATS_CACHE_TAG);
    revalidatePath("/admin", "layout");
    return { outcome: "deleted_student", email: r.email };
  }
  return { outcome: r.outcome === "staff_account" ? "staff_account" : r.outcome };
}
