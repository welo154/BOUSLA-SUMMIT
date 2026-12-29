import "server-only";
import { log } from "@/lib/log";
import { ticketKeys } from "@/lib/security/keys";
import { hashToken, normalizeReference, parseQrPayload, toByteaHex } from "@/lib/security/tickets";
import { adminClient } from "@/lib/supabase/admin";
import type { ScanRequest } from "@/lib/validation";

export type ScanOutcome =
  | "valid"
  | "approved"
  | "already_checked_in"
  | "cancelled"
  | "revoked"
  | "invalid"
  | "wrong_event"
  | "outside_window"
  | "unpaid"
  | "forbidden";

/** Minimum necessary information returned to staff devices. */
export interface ScanResult {
  outcome: ScanOutcome;
  fullName?: string;
  reference?: string;
  schoolYear?: string;
  ticketStatus?: string;
  checkedInAt?: string | null;
  /** Days the QR is paid for ("workshop", "summit"). */
  days?: string[];
  facultyEn?: string | null;
  facultyAr?: string | null;
  needsTransport?: boolean | null;
  pickupEn?: string | null;
  pickupAr?: string | null;
  /** Parents show as such at the gate ("Parent of Mona"). */
  isParent?: boolean;
  /** Staff ticket (free workshop entry). */
  isStaff?: boolean;
  childName?: string | null;
}

type Resolved = { kind: "token"; tokenHash: string } | { kind: "reference"; reference: string };

/** Converts client input into a lookup key. Raw tokens never leave this function. */
export function resolveScanInput(input: ScanRequest): Resolved | null {
  if ("qr" in input) {
    const token = parseQrPayload(input.qr);
    return token ? { kind: "token", tokenHash: toByteaHex(hashToken(token, ticketKeys())) } : null;
  }
  const reference = normalizeReference(input.reference);
  return reference ? { kind: "reference", reference } : null;
}

function toResult(r: Record<string, unknown>): ScanResult {
  return {
    outcome: r.outcome as ScanOutcome,
    fullName: (r.full_name as string | undefined) ?? undefined,
    reference: (r.reference as string | undefined) ?? undefined,
    schoolYear: (r.school_year as string | undefined) ?? undefined,
    ticketStatus: (r.ticket_status as string | undefined) ?? undefined,
    checkedInAt: (r.checked_in_at as string | null | undefined) ?? null,
    days: Array.isArray(r.days) ? (r.days as unknown[]).filter((d): d is string => typeof d === "string") : undefined,
    facultyEn: (r.faculty_en as string | null | undefined) ?? null,
    facultyAr: (r.faculty_ar as string | null | undefined) ?? null,
    needsTransport: (r.needs_transport as boolean | null | undefined) ?? null,
    pickupEn: (r.pickup_en as string | null | undefined) ?? null,
    pickupAr: (r.pickup_ar as string | null | undefined) ?? null,
    isParent: r.attendee_type === "parent",
    isStaff: r.attendee_type === "staff",
    childName: (r.child_name as string | null | undefined) ?? null,
  };
}

/** Read-only validation. Never records attendance. */
export async function lookupTicket(staffId: string, eventId: string, input: ScanRequest): Promise<ScanResult | "error"> {
  const resolved = resolveScanInput(input);
  if (!resolved) return { outcome: "invalid" };
  const { data, error } = await adminClient().rpc("lookup_ticket", {
    p_staff_id: staffId,
    p_event_id: eventId,
    p_token_hash: resolved.kind === "token" ? resolved.tokenHash : null,
    p_reference: resolved.kind === "reference" ? resolved.reference : null,
  });
  if (error) {
    log.error("checkin.lookup_failed", { error: error.message });
    return "error";
  }
  return toResult(data as Record<string, unknown>);
}

/**
 * Records admission. All validation (role, event, status, window) is redone
 * atomically in the database at approval time.
 */
export async function approveCheckIn(staffId: string, eventId: string, input: ScanRequest): Promise<ScanResult | "error"> {
  const resolved = resolveScanInput(input);
  if (!resolved) return { outcome: "invalid" };
  const { data, error } = await adminClient().rpc("approve_check_in", {
    p_staff_id: staffId,
    p_event_id: eventId,
    p_token_hash: resolved.kind === "token" ? resolved.tokenHash : null,
    p_reference: resolved.kind === "reference" ? resolved.reference : null,
    p_method: resolved.kind === "token" ? "qr" : "manual",
  });
  if (error) {
    log.error("checkin.approve_failed", { error: error.message });
    return "error";
  }
  return toResult(data as Record<string, unknown>);
}
