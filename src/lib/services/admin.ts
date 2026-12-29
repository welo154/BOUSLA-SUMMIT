import "server-only";
import { toCsv } from "@/lib/csv";
import {
  CERTIFICATE_LABELS,
  EDUCATION_LEVEL_LABELS,
  GOVERNORATES,
  HEARD_FROM_LABELS,
  PARENT_INTEREST_LABELS,
  PARENT_RELATION_LABELS,
  SCHOOL_YEAR_LABELS,
  type AttendeeType,
  type CertificateType,
  type EducationLevel,
  type Governorate,
  type HeardFrom,
  type ParentInterest,
  type ParentRelation,
  type OrderStatus,
  type SchoolYear,
  type TicketStatus,
} from "@/lib/constants";
import type { Day } from "@/lib/constants";
import { log } from "@/lib/log";
import { generateTempPassword, normalizePermissions, STAFF_PERMISSIONS, type StaffPermission } from "@/lib/staff-permissions";
import { adminClient } from "@/lib/supabase/admin";
import type { EventSettings, StudentFilters } from "@/lib/validation";

/*
 * Every function here assumes the caller has ALREADY been authorized as an
 * admin by the server action / route (services/auth.authorize("admin")).
 * Privileged mutations additionally re-check the role inside Postgres.
 */

export const PAGE_SIZE = 25;

export interface StudentRow {
  registration_id: string;
  ticket_id: string;
  full_name: string;
  email: string;
  /** Null for parents. */
  school_name: string | null;
  school_year: SchoolYear | null;
  /** Null for staff. */
  governorate: Governorate | null;
  reference: string;
  ticket_status: TicketStatus;
  registered_at: string;
  checked_in_at: string | null;
  needs_transport: boolean | null;
  transport_point_id: string | null;
  transport_name_en: string | null;
  transport_name_ar: string | null;
  transport_pickup_time: string | null;
  certificate_type: CertificateType | null;
  faculty_name_en: string | null;
  faculty_name_ar: string | null;
  order_status: OrderStatus | null;
  amount_egp: number | null;
  attendee_type: AttendeeType;
  relation: ParentRelation | null;
  child_name: string | null;
}

const BASE_LIST_COLUMNS =
  "registration_id, ticket_id, full_name, email, school_name, school_year, governorate, reference, ticket_status, registered_at, checked_in_at";
const TRANSPORT_COLUMNS = "needs_transport, transport_point_id, transport_name_en, transport_name_ar, transport_pickup_time";
const PAYMENT_COLUMNS = "certificate_type, faculty_name_en, faculty_name_ar, order_status, amount_egp";
const TRANSPORT_LIST_COLUMNS = `${BASE_LIST_COLUMNS}, ${TRANSPORT_COLUMNS}`;
const PAYMENT_LIST_COLUMNS = `${TRANSPORT_LIST_COLUMNS}, ${PAYMENT_COLUMNS}`;
const PARENT_COLUMNS = "attendee_type, relation, child_name";
const LIST_COLUMNS = `${PAYMENT_LIST_COLUMNS}, ${PARENT_COLUMNS}`;
const NO_PARENT = { attendee_type: "student", relation: null, child_name: null } as const;

/**
 * True when a query failed because the transport migration hasn't been run
 * yet (unknown column / relation). Callers then retry without transport data
 * so the admin dashboard keeps working during the upgrade.
 */
export function isMissingTransportSchema(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === "42703" || error.code === "42P01" || error.code === "PGRST204" || error.code === "PGRST205" ||
    /transport/i.test(error.message ?? "");
}

type Loose<T> = { data: T | null; error: { code?: string; message: string } | null; count?: number | null };
type Row = Record<string, unknown>;

const NO_TRANSPORT = {
  needs_transport: null,
  transport_point_id: null,
  transport_name_en: null,
  transport_name_ar: null,
  transport_pickup_time: null,
} as const;
const NO_PAYMENT = { certificate_type: null, faculty_name_en: null, faculty_name_ar: null, order_status: null, amount_egp: null } as const;

/** Escapes a value for a PostgREST `or=(...)` filter (quoted ilike pattern). */
export function ilikeOrFilter(columns: string[], term: string): string {
  const safe = term.replace(/["\\%_*]/g, " ").replace(/\s+/g, " ").trim();
  return columns.map((c) => `${c}.ilike."%${safe}%"`).join(",");
}

function applyFilters<T extends { eq: (c: string, v: string) => T; or: (f: string) => T; is: (c: string, v: null) => T; not: (c: string, op: string, v: null) => T }>(
  query: T,
  f: StudentFilters,
): T {
  let q = query;
  if (f.q) q = q.or(ilikeOrFilter(["full_name", "email", "school_name", "reference"], f.q));
  if (f.status) q = q.eq("ticket_status", f.status);
  if (f.year) q = q.eq("school_year", f.year);
  if (f.type) q = q.eq("attendee_type", f.type);
  if (f.gov) q = q.eq("governorate", f.gov);
  if (f.checkin === "yes") q = q.not("checked_in_at", "is", null);
  if (f.checkin === "no") q = q.is("checked_in_at", null);
  if (f.transport === "yes") q = q.eq("needs_transport", "true");
  else if (f.transport === "no") q = q.eq("needs_transport", "false");
  else if (f.transport === "none") q = q.is("needs_transport", null);
  else if (f.transport) q = q.eq("transport_point_id", f.transport);
  return q;
}

export async function listStudents(eventId: string, filters: StudentFilters) {
  const from = (filters.page - 1) * PAGE_SIZE;
  const run = async (columns: string, f: StudentFilters) =>
    (await applyFilters(adminClient().from("admin_students").select(columns as "*", { count: "exact" }).eq("event_id", eventId), f)
      .order("registered_at", { ascending: false })
      .range(from, from + PAGE_SIZE - 1)) as unknown as Loose<Row[]>;
  let { data, error, count } = await run(LIST_COLUMNS, filters);
  if (isMissingParentSchema(error)) {
    // Before the parents upgrade: no attendee type (everyone is a student).
    ({ data, error, count } = await run(PAYMENT_LIST_COLUMNS, { ...filters, type: undefined }));
    if (filters.type === "parent") data = [];
  }
  if (isMissingTransportSchema(error)) {
    // Before the workshop/payments migration: no payment columns.
    ({ data, error, count } = await run(TRANSPORT_LIST_COLUMNS, { ...filters, type: undefined }));
    data = (data ?? []).map((r) => ({ ...NO_PAYMENT, ...r }));
  }
  if (isMissingTransportSchema(error)) {
    log.warn("admin.transport_schema_missing");
    ({ data, error, count } = await run(BASE_LIST_COLUMNS, { ...filters, transport: undefined, type: undefined }));
    data = (data ?? []).map((r) => ({ ...r, ...NO_TRANSPORT }));
  }
  if (error) {
    log.error("admin.list_failed", { error: error.message });
    throw new Error("Could not load students");
  }
  const rows = (data ?? []).map((r) => ({ ...NO_PARENT, ...r })) as unknown as StudentRow[];
  return { rows, total: count ?? 0, pages: Math.max(1, Math.ceil((count ?? 0) / PAGE_SIZE)) };
}

/** True when the parents upgrade (attendee_type & co.) hasn't been run yet. */
function isMissingParentSchema(error: { code?: string; message?: string } | null): boolean {
  return !!error && (error.code === "42703" || error.code === "PGRST204") && /attendee_type|relation|child_|occupation|interests|heard_from|education_level/.test(error.message ?? "");
}

export interface StudentDetail extends StudentRow {
  event_id: string;
  user_id: string;
  phone: string | null;
  marketing_opt_in: boolean;
  preferred_locale: string;
  status_reason: string | null;
  status_changed_at: string | null;
  checkin_method: string | null;
  checked_in_by: string | null;
  child_school?: string | null;
  child_grade?: SchoolYear | null;
  occupation?: string | null;
  education_level?: EducationLevel | null;
  heard_from?: HeardFrom | null;
  interests?: ParentInterest[] | null;
}

/** One registration (any day). `eventId` narrows it to one event when given. */
export async function getStudentDetail(eventId: string | null, registrationId: string) {
  const DETAIL = "event_id, user_id, phone, marketing_opt_in, preferred_locale, status_reason, status_changed_at, checkin_method, checked_in_by";
  const PARENT_DETAIL = `${PARENT_COLUMNS}, child_school, child_grade, occupation, education_level, heard_from, interests`;
  const run = async (columns: string) => {
    let q = adminClient().from("admin_students").select(`${columns}, ${DETAIL}` as "*").eq("registration_id", registrationId);
    if (eventId) q = q.eq("event_id", eventId);
    return (await q.maybeSingle()) as unknown as Loose<Row>;
  };
  let { data, error } = await run(`${PAYMENT_LIST_COLUMNS}, ${PARENT_DETAIL}`);
  if (isMissingParentSchema(error)) ({ data, error } = await run(PAYMENT_LIST_COLUMNS));
  if (isMissingTransportSchema(error)) {
    ({ data, error } = await run(TRANSPORT_LIST_COLUMNS));
    if (data) data = { ...NO_PAYMENT, ...data };
  }
  if (isMissingTransportSchema(error)) {
    ({ data, error } = await run(BASE_LIST_COLUMNS));
    if (data) data = { ...data, ...NO_TRANSPORT, ...NO_PAYMENT };
  }
  if (error) {
    log.error("admin.detail_failed", { error: error.message });
    throw new Error("Could not load student");
  }
  if (!data) return null;
  const detail = { ...NO_PARENT, ...data } as unknown as StudentDetail;
  const [audit, emails] = await Promise.all([
    adminClient()
      .from("audit_logs")
      .select("id, actor_id, action, details, created_at")
      .eq("target_type", "ticket")
      .eq("target_id", detail.ticket_id)
      .order("created_at", { ascending: false })
      .limit(50),
    adminClient()
      .from("email_outbox")
      .select("id, kind, status, attempts, created_at, sent_at, last_error")
      .eq("ticket_id", detail.ticket_id)
      .order("created_at", { ascending: false })
      .limit(20),
  ]);
  const actorEmails = await resolveUserEmails((audit.data ?? []).map((a) => a.actor_id as string | null));
  return {
    detail,
    audit: (audit.data ?? []).map((a) => ({ ...a, actor_email: a.actor_id ? (actorEmails.get(a.actor_id) ?? null) : null })),
    emails: emails.data ?? [],
  };
}

/** Looks up account emails for a small set of user ids (staff/admin actors). */
export async function resolveUserEmails(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids.filter((v): v is string => Boolean(v)))];
  const map = new Map<string, string>();
  await Promise.all(
    unique.map(async (id) => {
      const { data } = await adminClient().auth.admin.getUserById(id);
      if (data.user?.email) map.set(id, data.user.email);
    }),
  );
  return map;
}

export type AdminOutcome = { outcome: string; allocated?: number; ticket_status?: string };

export async function setTicketStatus(
  adminId: string,
  ticketId: string,
  action: "revoke" | "cancel" | "reactivate",
  reason: string | undefined,
): Promise<AdminOutcome> {
  const { data, error } = await adminClient().rpc("set_ticket_status", {
    p_admin_id: adminId,
    p_ticket_id: ticketId,
    p_action: action,
    p_reason: reason ?? null,
  });
  if (error) {
    log.error("admin.ticket_status_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as AdminOutcome;
}

export async function updateEventSettings(adminId: string, eventId: string, settings: EventSettings): Promise<AdminOutcome> {
  const { data, error } = await adminClient().rpc("update_event_settings", {
    p_admin_id: adminId,
    p_event_id: eventId,
    p_settings: settings,
  });
  if (error) {
    log.error("admin.settings_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as AdminOutcome;
}

export async function setUserRole(adminId: string, email: string, role: StaffPermission, grant: boolean): Promise<AdminOutcome> {
  const { data, error } = await adminClient().rpc("set_user_role", {
    p_admin_id: adminId,
    p_email: email,
    p_role: role,
    p_grant: grant,
  });
  if (error) {
    log.error("admin.role_failed", { error: error.message });
    return { outcome: "error" };
  }
  return data as AdminOutcome;
}

export interface StaffBus {
  id: string;
  name: string;
  plate: string | null;
  day: Day;
  moderatorId: string | null;
  moderatorEmail: string | null;
}

/** Every bus on both days, for the team screen's bus picker. Empty until buses are set up. */
export async function listBusChoices(): Promise<StaffBus[]> {
  const { data, error } = await adminClient()
    .from("buses")
    .select("id, name, plate, moderator_id, sort_order, events (kind)")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });
  if (error) {
    // Bus tracking not set up yet (upgrade not run): no picker.
    log.warn("admin.bus_choices_failed", { code: error.code });
    return [];
  }
  const rows = (data ?? []) as unknown as { id: string; name: string; plate: string | null; moderator_id: string | null; events: { kind: Day } | null }[];
  const emails = await resolveUserEmails(rows.map((r) => r.moderator_id));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    plate: r.plate,
    day: r.events?.kind ?? "summit",
    moderatorId: r.moderator_id,
    moderatorEmail: r.moderator_id ? (emails.get(r.moderator_id) ?? null) : null,
  }));
}

export interface StaffMember {
  userId: string;
  email: string;
  permissions: StaffPermission[];
  /** Buses they moderate (share the live location for), at most one per day. */
  busIds: string[];
  /** Null until they have signed in once. */
  lastSignInAt: string | null;
  addedAt: string;
}

/** Everyone with a team permission or a bus to moderate, one row per person. */
export async function listStaff(buses: StaffBus[] = []): Promise<StaffMember[]> {
  const { data, error } = await adminClient()
    .from("user_roles")
    .select("user_id, role, created_at")
    // bus_moderator follows buses.moderator_id; listed with their buses.
    .in("role", [...STAFF_PERMISSIONS, "bus_moderator"])
    .order("created_at", { ascending: true });
  if (error) throw new Error("Could not load staff");
  const byUser = new Map<string, { roles: string[]; addedAt: string }>();
  for (const r of data ?? []) {
    const entry = byUser.get(r.user_id as string) ?? { roles: [], addedAt: r.created_at as string };
    entry.roles.push(r.role as string);
    byUser.set(r.user_id as string, entry);
  }
  const users = await Promise.all(
    [...byUser.keys()].map(async (id) => {
      const { data: u } = await adminClient().auth.admin.getUserById(id);
      return [id, u.user] as const;
    }),
  );
  return users.map(([id, user]) => ({
    userId: id,
    email: user?.email ?? "—",
    permissions: normalizePermissions(byUser.get(id)!.roles),
    busIds: buses.filter((b) => b.moderatorId === id).map((b) => b.id),
    lastSignInAt: user?.last_sign_in_at ?? null,
    addedAt: byUser.get(id)!.addedAt,
  }));
}

export type StaffOutcome = { outcome: string; created?: boolean; tempPassword?: string; email?: string };

/**
 * Adds a team member (or changes what an existing one may do) in one step.
 * An email with no account yet gets one on the spot with a one-time starting
 * password that the organiser hands over themselves, so no email is sent and
 * Resend's daily limit is never touched.
 */
export async function saveStaffMember(
  adminId: string,
  email: string,
  permissions: StaffPermission[],
  /** Buses to moderate (one per day); undefined leaves their buses as they are. */
  busIds?: string[],
): Promise<StaffOutcome> {
  const db = adminClient();
  let createdId: string | null = null;
  let tempPassword: string | undefined;
  if (permissions.length > 0 || (busIds?.length ?? 0) > 0) {
    tempPassword = generateTempPassword();
    const created = await db.auth.admin.createUser({
      email,
      password: tempPassword,
      email_confirm: true,
      user_metadata: { added_as: "staff" },
    });
    if (created.data?.user) {
      createdId = created.data.user.id;
    } else {
      tempPassword = undefined;
      const err = created.error;
      const exists = err && (err.code === "email_exists" || err.code === "user_already_exists" || err.status === 422);
      if (!exists) {
        log.error("admin.staff_create_failed", { code: err?.code, status: err?.status });
        return { outcome: "error" };
      }
    }
  }

  const { data, error } = await db.rpc("set_staff_access", {
    p_admin_id: adminId,
    p_email: email,
    p_roles: permissions,
  });
  let outcome = error ? "error" : ((data as { outcome: string }).outcome ?? "error");
  if (error) log.error("admin.staff_access_failed", { error: error.message });
  if (busIds && (outcome === "updated" || outcome === "unchanged")) {
    const buses = await db.rpc("set_moderator_buses", { p_admin_id: adminId, p_email: email, p_bus_ids: busIds });
    const busOutcome = buses.error ? "error" : ((buses.data as { outcome: string }).outcome ?? "error");
    if (buses.error) log.error("admin.staff_buses_failed", { error: buses.error.message });
    if (busOutcome === "updated") outcome = "updated";
    else if (busOutcome !== "unchanged") outcome = busOutcome;
  }
  if (outcome !== "updated" && outcome !== "unchanged") {
    // Don't leave a fresh account behind if the permissions weren't saved.
    if (createdId) await db.auth.admin.deleteUser(createdId).catch(() => undefined);
    return { outcome };
  }
  if (createdId) await writeAudit(adminId, "staff.account_created", { user_id: createdId });
  return createdId ? { outcome: "created", created: true, tempPassword, email } : { outcome };
}

/**
 * Gives a team member a new one-time password (forgotten password, first
 * sign-in for an account that existed before). Only for people who hold a
 * team permission, never your own account (change that in Settings).
 */
export async function resetStaffPassword(adminId: string, userId: string): Promise<StaffOutcome> {
  if (userId === adminId) return { outcome: "forbidden" };
  const db = adminClient();
  const { data: roles, error } = await db.from("user_roles").select("role").eq("user_id", userId).in("role", [...STAFF_PERMISSIONS, "bus_moderator"]);
  if (error) return { outcome: "error" };
  if (!roles?.length) return { outcome: "not_found" };
  const tempPassword = generateTempPassword();
  const { data, error: updateError } = await db.auth.admin.updateUserById(userId, { password: tempPassword });
  if (updateError || !data.user) {
    log.error("admin.staff_password_failed", { code: updateError?.code });
    return { outcome: "error" };
  }
  await writeAudit(adminId, "staff.password_reset", { user_id: userId });
  return { outcome: "password_reset", tempPassword, email: data.user.email ?? undefined };
}

export async function listAudit(limit = 100) {
  const { data, error } = await adminClient()
    .from("audit_logs")
    .select("id, actor_id, action, target_type, target_id, details, created_at")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error("Could not load audit log");
  const emails = await resolveUserEmails((data ?? []).map((r) => r.actor_id as string | null));
  return (data ?? []).map((r) => ({ ...r, actor_email: r.actor_id ? (emails.get(r.actor_id) ?? null) : null }));
}

export async function writeAudit(actorId: string, action: string, details: Record<string, unknown> = {}) {
  const { error } = await adminClient().from("audit_logs").insert({ actor_id: actorId, action, details });
  if (error) log.error("admin.audit_write_failed", { error: error.message, action });
}

/** Full CSV export (admin only). Values are formula-injection escaped. */
export async function exportStudentsCsv(eventId: string, filters: StudentFilters): Promise<{ csv: string; count: number }> {
  const headers = [
    "Reference",
    "Full name",
    "Email",
    "Phone",
    "School",
    "School year",
    "Governorate",
    "Ticket status",
    "Registered at (UTC)",
    "Checked in at (UTC)",
    "Marketing opt-in",
    "Needs transport",
    "Pickup point",
    "Pickup point (Arabic)",
    "Pickup time",
    "Certificate",
    "Faculty",
    "Payment status",
    "Amount (EGP)",
    "Attendee type",
    "Relation",
    "Child name",
    "Child school",
    "Child grade",
    "Occupation",
    "Education",
    "Heard about Bousla from",
    "Interests",
  ];
  const rows: unknown[][] = [];
  const batch = 1000;
  const base = "reference, full_name, email, phone, school_name, school_year, governorate, ticket_status, registered_at, checked_in_at, marketing_opt_in";
  let withTransport = true;
  let withPayment = true;
  let withParents = true;
  const parentCols = "attendee_type, relation, child_name, child_school, child_grade, occupation, education_level, heard_from, interests";
  for (let from = 0; ; from += batch) {
    const run = async () =>
      (await applyFilters(
        adminClient()
          .from("admin_students")
          .select(
            (withTransport
              ? `${base}, needs_transport, transport_name_en, transport_name_ar, transport_pickup_time${withPayment ? `, ${PAYMENT_COLUMNS}` : ""}${withPayment && withParents ? `, ${parentCols}` : ""}`
              : base) as "*",
          )
          .eq("event_id", eventId),
        { ...filters, page: 1, transport: withTransport ? filters.transport : undefined, type: withParents ? filters.type : undefined },
      )
        .order("registered_at", { ascending: true })
        .range(from, from + batch - 1)) as unknown as Loose<Row[]>;
    let { data, error } = await run();
    if (withParents && isMissingParentSchema(error)) {
      withParents = false;
      ({ data, error } = await run());
    }
    if (withPayment && isMissingTransportSchema(error)) {
      withPayment = false;
      ({ data, error } = await run());
    }
    if (withTransport && isMissingTransportSchema(error)) {
      withTransport = false;
      ({ data, error } = await run());
    }
    if (error) throw new Error("Could not export students");
    for (const row of data ?? []) {
      const r: Row = { ...NO_TRANSPORT, ...NO_PAYMENT, ...NO_PARENT, ...row };
      rows.push([
        r.reference,
        r.full_name,
        r.email,
        r.phone,
        r.school_name,
        r.school_year ? (SCHOOL_YEAR_LABELS[r.school_year as SchoolYear]?.en ?? r.school_year) : null,
        GOVERNORATES[r.governorate as Governorate]?.en ?? r.governorate,
        r.ticket_status,
        r.registered_at,
        r.checked_in_at,
        r.marketing_opt_in ? "yes" : "no",
        r.needs_transport === null ? "" : r.needs_transport ? "yes" : "no",
        r.transport_name_en,
        r.transport_name_ar,
        r.transport_pickup_time ? String(r.transport_pickup_time).slice(0, 5) : null,
        r.certificate_type ? (CERTIFICATE_LABELS[r.certificate_type as CertificateType]?.en ?? r.certificate_type) : null,
        r.faculty_name_en,
        r.order_status,
        r.amount_egp,
        r.attendee_type,
        r.relation ? (PARENT_RELATION_LABELS[r.relation as ParentRelation]?.en ?? r.relation) : null,
        r.child_name,
        r.child_school,
        r.child_grade ? (SCHOOL_YEAR_LABELS[r.child_grade as SchoolYear]?.en ?? r.child_grade) : null,
        r.occupation,
        r.education_level ? (EDUCATION_LEVEL_LABELS[r.education_level as EducationLevel]?.en ?? r.education_level) : null,
        r.heard_from ? (HEARD_FROM_LABELS[r.heard_from as HeardFrom]?.en ?? r.heard_from) : null,
        Array.isArray(r.interests)
          ? (r.interests as string[]).map((i) => PARENT_INTEREST_LABELS[i as ParentInterest]?.en ?? i).join("; ")
          : null,
      ]);
    }
    if (!data || data.length < batch) break;
  }
  return { csv: toCsv(headers, rows), count: rows.length };
}
