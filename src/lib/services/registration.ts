import "server-only";
import type { Locale } from "@/lib/constants";
import { log } from "@/lib/log";
import { ticketKeys } from "@/lib/security/keys";
import {
  encryptToken,
  generateAdmissionToken,
  generateReference,
  hashToken,
  toByteaHex,
} from "@/lib/security/tickets";
import { adminClient } from "@/lib/supabase/admin";
import { toTransportChoice, type RegistrationData } from "@/lib/validation";

export type RegisterOutcome =
  | { outcome: "registered" | "already_registered"; ticketId: string; reference: string }
  | { outcome: "closed" | "sold_out" | "event_not_found" | "transport_required" | "invalid_transport" | "error" };

/**
 * Registers a verified student. The admission token is generated here and
 * only its HMAC + ciphertext reach the database. The database function does
 * the capacity check, registration, ticket and outbox insert atomically.
 */
export async function registerStudent(
  user: { id: string; email: string },
  eventId: string,
  data: RegistrationData,
  locale: Locale,
): Promise<RegisterOutcome> {
  const keys = ticketKeys();
  const transport = toTransportChoice(data);
  for (let attempt = 0; attempt < 3; attempt++) {
    const token = generateAdmissionToken();
    const { data: result, error } = await adminClient().rpc("register_for_event", {
      p_user_id: user.id,
      p_email: user.email,
      p_event_id: eventId,
      p_full_name: data.fullName,
      p_school_name: data.schoolName,
      p_school_year: data.schoolYear,
      p_governorate: data.governorate,
      p_phone: data.phone,
      p_locale: locale,
      p_marketing_opt_in: data.marketingOptIn,
      p_privacy_ack: data.privacyAck,
      p_reference: generateReference(),
      p_token_hash: toByteaHex(hashToken(token, keys)),
      p_token_ciphertext: encryptToken(token, user.id, keys),
      // Only sent when the question was asked, so registration keeps working
      // on a database that hasn't run the transport migration yet.
      ...(transport.needsTransport === null
        ? {}
        : { p_needs_transport: transport.needsTransport, p_transport_point_id: transport.transportPointId }),
    });
    if (error) {
      log.error("registration.rpc_failed", { error: error.message, code: error.code });
      return { outcome: "error" };
    }
    const r = result as { outcome: string; ticket_id?: string; reference?: string };
    if (r.outcome === "retry") continue;
    if ((r.outcome === "registered" || r.outcome === "already_registered") && r.ticket_id && r.reference) {
      return { outcome: r.outcome, ticketId: r.ticket_id, reference: r.reference };
    }
    if (
      r.outcome === "closed" ||
      r.outcome === "sold_out" ||
      r.outcome === "event_not_found" ||
      r.outcome === "transport_required" ||
      r.outcome === "invalid_transport"
    ) {
      return { outcome: r.outcome };
    }
    log.error("registration.unexpected_outcome", { outcome: r.outcome });
    return { outcome: "error" };
  }
  log.error("registration.collision_retries_exhausted");
  return { outcome: "error" };
}
