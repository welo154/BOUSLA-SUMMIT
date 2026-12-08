/**
 * Why a new sign-in email could not be sent right now:
 * - `cooldown`: this address asked very recently (short wait).
 * - `too_many`: this address / network asked too often (our own limit).
 * - `email_quota`: the email provider's sending quota is used up.
 */
export type SendLimitReason = "cooldown" | "too_many" | "email_quota";

/** Seconds a student waits before "Resend code" is enabled again. */
export const RESEND_CODE_SECONDS = 60;

/**
 * Maps Supabase Auth's 429 responses to something a student can act on.
 * - over_email_send_rate_limit: the project's email quota (the built-in
 *   mailer allows only a few emails per hour) is used up.
 * - "only request this after N seconds" / over_request_rate_limit: the
 *   per-address cooldown.
 */
export function describeProviderLimit(
  code: string | undefined,
  message: string | undefined,
): { reason: SendLimitReason; retryAfterSeconds: number } {
  const seconds = /after (\d+) seconds?/i.exec(message ?? "")?.[1];
  if (seconds) return { reason: "cooldown", retryAfterSeconds: Number(seconds) };
  if (code === "over_email_send_rate_limit" || /email rate limit/i.test(message ?? "")) {
    return { reason: "email_quota", retryAfterSeconds: 60 * 60 };
  }
  return { reason: "cooldown", retryAfterSeconds: RESEND_CODE_SECONDS };
}

/** Rounds a wait to whole minutes for display (at least 1). */
export function waitMinutes(seconds: number): number {
  return Math.max(1, Math.ceil(seconds / 60));
}
