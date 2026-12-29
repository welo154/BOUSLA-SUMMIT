import "server-only";
import { randomUUID } from "node:crypto";
import { cache } from "react";
import type { AttendeeType, Day, Locale, OrderStatus } from "@/lib/constants";
import { isBackendConfigured } from "@/lib/env";
import { log } from "@/lib/log";
import type { DaySelection, TicketPackage } from "@/lib/pricing";
import { ticketKeys } from "@/lib/security/keys";
import { encryptToken, generateAdmissionToken, generateReference, hashToken, toByteaHex } from "@/lib/security/tickets";
import { adminClient } from "@/lib/supabase/admin";
import {
  dayChoice,
  type BookingData,
  type FacultyInput,
  type OrderFilters,
  type ParentBookingData,
  type PaymentSettingsInput,
  type StaffTicketData,
} from "@/lib/validation";
import type { EventRow } from "./events";

/*
 * Workshop day + paid tickets. Every function that changes data goes through
 * a SECURITY DEFINER database function that re-checks ownership / roles.
 * Callers must have authenticated the user (and authorized admins) first.
 */

export const RECEIPT_BUCKET = "payment-receipts";

export interface Faculty {
  id: string;
  name_en: string;
  name_ar: string;
  description_en: string | null;
  description_ar: string | null;
  specialisations_en: string | null;
  specialisations_ar: string | null;
  capacity: number | null;
  sort_order: number;
  is_active: boolean;
  /** Seats taken (paid + held). */
  taken: number;
}

const FACULTY_COLUMNS =
  "id, name_en, name_ar, description_en, description_ar, specialisations_en, specialisations_ar, capacity, sort_order, is_active";

/** Faculties of the workshop day with seats taken. Students only get active ones. */
export const listFaculties = cache(async (eventId: string, includeHidden = false): Promise<Faculty[]> => {
  const db = adminClient();
  let q = db.from("faculties").select(FACULTY_COLUMNS).eq("event_id", eventId);
  if (!includeHidden) q = q.eq("is_active", true);
  const [{ data, error }, summary] = await Promise.all([
    q.order("sort_order", { ascending: true }).order("name_en", { ascending: true }),
    db.rpc("faculty_summary", { p_event_id: eventId }),
  ]);
  if (error) {
    log.error("faculties.list_failed", { error: error.message });
    return [];
  }
  const taken = (summary.data ?? {}) as Record<string, number>;
  return ((data ?? []) as Omit<Faculty, "taken">[]).map((f) => ({ ...f, taken: taken[f.id] ?? 0 }));
});

export const listPackages = cache(async (): Promise<TicketPackage[]> => {
  const { data, error } = await adminClient()
    .from("ticket_packages")
    .select("code, includes_summit, summit_bus, includes_workshop, workshop_bus, price_egp");
  if (error) {
    log.error("packages.list_failed", { error: error.message });
    return [];
  }
  return (data ?? []) as TicketPackage[];
});

/** Price list for the public landing page; empty when the backend isn't set up. */
export async function getPublicPrices(): Promise<TicketPackage[]> {
  if (!isBackendConfigured()) return [];
  try {
    return await listPackages();
  } catch {
    return [];
  }
}

export interface PaymentSettings {
  instapay_address: string | null;
  account_name: string | null;
  phone: string | null;
  notes_en: string | null;
  notes_ar: string | null;
  hold_hours: number;
  /** InstaPay "pay me" link; null until set (or before the 13 Dec upgrade). */
  payment_link: string | null;
}

const PAYMENT_SETTINGS_COLUMNS = "instapay_address, account_name, phone, notes_en, notes_ar, hold_hours";

export const getPaymentSettings = cache(async (): Promise<PaymentSettings> => {
  const db = adminClient();
  let { data, error } = await db
    .from("payment_settings")
    .select(`${PAYMENT_SETTINGS_COLUMNS}, payment_link`)
    .maybeSingle();
  // 42703: payment_link not added yet (upgrade-2026-12-13-instapay-link.sql).
  if (error?.code === "42703") ({ data, error } = await db.from("payment_settings").select(PAYMENT_SETTINGS_COLUMNS).maybeSingle());
  if (error) log.error("payments.settings_failed", { error: error.message });
  return (
    (data ? { payment_link: null, ...(data as object) } as PaymentSettings : null) ?? {
      instapay_address: null,
      account_name: null,
      phone: null,
      notes_en: null,
      notes_ar: null,
      hold_hours: 48,
      payment_link: null,
    }
  );
});

/** What staff pay for the bus. Null until upgrade-2026-12-29-staff-workshop-tickets.sql has been run. */
export async function getStaffBusPrice(): Promise<number | null> {
  const { data, error } = await adminClient().from("payment_settings").select("staff_bus_price_egp").maybeSingle();
  if (error) {
    if (error.code !== "42703") log.error("payments.staff_bus_price_failed", { error: error.message });
    return null;
  }
  return (data?.staff_bus_price_egp as number | undefined) ?? null;
}

/** False until the workshop/payments migration has been run. */
export const bookingSchemaReady = cache(async (): Promise<boolean> => {
  const { error } = await adminClient().from("ticket_packages").select("code").limit(1);
  if (!error) return true;
  log.warn("booking.schema_check_failed", { code: error.code });
  return false;
});

/* ---------------------------------------------------------------------------
 * Student side
 * ------------------------------------------------------------------------- */

export interface StudentOrder {
  id: string;
  includes_summit: boolean;
  summit_bus: boolean;
  includes_workshop: boolean;
  workshop_bus: boolean;
  amount_egp: number;
  status: OrderStatus;
  hold_expires_at: string | null;
  receipt_uploaded_at: string | null;
  review_note: string | null;
  paid_at: string | null;
  created_at: string;
  /** What a promo code took off (0 without one, or before the 21 Dec upgrade). */
  discount_egp?: number;
}

const ORDER_COLUMNS =
  "id, includes_summit, summit_bus, includes_workshop, workshop_bus, amount_egp, status, hold_expires_at, receipt_uploaded_at, review_note, paid_at, created_at";

/** The student's open (unpaid) order, if any. Expires stale holds first. */
export async function getOpenOrder(userId: string): Promise<StudentOrder | null> {
  const db = adminClient();
  await db.rpc("expire_order_holds");
  const open = (columns: string) =>
    db.from("orders").select(columns).eq("user_id", userId).in("status", ["awaiting_payment", "in_review"]).maybeSingle();
  let { data, error } = await open(`${ORDER_COLUMNS}, discount_egp`);
  // 42703: discount_egp not added yet (upgrade-2026-12-21-promo-codes.sql).
  if (error?.code === "42703") ({ data, error } = await open(ORDER_COLUMNS));
  if (error) {
    log.error("orders.open_failed", { error: error.message });
    return null;
  }
  return (data as unknown as StudentOrder | null) ?? null;
}

/** The most recent order that expired (to tell the student their hold ran out). */
export async function getLatestExpiredOrder(userId: string): Promise<StudentOrder | null> {
  const { data } = await adminClient()
    .from("orders")
    .select(ORDER_COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const o = data as StudentOrder | null;
  return o && o.status === "expired" ? o : null;
}

/** One day the student holds a ticket for. */
export interface HeldDay {
  day: Day;
  eventId: string;
  registrationId: string;
  ticketId: string;
  reference: string;
  status: string;
  needsTransport: boolean | null;
  pointId: string | null;
  facultyId: string | null;
  checkedInAt: string | null;
}

export async function getHeldDays(userId: string, events: Record<Day, EventRow | null>): Promise<HeldDay[]> {
  const ids = (["workshop", "summit"] as const).flatMap((d) => (events[d] ? [[d, events[d]!.id] as const] : []));
  if (ids.length === 0) return [];
  const { data, error } = await adminClient()
    .from("registrations")
    .select("id, event_id, needs_transport, transport_point_id, faculty_id, tickets (id, reference, status, check_ins (checked_in_at))")
    .eq("user_id", userId)
    .in(
      "event_id",
      ids.map(([, id]) => id),
    );
  if (error) {
    // Pre-migration database: no faculty column. Fall back without it.
    log.error("booking.held_days_failed", { error: error.message });
    return [];
  }
  type Row = {
    id: string;
    event_id: string;
    needs_transport: boolean | null;
    transport_point_id: string | null;
    faculty_id: string | null;
    tickets: { id: string; reference: string; status: string; check_ins: { checked_in_at: string }[] | { checked_in_at: string } | null } | null;
  };
  return ((data ?? []) as unknown as Row[])
    .filter((r) => r.tickets)
    .map((r) => {
      const day = ids.find(([, id]) => id === r.event_id)![0];
      const ci = r.tickets!.check_ins;
      const checkedInAt = Array.isArray(ci) ? (ci[0]?.checked_in_at ?? null) : (ci?.checked_in_at ?? null);
      return {
        day,
        eventId: r.event_id,
        registrationId: r.id,
        ticketId: r.tickets!.id,
        reference: r.tickets!.reference,
        status: r.tickets!.status,
        needsTransport: r.needs_transport,
        pointId: r.transport_point_id,
        facultyId: r.faculty_id,
        checkedInAt,
      };
    })
    .sort((a, b) => (a.day === b.day ? 0 : a.day === "workshop" ? -1 : 1));
}

/** Days (and buses) the student already holds a seat for (paid or free). */
export function heldSelection(days: HeldDay[]): DaySelection {
  const has = (d: Day) => days.find((x) => x.day === d && (x.status === "active" || x.status === "checked_in"));
  const s = has("summit");
  const w = has("workshop");
  return { summit: !!s, summitBus: !!s?.needsTransport, workshop: !!w, workshopBus: !!w?.needsTransport };
}

export type BookOutcome =
  | { outcome: "booked"; orderId: string; amount: number; orderStatus: "paid" | "awaiting_payment"; reference: string }
  | { outcome: "error" }
  | { outcome: string; day?: Day };

export async function bookTickets(
  user: { id: string; email: string },
  events: Record<Day, EventRow | null>,
  data: BookingData,
  transportOffered: Record<Day, boolean>,
  locale: Locale,
): Promise<BookOutcome> {
  const keys = ticketKeys();
  const summit = dayChoice(data, "summit", transportOffered.summit);
  const workshop = dayChoice(data, "workshop", transportOffered.workshop);
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = generateAdmissionToken();
    const { data: result, error } = await adminClient().rpc("book_tickets", {
      p_user_id: user.id,
      p_email: user.email,
      p_summit_event_id: events.summit?.id ?? null,
      p_workshop_event_id: events.workshop?.id ?? null,
      p_want_summit: data.wantSummit,
      p_want_workshop: data.wantWorkshop,
      p_full_name: data.fullName,
      p_school_name: data.schoolName,
      p_school_year: data.schoolYear,
      p_certificate_type: data.certificateType,
      p_governorate: data.governorate,
      p_phone: data.phone,
      p_locale: locale,
      p_marketing_opt_in: data.marketingOptIn,
      p_privacy_ack: data.privacyAck,
      p_summit_bus: summit.bus,
      p_summit_point_id: summit.pointId,
      p_workshop_bus: workshop.bus,
      p_workshop_point_id: workshop.pointId,
      p_faculty_id: data.wantWorkshop ? data.facultyId : null,
      p_reference: generateReference(),
      p_token_hash: toByteaHex(hashToken(token, keys)),
      p_token_ciphertext: encryptToken(token, user.id, keys),
      // Only sent with a code, so the site keeps working on a database
      // without the promo codes upgrade.
      ...(data.promoCode ? { p_promo_code: data.promoCode } : {}),
    });
    if (error) {
      log.error("booking.rpc_failed", { error: error.message, code: error.code });
      return { outcome: "error" };
    }
    const r = result as { outcome: string; day?: Day; order_id?: string; amount_egp?: number; order_status?: string; reference?: string };
    if (r.outcome === "retry") continue;
    if (r.outcome === "booked" && r.order_id && r.reference) {
      return {
        outcome: "booked",
        orderId: r.order_id,
        amount: r.amount_egp ?? 0,
        orderStatus: r.order_status === "paid" ? "paid" : "awaiting_payment",
        reference: r.reference,
      };
    }
    return { outcome: r.outcome, day: r.day };
  }
  log.error("booking.collision_retries_exhausted");
  return { outcome: "error" };
}

/** A parent's summit ticket (with or without the bus). Same outcomes as bookTickets, plus parent ones. */
export async function bookParentTicket(
  user: { id: string; email: string },
  summitEventId: string,
  data: ParentBookingData,
  transportOffered: boolean,
  locale: Locale,
): Promise<BookOutcome> {
  const keys = ticketKeys();
  const bus = transportOffered && data.summitBus ? data.summitBus === "yes" : null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = generateAdmissionToken();
    const { data: result, error } = await adminClient().rpc("book_parent_ticket", {
      p_user_id: user.id,
      p_email: user.email,
      p_summit_event_id: summitEventId,
      p_full_name: data.fullName,
      p_phone: data.phone,
      p_governorate: data.governorate,
      p_relation: data.relation,
      p_child_name: data.childName,
      p_child_school: data.childSchool,
      p_child_grade: data.childGrade,
      p_occupation: data.occupation,
      p_education_level: data.educationLevel,
      p_heard_from: data.heardFrom,
      p_interests: data.interests,
      p_locale: locale,
      p_marketing_opt_in: data.marketingOptIn,
      p_privacy_ack: data.privacyAck,
      p_bus: bus,
      p_point_id: bus ? data.summitPointId : null,
      p_reference: generateReference(),
      p_token_hash: toByteaHex(hashToken(token, keys)),
      p_token_ciphertext: encryptToken(token, user.id, keys),
    });
    if (error) {
      log.error("booking.parent_rpc_failed", { error: error.message, code: error.code });
      return { outcome: "error" };
    }
    const r = result as { outcome: string; day?: Day; order_id?: string; amount_egp?: number; order_status?: string; reference?: string };
    if (r.outcome === "retry") continue;
    if (r.outcome === "booked" && r.order_id && r.reference) {
      return {
        outcome: "booked",
        orderId: r.order_id,
        amount: r.amount_egp ?? 0,
        orderStatus: r.order_status === "paid" ? "paid" : "awaiting_payment",
        reference: r.reference,
      };
    }
    return { outcome: r.outcome, day: r.day };
  }
  log.error("booking.collision_retries_exhausted");
  return { outcome: "error" };
}

/** An admin's free workshop ticket for one staff member; only the bus is paid. */
export async function bookStaffTicket(
  adminId: string,
  user: { id: string; email: string },
  workshopEventId: string,
  data: StaffTicketData,
  transportOffered: boolean,
  locale: Locale,
): Promise<BookOutcome> {
  const keys = ticketKeys();
  const bus = transportOffered && data.workshopBus ? data.workshopBus === "yes" : null;
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = generateAdmissionToken();
    const { data: result, error } = await adminClient().rpc("book_staff_ticket", {
      p_admin_id: adminId,
      p_user_id: user.id,
      p_email: user.email,
      p_workshop_event_id: workshopEventId,
      p_full_name: data.fullName,
      p_phone: data.phone,
      p_locale: locale,
      p_bus: bus,
      p_point_id: bus ? data.workshopPointId : null,
      p_faculty_id: data.facultyId,
      p_reference: generateReference(),
      p_token_hash: toByteaHex(hashToken(token, keys)),
      p_token_ciphertext: encryptToken(token, user.id, keys),
    });
    if (error) {
      log.error("booking.staff_rpc_failed", { error: error.message, code: error.code });
      return { outcome: "error" };
    }
    const r = result as { outcome: string; day?: Day; order_id?: string; amount_egp?: number; order_status?: string; reference?: string };
    if (r.outcome === "retry") continue;
    if (r.outcome === "booked" && r.order_id && r.reference) {
      return {
        outcome: "booked",
        orderId: r.order_id,
        amount: r.amount_egp ?? 0,
        orderStatus: r.order_status === "paid" ? "paid" : "awaiting_payment",
        reference: r.reference,
      };
    }
    return { outcome: r.outcome, day: r.day };
  }
  log.error("booking.collision_retries_exhausted");
  return { outcome: "error" };
}

const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

/** Detects the image type from its first bytes (never trusts the client's type). */
export function sniffImage(bytes: Uint8Array): keyof typeof EXT | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return "image/png";
  if (
    bytes.length >= 12 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  )
    return "image/webp";
  return null;
}

export type ReceiptOutcome = "submitted" | "not_found" | "expired" | "invalid_state" | "invalid_file" | "error";

/** Stores the receipt privately and moves the order to review. */
export async function submitReceipt(
  userId: string,
  orderId: string,
  bytes: Uint8Array,
  payerNote: string | null,
): Promise<ReceiptOutcome> {
  const mime = sniffImage(bytes);
  if (!mime) return "invalid_file";
  const db = adminClient();
  const path = `${userId}/${orderId}/${randomUUID()}.${EXT[mime]}`;
  const upload = await db.storage.from(RECEIPT_BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
  if (upload.error) {
    log.error("receipt.upload_failed", { error: upload.error.message });
    return "error";
  }
  const { data, error } = await db.rpc("submit_payment_receipt", {
    p_user_id: userId,
    p_order_id: orderId,
    p_receipt_path: path,
    p_payer_note: payerNote,
  });
  const r = (data ?? {}) as { outcome?: string; previous_path?: string | null };
  if (error || r.outcome !== "submitted") {
    if (error) log.error("receipt.submit_failed", { error: error.message });
    await db.storage.from(RECEIPT_BUCKET).remove([path]);
    if (r.outcome === "not_found" || r.outcome === "expired" || r.outcome === "invalid_state") return r.outcome;
    return "error";
  }
  // A replaced receipt is no longer needed.
  if (r.previous_path) await db.storage.from(RECEIPT_BUCKET).remove([r.previous_path]);
  return "submitted";
}

/* ---------------------------------------------------------------------------
 * Admin side (caller must be authorized as admin)
 * ------------------------------------------------------------------------- */

export interface OrderRow {
  order_id: string;
  user_id: string;
  includes_summit: boolean;
  summit_bus: boolean;
  includes_workshop: boolean;
  workshop_bus: boolean;
  amount_egp: number;
  status: OrderStatus;
  hold_expires_at: string | null;
  receipt_path: string | null;
  receipt_uploaded_at: string | null;
  payer_note: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  paid_at: string | null;
  created_at: string;
  full_name: string;
  email: string;
  phone: string | null;
  school_name: string | null;
  school_year: string | null;
  reference: string | null;
  /** "parent" for parents, "staff" for staff (null before the 15 Dec upgrade). */
  attendee_type?: AttendeeType | null;
  /** School promo code used, and what it took off (absent before the 21 Dec upgrade). */
  promo_code?: string | null;
  discount_egp?: number;
}

export const ORDERS_PAGE_SIZE = 20;

export async function listOrders(filters: OrderFilters) {
  const db = adminClient();
  await db.rpc("expire_order_holds");
  const from = (filters.page - 1) * ORDERS_PAGE_SIZE;
  let q = db.from("admin_orders").select("*", { count: "exact" });
  if (filters.status) q = q.eq("status", filters.status);
  if (filters.q) {
    const safe = filters.q.replace(/["\\%_*]/g, " ").replace(/\s+/g, " ").trim();
    q = q.or(["full_name", "email", "phone", "reference"].map((c) => `${c}.ilike."%${safe}%"`).join(","));
  }
  // Receipts waiting for a decision first, oldest first (first come, first served).
  const { data, error, count } = await q
    .order("receipt_uploaded_at", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false })
    .range(from, from + ORDERS_PAGE_SIZE - 1);
  if (error) {
    log.error("orders.list_failed", { error: error.message });
    throw new Error("Could not load payments");
  }
  return {
    rows: (data ?? []) as OrderRow[],
    total: count ?? 0,
    pages: Math.max(1, Math.ceil((count ?? 0) / ORDERS_PAGE_SIZE)),
  };
}

export interface PaymentStats {
  awaiting_payment: number;
  in_review: number;
  paid: number;
  revenue_egp: number;
  pending_egp: number;
}

export async function getPaymentStats(): Promise<PaymentStats | null> {
  const { data, error } = await adminClient().rpc("payment_stats");
  if (error) {
    log.error("payments.stats_failed", { error: error.message });
    return null;
  }
  return data as PaymentStats;
}

export async function reviewOrder(adminId: string, orderId: string, action: "approve" | "reject" | "cancel", note: string | null) {
  const { data, error } = await adminClient().rpc("review_order", {
    p_admin_id: adminId,
    p_order_id: orderId,
    p_action: action,
    p_note: note,
  });
  if (error) {
    log.error("orders.review_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as { outcome: string; order_status?: string };
}

/** Receipt image bytes for the admin viewer (streamed through our origin). */
export async function readReceipt(orderId: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const db = adminClient();
  const { data: order } = await db.from("orders").select("receipt_path").eq("id", orderId).maybeSingle();
  const path = order?.receipt_path as string | null | undefined;
  if (!path) return null;
  const { data, error } = await db.storage.from(RECEIPT_BUCKET).download(path);
  if (error || !data) {
    log.error("receipt.download_failed", { error: error?.message ?? "missing" });
    return null;
  }
  const bytes = await data.arrayBuffer();
  const type = sniffImage(new Uint8Array(bytes.slice(0, 16)));
  return type ? { bytes, type } : null;
}

export async function savePackagePrices(adminId: string, prices: Record<string, number>) {
  const { data, error } = await adminClient().rpc("save_package_prices", { p_admin_id: adminId, p_prices: prices });
  if (error) {
    log.error("packages.save_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as { outcome: string };
}

export async function saveStaffBusPrice(adminId: string, price: number) {
  const { data, error } = await adminClient().rpc("save_staff_bus_price", { p_admin_id: adminId, p_price: price });
  if (error) {
    log.error("payments.save_staff_bus_price_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as { outcome: string };
}

export async function savePaymentSettings(adminId: string, input: PaymentSettingsInput) {
  const { data, error } = await adminClient().rpc("save_payment_settings", { p_admin_id: adminId, p_data: input });
  if (error) {
    log.error("payments.save_settings_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as { outcome: string };
}

export async function saveFaculty(adminId: string, eventId: string, input: FacultyInput) {
  const { id, ...rest } = input;
  const { data, error } = await adminClient().rpc("save_faculty", {
    p_admin_id: adminId,
    p_event_id: eventId,
    p_faculty_id: id ?? null,
    p_data: rest,
  });
  if (error) {
    log.error("faculties.save_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as { outcome: string; id?: string };
}

export async function deleteFaculty(adminId: string, facultyId: string) {
  const { data, error } = await adminClient().rpc("delete_faculty", { p_admin_id: adminId, p_faculty_id: facultyId });
  if (error) {
    log.error("faculties.delete_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as { outcome: string; count?: number };
}
