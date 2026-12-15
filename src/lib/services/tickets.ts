import "server-only";
import QRCode from "qrcode";
import type { AttendeeType, CertificateType, SchoolYear, TicketStatus } from "@/lib/constants";
import { RESEND_COOLDOWN_SECONDS } from "@/lib/constants";
import { log } from "@/lib/log";
import { ticketKeys } from "@/lib/security/keys";
import {
  decryptToken,
  encryptToken,
  generateAdmissionToken,
  hashToken,
  toByteaHex,
  toQrPayload,
} from "@/lib/security/tickets";
import { adminClient } from "@/lib/supabase/admin";
import { createUserClient } from "@/lib/supabase/server";

export interface StudentProfile {
  full_name: string;
  email: string;
  /** Null for parents. */
  school_name: string | null;
  school_year: SchoolYear | null;
  governorate: string;
  phone: string | null;
  preferred_locale: "en" | "ar";
  marketing_opt_in: boolean;
  certificate_type?: CertificateType | null;
  /** "student" until the 15 Dec upgrade adds parents. */
  attendee_type: AttendeeType;
  relation?: string | null;
  child_name?: string | null;
  child_email?: string | null;
  child_school?: string | null;
  child_grade?: string | null;
  occupation?: string | null;
  education_level?: string | null;
  heard_from?: string | null;
  interests?: string[] | null;
}

/** Parent columns of profiles (15 Dec upgrade). */
export const PARENT_PROFILE_COLUMNS =
  "attendee_type, relation, child_name, child_email, child_school, child_grade, occupation, education_level, heard_from, interests";

export interface StudentTicket {
  id: string;
  reference: string;
  status: TicketStatus;
  created_at: string;
  checked_in_at: string | null;
}

export interface StudentDashboardData {
  profile: StudentProfile | null;
  ticket: StudentTicket | null;
}

/** Reads the signed-in student's own data through RLS (user-scoped client). */
export async function getStudentDashboard(userId: string, eventId: string): Promise<StudentDashboardData> {
  const supabase = await createUserClient();
  const PROFILE = "full_name, email, school_name, school_year, governorate, phone, preferred_locale, marketing_opt_in";
  const loadProfile = async () => {
    const withParents = await supabase
      .from("profiles")
      .select(`${PROFILE}, certificate_type, ${PARENT_PROFILE_COLUMNS}`)
      .eq("id", userId)
      .maybeSingle();
    if (withParents.error?.code !== "42703") return withParents;
    // Before the parents upgrade (no attendee_type) or the workshop one (no certificate_type).
    const res = await supabase.from("profiles").select(`${PROFILE}, certificate_type`).eq("id", userId).maybeSingle();
    if (res.error?.code === "42703") return supabase.from("profiles").select(PROFILE).eq("id", userId).maybeSingle();
    return res;
  };
  const [profileRes, ticketRes] = await Promise.all([
    loadProfile(),
    supabase
      .from("tickets")
      .select("id, reference, status, created_at")
      .eq("user_id", userId)
      .eq("event_id", eventId)
      .maybeSingle(),
  ]);
  if (profileRes.error) log.error("dashboard.profile_failed", { error: profileRes.error.message });
  if (ticketRes.error) log.error("dashboard.ticket_failed", { error: ticketRes.error.message });

  let ticket: StudentTicket | null = null;
  if (ticketRes.data) {
    const { data: checkIn } = await supabase
      .from("check_ins")
      .select("checked_in_at")
      .eq("ticket_id", ticketRes.data.id)
      .maybeSingle();
    ticket = { ...(ticketRes.data as Omit<StudentTicket, "checked_in_at">), checked_in_at: checkIn?.checked_in_at ?? null };
  }
  const profile = profileRes.data ? ({ attendee_type: "student", ...profileRes.data } as StudentProfile) : null;
  return { profile, ticket };
}

export interface TicketQr {
  svg: string;
  pngDataUrl: string;
}

/**
 * Decrypts the owner's admission token and renders the QR locally (no
 * third-party QR services). Caller MUST have verified `userId` is the
 * signed-in owner; the query also filters by owner.
 */
export async function getOwnerTicketQr(userId: string, ticketId: string): Promise<TicketQr | null> {
  const { data, error } = await adminClient()
    .from("tickets")
    .select("token_ciphertext, status")
    .eq("id", ticketId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error || !data) {
    if (error) log.error("ticket.qr_load_failed", { error: error.message });
    return null;
  }
  if (data.status !== "active") return null;
  let token: string;
  try {
    token = decryptToken(data.token_ciphertext as string, userId, ticketKeys());
  } catch (err) {
    // The ticket was encrypted with a different TICKET_ENCRYPTION_KEY (e.g.
    // issued from a local .env or before a key rotation), so its QR can never
    // be shown again. Give the owner a fresh admission token instead; the old
    // one is unreadable anyway, so nothing valid is lost.
    log.warn("ticket.qr_decrypt_failed", { error: err instanceof Error ? err.message : "unknown" });
    const reissued = await reissueOwnerToken(userId, ticketId);
    if (!reissued) return null;
    token = reissued;
  }
  try {
    const payload = toQrPayload(token);
    const opts = { errorCorrectionLevel: "M" as const, margin: 2, color: { dark: "#1a0066", light: "#ffffff" } };
    const [svg, pngDataUrl] = await Promise.all([
      QRCode.toString(payload, { ...opts, type: "svg" }),
      QRCode.toDataURL(payload, { ...opts, width: 720 }),
    ]);
    return { svg, pngDataUrl };
  } catch (err) {
    log.error("ticket.qr_render_failed", { error: err instanceof Error ? err.message : "unknown" });
    return null;
  }
}

/** Replaces an active ticket's admission token (owner-scoped). Returns the new token. */
async function reissueOwnerToken(userId: string, ticketId: string): Promise<string | null> {
  const keys = ticketKeys();
  const db = adminClient();
  const { data: current } = await db
    .from("tickets")
    .select("token_version")
    .eq("id", ticketId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (!current) return null;
  const token = generateAdmissionToken();
  const { data, error } = await db
    .from("tickets")
    .update({
      token_hash: toByteaHex(hashToken(token, keys)),
      token_ciphertext: encryptToken(token, userId, keys),
      token_version: (current.token_version as number) + 1,
    })
    .eq("id", ticketId)
    .eq("user_id", userId)
    .eq("status", "active")
    .select("id")
    .maybeSingle();
  if (error || !data) {
    log.error("ticket.reissue_failed", { error: error?.message ?? "not_updated" });
    return null;
  }
  await db.from("audit_logs").insert({
    actor_id: null,
    action: "ticket.token_reissued",
    target_type: "ticket",
    target_id: ticketId,
    details: { reason: "undecryptable_token" },
  });
  log.info("ticket.token_reissued", {});
  return token;
}

export type ResendOutcome =
  | { outcome: "queued"; outboxId: string }
  | { outcome: "cooldown"; retryAfterSeconds: number }
  | { outcome: "no_ticket" | "forbidden" | "error" };

export async function enqueueTicketEmail(
  actorId: string,
  ticketId: string,
  cooldownSeconds = RESEND_COOLDOWN_SECONDS,
): Promise<ResendOutcome> {
  const { data, error } = await adminClient().rpc("enqueue_ticket_email", {
    p_actor_id: actorId,
    p_ticket_id: ticketId,
    p_cooldown_seconds: cooldownSeconds,
  });
  if (error) {
    log.error("ticket.resend_failed", { error: error.message });
    return { outcome: "error" };
  }
  const r = data as { outcome: string; outbox_id?: string; retry_after_seconds?: number };
  if (r.outcome === "queued" && r.outbox_id) return { outcome: "queued", outboxId: r.outbox_id };
  if (r.outcome === "cooldown") return { outcome: "cooldown", retryAfterSeconds: r.retry_after_seconds ?? cooldownSeconds };
  if (r.outcome === "no_ticket" || r.outcome === "forbidden") return { outcome: r.outcome };
  return { outcome: "error" };
}
