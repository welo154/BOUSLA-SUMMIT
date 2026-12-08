"use server";

import { redirect } from "next/navigation";
import { isBackendConfigured, serverEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/security/rate-limit";
import { clientIp, safeNextPath } from "@/lib/security/request";
import { createUserClient } from "@/lib/supabase/server";
import { describeProviderLimit, type SendLimitReason } from "@/lib/auth-limits";
import { otpSchema, signInSchema } from "@/lib/validation";


export type SignInState =
  | { status: "idle" }
  | { status: "sent"; email: string; next: string; sentAt: number }
  /** No new email was sent, but the student may still use a code they already have. */
  | { status: "limited"; email: string; next: string; reason: SendLimitReason; retryAfterSeconds: number }
  | { status: "error"; error: "invalid_email" | "not_configured" | "generic"; email?: string }
  | { status: "code_error"; error: "invalid_code" | "rate_limited"; email: string; next: string };

/**
 * Sends a magic link + one-time code. The response is identical whether or
 * not the email already has an account (no enumeration).
 */
export async function requestSignInAction(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const parsed = signInSchema.safeParse({
    email: formData.get("email"),
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) {
    return { status: "error", error: "invalid_email", email: String(formData.get("email") ?? "").slice(0, 254) };
  }
  const { email } = parsed.data;
  const next = safeNextPath(parsed.data.next);
  if (!isBackendConfigured()) return { status: "error", error: "not_configured", email };

  const ip = await clientIp();
  const [byIp, byEmail] = await Promise.all([rateLimit("authIp", ip), rateLimit("authEmail", email)]);
  if (!byIp.allowed || !byEmail.allowed) {
    const wait = Math.max(byIp.allowed ? 0 : byIp.retryAfterSeconds, byEmail.allowed ? 0 : byEmail.retryAfterSeconds);
    log.warn("auth.otp_app_limited", { byIp: !byIp.allowed, byEmail: !byEmail.allowed });
    return { status: "limited", email, next, reason: "too_many", retryAfterSeconds: wait || 15 * 60 };
  }

  const supabase = await createUserClient();
  const site = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const { error } = await supabase.auth.signInWithOtp({
    email,
    options: {
      shouldCreateUser: true,
      emailRedirectTo: `${site}/auth/callback?next=${encodeURIComponent(next)}`,
    },
  });
  if (error) {
    // Supabase's own throttling is surfaced honestly (with the code screen
    // still available); other errors are logged and the generic "check your
    // email" response is shown.
    if (error.status === 429) {
      const limited = describeProviderLimit(error.code, error.message);
      log.warn("auth.otp_provider_limited", { code: error.code, reason: limited.reason });
      return { status: "limited", email, next, ...limited };
    }
    log.warn("auth.otp_send_failed", { status: error.status, code: error.code });
  }
  return { status: "sent", email, next, sentAt: Date.now() };
}

/** Verifies the 6-digit code (useful when the link is opened on another device). */
export async function verifyCodeAction(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "");
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const parsed = otpSchema.safeParse({ email, code: formData.get("code"), next });
  if (!parsed.success) return { status: "code_error", error: "invalid_code", email, next };

  const ip = await clientIp();
  const limit = await rateLimit("otpVerify", `${ip}:${parsed.data.email}`);
  if (!limit.allowed) return { status: "code_error", error: "rate_limited", email, next };

  const supabase = await createUserClient();
  const { error } = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "email" });
  if (error) return { status: "code_error", error: "invalid_code", email, next };
  redirect(next);
}

export async function signOutAction() {
  if (isBackendConfigured()) {
    const supabase = await createUserClient();
    await supabase.auth.signOut();
  }
  redirect("/?signed_out=1");
}
