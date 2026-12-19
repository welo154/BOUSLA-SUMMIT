import "server-only";
import { serverEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { ticketKeys } from "@/lib/security/keys";
import { makeTicketLinkToken, parseTicketLinkToken, verifyTicketLinkToken } from "@/lib/security/ticket-link";
import { adminClient } from "@/lib/supabase/admin";
import { createUserClient } from "@/lib/supabase/server";

/**
 * Registration without email verification.
 *
 * A student types their email in the booking form and submits once. A new
 * address gets an account on the spot and this browser is signed in. An
 * address that already has an account is never signed in from the form
 * (anyone can type any email); its owner gets back in through the personal
 * ticket link in their emails instead.
 */

export type StudentAccount = { userId: string; email: string; created: boolean };

export async function findOrCreateStudentAccount(email: string): Promise<StudentAccount | null> {
  const db = adminClient();
  const created = await db.auth.admin.createUser({ email, email_confirm: true, user_metadata: { registered_via: "form" } });
  if (created.data?.user) return { userId: created.data.user.id, email, created: true };
  const err = created.error;
  if (err && (err.code === "email_exists" || err.code === "user_already_exists" || err.status === 422)) {
    // generateLink returns the existing user; the link itself is discarded.
    const { data, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
    if (data?.user) return { userId: data.user.id, email: data.user.email ?? email, created: false };
    log.warn("guest.lookup_failed", { code: error?.code, status: error?.status });
    return null;
  }
  log.warn("guest.create_failed", { code: err?.code, status: err?.status });
  return null;
}

export type SessionResult =
  | { signedIn: true }
  /**
   * The server couldn't finish the sign-in. `handoff` is the unused one-time
   * sign-in token, for the browser to finish it itself: Supabase limits
   * sign-in verifications per IP address (30 per 5 minutes by default), and
   * every server-side verification comes from a few Vercel addresses, so in
   * a registration rush the browser (the student's own address) still gets
   * through. Null when no token could be made.
   */
  | { signedIn: false; handoff: string | null };

/** Signs this browser in as the given account (sets the session cookies). */
export async function startSession(email: string): Promise<SessionResult> {
  const { data, error } = await adminClient().auth.admin.generateLink({ type: "magiclink", email });
  const hash = data?.properties?.hashed_token;
  if (error || !hash) {
    log.warn("guest.session_link_failed", { code: error?.code, status: error?.status });
    return { signedIn: false, handoff: null };
  }
  const supabase = await createUserClient();
  const verified = await supabase.auth.verifyOtp({ token_hash: hash, type: "magiclink" });
  if (verified.error) {
    log.warn("guest.session_verify_failed", { code: verified.error.code, status: verified.error.status });
    return { signedIn: false, handoff: hash };
  }
  return { signedIn: true };
}

/** Staff, admins and bus moderators sign in with a password or code, never a ticket link. */
export async function hasStaffRole(userId: string): Promise<boolean> {
  const { data, error } = await adminClient().from("user_roles").select("role").eq("user_id", userId);
  if (error) return true; // Fail closed.
  return (data ?? []).length > 0;
}

/** The student's link version (1 until the upgrade SQL adds the column, or until revoked). */
async function linkVersion(userId: string): Promise<number> {
  // "*": works before and after the 14 Dec upgrade adds ticket_link_version.
  const { data } = await adminClient().from("profiles").select("*").eq("id", userId).maybeSingle();
  const v = (data as { ticket_link_version?: number } | null)?.ticket_link_version;
  return typeof v === "number" && v > 0 ? v : 1;
}

/** Absolute URL of the student's personal "open my ticket" link. */
export async function ticketLinkUrl(userId: string): Promise<string> {
  const site = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const token = makeTicketLinkToken(userId, await linkVersion(userId), ticketKeys().hmacKey);
  return `${site}/my-ticket/${token}`;
}

/** Returns the account a ticket link belongs to, or null when it's invalid or revoked. */
export async function resolveTicketLink(token: string): Promise<{ userId: string; email: string } | null> {
  const parsed = parseTicketLinkToken(token);
  if (!parsed) return null;
  const userId = verifyTicketLinkToken(token, await linkVersion(parsed.userId), ticketKeys().hmacKey);
  if (!userId) return null;
  const { data } = await adminClient().auth.admin.getUserById(userId);
  if (!data?.user?.email) return null;
  return { userId, email: data.user.email };
}
