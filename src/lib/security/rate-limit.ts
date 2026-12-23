import "server-only";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { pseudonymize } from "./keys";

/**
 * Shared, persistent rate limiting backed by Postgres (works across
 * serverless instances). Identifiers are HMAC-pseudonymised before storage.
 */
export const LIMITS = {
  authEmail: { limit: 5, windowSeconds: 15 * 60 }, // per email
  authIp: { limit: 30, windowSeconds: 15 * 60 }, // per IP
  authGlobal: { limit: 600, windowSeconds: 60 * 60 }, // all sign-in emails, site-wide
  otpVerify: { limit: 10, windowSeconds: 15 * 60 }, // per IP + email
  otpVerifyEmail: { limit: 15, windowSeconds: 15 * 60 }, // per email, any IP
  passwordEmail: { limit: 8, windowSeconds: 15 * 60 }, // password sign-in, per email
  passwordIp: { limit: 20, windowSeconds: 15 * 60 }, // password sign-in, per IP
  passwordChange: { limit: 10, windowSeconds: 60 * 60 },
  register: { limit: 10, windowSeconds: 60 * 60 },
  // Per network, not per person: a school Wi-Fi or a mobile carrier puts
  // hundreds of students behind one address. BotID and the per-email limit
  // stop scripted abuse, so this only caps runaway clients.
  registerIp: { limit: 400, windowSeconds: 60 * 60 }, // registrations without a session, per IP
  registerEmail: { limit: 5, windowSeconds: 60 * 60 }, // registrations without a session, per email
  ticketLink: { limit: 300, windowSeconds: 15 * 60 }, // "Open my ticket" link opens, per IP (venue Wi-Fi on event morning)
  linkResendIp: { limit: 60, windowSeconds: 60 * 60 }, // "Email me my link again", per IP
  resend: { limit: 5, windowSeconds: 60 * 60 },
  receipt: { limit: 10, windowSeconds: 60 * 60 },
  promoCheck: { limit: 20, windowSeconds: 15 * 60 }, // booking form "Apply code", per IP (stops guessing codes)
  profile: { limit: 30, windowSeconds: 60 * 60 },
  staffLookup: { limit: 240, windowSeconds: 60 }, // per staff member
  staffApprove: { limit: 120, windowSeconds: 60 },
  staffManual: { limit: 30, windowSeconds: 60 },
  adminAction: { limit: 120, windowSeconds: 60 },
  export: { limit: 10, windowSeconds: 60 * 60 },
  busAction: { limit: 60, windowSeconds: 60 }, // moderator checkpoint taps, per user
} as const;

export type LimitName = keyof typeof LIMITS;

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the current window resets (0 when unknown). */
  retryAfterSeconds: number;
}

export async function rateLimit(name: LimitName, identifier: string): Promise<RateLimitResult> {
  const { limit, windowSeconds } = LIMITS[name];
  const key = `${name}:${pseudonymize("rl", identifier)}`;
  const { data, error } = await adminClient().rpc("rate_limit_hit", {
    p_key: key,
    p_window_seconds: windowSeconds,
    p_max: limit,
  });
  if (error || !data) {
    // Fail open so an infrastructure hiccup cannot block event-day entry,
    // but make it visible in logs.
    log.error("rate_limit.unavailable", { name, error: error?.message });
    return { allowed: true, remaining: 0, retryAfterSeconds: 0 };
  }
  const result = data as { allowed: boolean; remaining: number; reset_at?: string };
  const resetMs = result.reset_at ? Date.parse(result.reset_at) - Date.now() : 0;
  return {
    allowed: result.allowed,
    remaining: result.remaining,
    retryAfterSeconds: Number.isFinite(resetMs) ? Math.max(0, Math.ceil(resetMs / 1000)) : 0,
  };
}
