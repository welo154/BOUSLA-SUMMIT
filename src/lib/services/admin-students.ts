import "server-only";
import type { AttendeeType, Locale } from "@/lib/constants";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import type { BookingData, ParentBookingData, ParentFieldsData, ProfileUpdateData, StaffFieldsData, StaffTicketData } from "@/lib/validation";
import { bookParentTicket, bookStaffTicket, bookTickets, getOpenOrder, RECEIPT_BUCKET, reviewOrder, type BookOutcome } from "./booking";
import { getBookingContext } from "./booking-context";
import { findOrCreateStudentAccount, hasStaffRole } from "./student-access";
import { enqueueTicketEmail } from "./tickets";

/*
 * Students, parents and staff tickets managed by a full admin: add one by hand,
 * edit their details (email included) and delete them with everything they booked.
 *
 * Every function assumes the caller was ALREADY authorized as a full admin
 * (server action → authorize("admin")). Bookings go through the same
 * database functions as the public form, so capacity, the registration
 * window, buses, faculties and prices are checked exactly the same way.
 */

export type AddOutcome =
  | { outcome: "booked"; orderStatus: "paid" | "awaiting_payment"; registrationId: string | null; email: string }
  /** The email already has a booking or a payment waiting: open that student instead. */
  | { outcome: "email_registered"; registrationId: string | null; email: string }
  /** The email belongs to a team member (staff, approver or admin). */
  | { outcome: "staff_account" }
  | { outcome: "account_failed" }
  | { outcome: "booking_failed"; result: BookOutcome };

/** The newest registration of an account (to link the admin to it). */
async function latestRegistrationId(userId: string): Promise<string | null> {
  const { data } = await adminClient()
    .from("registrations")
    .select("id")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/**
 * Books for an email typed by an admin. A new email gets an account; an
 * existing one is only booked when it holds nothing yet. `paid` marks the
 * order as paid right away (the ticket is issued and emailed); otherwise the
 * student gets the usual "pay with InstaPay" email.
 */
export async function adminAddAttendee(
  adminId: string,
  audience: "student" | "parent",
  email: string,
  data: BookingData | ParentBookingData,
  paid: boolean,
  locale: Locale,
): Promise<AddOutcome> {
  const account = await findOrCreateStudentAccount(email);
  if (!account) return { outcome: "account_failed" };

  if (!account.created) {
    if (await hasStaffRole(account.userId)) return { outcome: "staff_account" };
    const [ctx, open] = await Promise.all([getBookingContext(account.userId), getOpenOrder(account.userId)]);
    if (open || ctx.held.some((h) => h.status !== "cancelled" && h.status !== "revoked")) {
      return { outcome: "email_registered", registrationId: await latestRegistrationId(account.userId), email: account.email };
    }
  }

  const ctx = await getBookingContext(account.userId);
  const user = { id: account.userId, email: account.email };
  const result =
    audience === "parent"
      ? ctx.events.summit
        ? await bookParentTicket(user, ctx.events.summit.id, data as ParentBookingData, ctx.options.summitTransport, locale)
        : ({ outcome: "event_not_found", day: "summit" } as const)
      : await bookTickets(
          user,
          ctx.events,
          {
            ...(data as BookingData),
            wantSummit: (data as BookingData).wantSummit && ctx.options.summitOpen,
            wantWorkshop: (data as BookingData).wantWorkshop && ctx.options.workshopOpen,
          },
          { summit: ctx.options.summitTransport, workshop: ctx.options.workshopTransport },
          locale,
        );

  if (result.outcome !== "booked" || !("orderId" in result)) {
    // Don't leave an empty account behind when the booking itself failed.
    if (account.created) await adminClient().auth.admin.deleteUser(account.userId).catch(() => null);
    return { outcome: "booking_failed", result };
  }

  const orderStatus = paid ? await settleOrder(adminId, result) : result.orderStatus;

  await writeStudentAudit(adminId, "student.create", account.userId, {
    email: account.email,
    audience,
    reference: result.reference,
    amount_egp: result.amount,
    marked_paid: paid && orderStatus === "paid",
  });
  return { outcome: "booked", orderStatus, registrationId: await latestRegistrationId(account.userId), email: account.email };
}

/** Marks a booking an admin just made as paid. Returns the order's status afterwards. */
async function settleOrder(adminId: string, booked: { orderId: string; orderStatus: "paid" | "awaiting_payment" }) {
  if (booked.orderStatus === "paid") return "paid";
  // Drop the "please pay" email before it goes out: the ticket email replaces it.
  await adminClient()
    .from("email_outbox")
    .delete()
    .eq("idempotency_key", `payment_pending:${booked.orderId}`)
    .eq("status", "pending");
  const review = await reviewOrder(adminId, booked.orderId, "approve", "Added and marked as paid by an admin");
  if (review.outcome === "updated") return "paid";
  log.error("admin.add_approve_failed", { outcome: review.outcome });
  return "awaiting_payment";
}

/**
 * Gives a staff member a free workshop ticket. Unlike students, the email may
 * belong to a team member (their account and permissions stay as they are).
 */
export async function adminAddStaffTicket(adminId: string, data: StaffTicketData, paid: boolean, locale: Locale): Promise<AddOutcome> {
  const account = await findOrCreateStudentAccount(data.email);
  if (!account) return { outcome: "account_failed" };

  const ctx = await getBookingContext(account.userId);
  const result = ctx.events.workshop
    ? await bookStaffTicket(
        adminId,
        { id: account.userId, email: account.email },
        ctx.events.workshop.id,
        data,
        ctx.options.workshopTransport,
        locale,
      )
    : ({ outcome: "event_not_found", day: "workshop" } as const);

  if (result.outcome !== "booked" || !("orderId" in result)) {
    // Don't leave an empty account behind when the booking itself failed.
    if (account.created) await adminClient().auth.admin.deleteUser(account.userId).catch(() => null);
    if (["already_registered", "pending_order", "wrong_audience"].includes(result.outcome)) {
      return { outcome: "email_registered", registrationId: await latestRegistrationId(account.userId), email: account.email };
    }
    return { outcome: "booking_failed", result };
  }

  const orderStatus = paid ? await settleOrder(adminId, result) : result.orderStatus;
  await writeStudentAudit(adminId, "student.create", account.userId, {
    email: account.email,
    audience: "staff",
    reference: result.reference,
    amount_egp: result.amount,
    marked_paid: paid && result.amount > 0 && orderStatus === "paid",
  });
  return { outcome: "booked", orderStatus, registrationId: await latestRegistrationId(account.userId), email: account.email };
}

async function writeStudentAudit(actorId: string, action: string, userId: string, details: Record<string, unknown>) {
  const { error } = await adminClient()
    .from("audit_logs")
    .insert({ actor_id: actorId, action, target_type: "user", target_id: userId, details });
  if (error) log.error("admin.audit_write_failed", { error: error.message, action });
}

/** The account behind a registration, with what kind of attendee it is. */
async function ownerOf(registrationId: string): Promise<{ userId: string; email: string; attendeeType: AttendeeType } | null> {
  const db = adminClient();
  const { data: reg } = await db.from("registrations").select("user_id").eq("id", registrationId).maybeSingle();
  if (!reg) return null;
  // "*": works before and after the parents upgrade adds attendee_type.
  const { data: profile } = await db.from("profiles").select("*").eq("id", reg.user_id as string).maybeSingle();
  if (!profile) return null;
  const p = profile as { email: string; attendee_type?: string };
  return { userId: reg.user_id as string, email: p.email, attendeeType: p.attendee_type === "parent" || p.attendee_type === "staff" ? p.attendee_type : "student" };
}

export type UpdateOutcome =
  | { outcome: "updated"; emailChanged: boolean; ticketEmailQueued: boolean }
  | { outcome: "not_found" | "staff_account" | "email_taken" | "grade_locked" | "wrong_audience" | "error" };

/**
 * Saves an admin's edit of a student's or parent's details. A new email moves
 * the account (sign-in, ticket emails) to that address, retires their old
 * personal ticket link, and sends the ticket to the new address.
 */
export async function adminUpdateAttendee(
  adminId: string,
  registrationId: string,
  input: { email: string } & (
    | { audience: "student"; fields: ProfileUpdateData }
    | { audience: "parent"; fields: ParentFieldsData }
    | { audience: "staff"; fields: Omit<StaffFieldsData, "email"> }
  ),
): Promise<UpdateOutcome> {
  const owner = await ownerOf(registrationId);
  if (!owner) return { outcome: "not_found" };
  if (owner.attendeeType !== input.audience) return { outcome: "wrong_audience" };
  const db = adminClient();

  const emailChanged = input.email.toLowerCase() !== owner.email.toLowerCase();
  if (emailChanged) {
    // Team accounts sign in with their own email: never move them from here.
    if (await hasStaffRole(owner.userId)) return { outcome: "staff_account" };
    const { error } = await db.auth.admin.updateUserById(owner.userId, { email: input.email, email_confirm: true });
    if (error) {
      if (error.code === "email_exists" || error.status === 422) return { outcome: "email_taken" };
      log.error("admin.student_email_failed", { code: error.code, status: error.status });
      return { outcome: "error" };
    }
  }

  const row = profileRow(input);
  // The auth trigger copies a new email into profiles; set it here too in case it lags.
  const { error } = await db
    .from("profiles")
    .update(emailChanged ? { ...row, email: input.email } : row)
    .eq("id", owner.userId);
  if (error) {
    if (emailChanged) await db.auth.admin.updateUserById(owner.userId, { email: owner.email, email_confirm: true }).catch(() => null);
    // A day the student holds doesn't allow the new grade (profiles_grade_guard).
    if (/grade_locked/.test(error.message)) return { outcome: "grade_locked" };
    log.error("admin.student_update_failed", { error: error.message });
    return { outcome: "error" };
  }

  let ticketEmailQueued = false;
  if (emailChanged) {
    await retireTicketLink(owner.userId);
    // Emails still waiting to go out follow the new address.
    await db.from("email_outbox").update({ to_email: input.email }).eq("user_id", owner.userId).eq("status", "pending");
    const { data: ticket } = await db
      .from("tickets")
      .select("id")
      .eq("user_id", owner.userId)
      .in("status", ["active", "checked_in"])
      .limit(1)
      .maybeSingle();
    if (ticket) ticketEmailQueued = (await enqueueTicketEmail(adminId, ticket.id as string, 0)).outcome === "queued";
  }

  await writeStudentAudit(adminId, "student.update", owner.userId, {
    fields: Object.keys(row),
    ...(emailChanged ? { email_from: owner.email, email_to: input.email } : {}),
  });
  return { outcome: "updated", emailChanged, ticketEmailQueued };
}

/** The profile columns an admin's edit writes, per kind of attendee. */
function profileRow(input: Parameters<typeof adminUpdateAttendee>[2]): Record<string, unknown> {
  if (input.audience === "staff") return { full_name: input.fields.fullName, phone: input.fields.phone };
  if (input.audience === "student") {
    const f = input.fields;
    return {
      full_name: f.fullName,
      school_name: f.schoolName,
      school_year: f.schoolYear,
      governorate: f.governorate,
      phone: f.phone,
      marketing_opt_in: f.marketingOptIn,
      ...(f.certificateType ? { certificate_type: f.certificateType } : {}),
    };
  }
  const f = input.fields;
  return {
    full_name: f.fullName,
    phone: f.phone,
    governorate: f.governorate,
    relation: f.relation,
    child_name: f.childName,
    child_school: f.childSchool,
    child_grade: f.childGrade,
    occupation: f.occupation,
    education_level: f.educationLevel,
    heard_from: f.heardFrom,
    interests: f.interests.length ? f.interests : null,
    marketing_opt_in: f.marketingOptIn,
  };
}

/** Bumps the personal ticket link version so links sent to the old address stop working. */
async function retireTicketLink(userId: string) {
  const db = adminClient();
  const { data } = await db.from("profiles").select("*").eq("id", userId).maybeSingle();
  const v = (data as { ticket_link_version?: number } | null)?.ticket_link_version;
  if (typeof v !== "number") return; // Before the 14 Dec upgrade there are no links to retire.
  await db.from("profiles").update({ ticket_link_version: v + 1 }).eq("id", userId);
}

export type DeleteOutcome = { outcome: "deleted"; email: string } | { outcome: "not_found" | "staff_account" | "error" };

/**
 * Deletes a student or parent for good: their account, profile, every
 * registration and ticket (both days), orders, receipts and queued emails.
 * Seats and bus places are released. The audit log keeps who did it.
 */
export async function adminDeleteAttendee(adminId: string, registrationId: string): Promise<DeleteOutcome> {
  const owner = await ownerOf(registrationId);
  if (!owner) return { outcome: "not_found" };
  if (await hasStaffRole(owner.userId)) return { outcome: "staff_account" };
  const db = adminClient();

  const [{ data: profile }, { data: tickets }, { data: orders }] = await Promise.all([
    db.from("profiles").select("full_name").eq("id", owner.userId).maybeSingle(),
    db.from("tickets").select("reference, status, event_id").eq("user_id", owner.userId),
    db.from("orders").select("id, status, amount_egp, receipt_path").eq("user_id", owner.userId),
  ]);
  const receipts = (orders ?? []).map((o) => o.receipt_path as string | null).filter((p): p is string => !!p);

  // Written first: once the account is gone there is nothing left to describe.
  await writeStudentAudit(adminId, "student.delete", owner.userId, {
    email: owner.email,
    full_name: (profile?.full_name as string | undefined) ?? null,
    audience: owner.attendeeType,
    tickets: (tickets ?? []).map((t) => ({ reference: t.reference, status: t.status, event_id: t.event_id })),
    orders: (orders ?? []).map((o) => ({ id: o.id, status: o.status, amount_egp: o.amount_egp })),
  });

  // Everything the student owns cascades from the auth user.
  const { error } = await db.auth.admin.deleteUser(owner.userId);
  if (error) {
    log.error("admin.student_delete_failed", { code: error.code, status: error.status });
    return { outcome: "error" };
  }
  if (receipts.length > 0) {
    const { error: storageError } = await db.storage.from(RECEIPT_BUCKET).remove(receipts);
    if (storageError) log.warn("admin.student_receipts_left", { count: receipts.length });
  }
  return { outcome: "deleted", email: owner.email };
}
