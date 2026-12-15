"use server";

import { revalidatePath, updateTag } from "next/cache";
import { after } from "next/server";
import { ADMIN_RESEND_COOLDOWN_SECONDS } from "@/lib/constants";
import { isEmailConfigured } from "@/lib/env";
import { fromCairoLocalInput } from "@/lib/format";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/security/rate-limit";
import { setTicketStatus, setUserRole, updateEventSettings } from "@/lib/services/admin";
import { authorize } from "@/lib/services/auth";
import { deleteFaculty, reviewOrder, saveFaculty, savePackagePrices, savePaymentSettings } from "@/lib/services/booking";
import { processOutbox } from "@/lib/services/email/outbox";
import { DAYS } from "@/lib/constants";
import { EVENT_CACHE_TAG, EVENT_STATS_CACHE_TAG, getCurrentEvent, getEventForDay } from "@/lib/services/events";
import { enqueueTicketEmail } from "@/lib/services/tickets";
import { deleteTransportPoint, saveTransportPoint, setTransportChoice } from "@/lib/services/transport";
import {
  adminTransportChoiceSchema,
  eventSettingsSchema,
  facultySchema,
  orderReviewSchema,
  packagePricesSchema,
  paymentSettingsSchema,
  roleChangeSchema,
  ticketActionSchema,
  toTransportChoice,
  transportPointSchema,
} from "@/lib/validation";
import { z } from "zod";
import type { TransportActionResult } from "./student";

export interface AdminActionState {
  outcome: string | null;
  count?: number;
  allocated?: number;
  retryAfterSeconds?: number;
  fieldErrors?: Record<string, string>;
  emailConfigured?: boolean;
}

async function guard(): Promise<{ adminId: string } | { error: AdminActionState }> {
  const viewer = await authorize("admin");
  if (!viewer) return { error: { outcome: "forbidden" } };
  const limit = await rateLimit("adminAction", viewer.user.id);
  if (!limit.allowed) return { error: { outcome: "rate_limited" } };
  return { adminId: viewer.user.id };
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
  const g = await guard();
  if ("error" in g) return g.error;
  const parsed = orderReviewSchema.safeParse(input);
  if (!parsed.success) return { outcome: "invalid", fieldErrors: firstIssues(parsed.error.issues) };
  const { orderId, ...review } = parsed.data;
  const r = await reviewOrder(g.adminId, orderId, review);
  // Approving queues the ticket email(s); sending back queues a "new receipt please" email.
  if (isEmailConfigured() && r.outcome === "updated" && parsed.data.action !== "cancel") {
    after(async () => {
      await processOutbox(5).catch((err) => log.error("outbox.inline_failed", { error: String(err) }));
    });
  }
  updateTag(EVENT_STATS_CACHE_TAG);
  revalidatePath("/admin", "layout");
  if (r.outcome !== "updated") {
    // The reviewer's check didn't match what the student gave: point at the field.
    const field: Record<string, string> = {
      reference_mismatch: "checkTail",
      amount_short: "checkAmount",
      check_required: review.action === "approve" && !review.checkTail ? "checkTail" : "checkAmount",
      note_required: "note",
      reason_required: "reason",
    };
    return field[r.outcome] ? { outcome: "invalid", fieldErrors: { [field[r.outcome]]: r.outcome } } : { outcome: r.outcome };
  }
  return { outcome: review.action === "approve" ? "approved" : review.action === "reject" ? "rejected" : "cancelled" };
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
