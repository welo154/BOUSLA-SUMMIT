"use server";

import { redirect } from "next/navigation";
import { isBackendConfigured, isEmailConfigured, serverEnv } from "@/lib/env";
import { getLocale } from "@/lib/i18n/server";
import { sendSignInEmail } from "@/lib/services/email/auth-email";
import { log } from "@/lib/log";
import { rateLimit } from "@/lib/security/rate-limit";
import { isLikelyBot } from "@/lib/security/bot";
import { clientIp, safeNextPath } from "@/lib/security/request";
import { createUserClient } from "@/lib/supabase/server";
import { describeProviderLimit, type SendLimitReason } from "@/lib/auth-limits";
import { newPasswordSchema, otpSchema, passwordSignInSchema, signInSchema } from "@/lib/validation";
import { authorize } from "@/lib/services/auth";
import { teamLanding } from "@/lib/staff-permissions";
import { adminClient } from "@/lib/supabase/admin";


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
  if (await isLikelyBot("auth.request_email")) return { status: "error", error: "generic", email };

  const ip = await clientIp();
  const [byIp, byEmail, global] = await Promise.all([
    rateLimit("authIp", ip),
    rateLimit("authEmail", email),
    // Site-wide ceiling so a distributed flood can't burn the email quota.
    rateLimit("authGlobal", "all"),
  ]);
  if (!byIp.allowed || !byEmail.allowed || !global.allowed) {
    const wait = Math.max(
      byIp.allowed ? 0 : byIp.retryAfterSeconds,
      byEmail.allowed ? 0 : byEmail.retryAfterSeconds,
      global.allowed ? 0 : global.retryAfterSeconds,
    );
    log.warn("auth.otp_app_limited", { byIp: !byIp.allowed, byEmail: !byEmail.allowed, global: !global.allowed });
    return { status: "limited", email, next, reason: "too_many", retryAfterSeconds: wait || 15 * 60 };
  }

  // Preferred: our own branded email through Resend (from @bousla-summit.com).
  // Falls back to Supabase's mailer only if Resend isn't configured or fails.
  if (isEmailConfigured()) {
    const sent = await sendSignInEmail(email, next, await getLocale());
    if (sent.ok) return { status: "sent", email, next, sentAt: Date.now() };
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

/** Verifies the emailed one-time code (6–8 digits, set by Supabase Auth's OTP length) (useful when the link is opened on another device). */
export async function verifyCodeAction(_prev: SignInState, formData: FormData): Promise<SignInState> {
  const email = String(formData.get("email") ?? "");
  const next = safeNextPath(String(formData.get("next") ?? ""));
  const parsed = otpSchema.safeParse({ email, code: formData.get("code"), next });
  if (!parsed.success) return { status: "code_error", error: "invalid_code", email, next };

  if (await isLikelyBot("auth.verify_code")) return { status: "code_error", error: "invalid_code", email, next };

  // Per network+address, and per address alone so guessing a one-time code
  // from many IPs is capped too.
  const ip = await clientIp();
  const [byIp, byEmail] = await Promise.all([
    rateLimit("otpVerify", `${ip}:${parsed.data.email}`),
    rateLimit("otpVerifyEmail", parsed.data.email),
  ]);
  if (!byIp.allowed || !byEmail.allowed) return { status: "code_error", error: "rate_limited", email, next };

  const supabase = await createUserClient();
  const { error } = await supabase.auth.verifyOtp({ email: parsed.data.email, token: parsed.data.code, type: "email" });
  if (error) return { status: "code_error", error: "invalid_code", email, next };
  redirect(next);
}

export type PasswordSignInState = { status: "idle" } | { status: "error"; error: "invalid" | "rate_limited" | "not_configured"; email: string };

/**
 * Email + password sign-in for staff and admins only. Students keep the
 * link/code flow. The same "invalid" answer is returned for a wrong password,
 * an unknown email and a non-staff account (no enumeration); a non-staff
 * session is signed out again immediately.
 */
export async function passwordSignInAction(_prev: PasswordSignInState, formData: FormData): Promise<PasswordSignInState> {
  const email = String(formData.get("email") ?? "").slice(0, 254);
  const parsed = passwordSignInSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    next: formData.get("next") ?? undefined,
  });
  if (!parsed.success) return { status: "error", error: "invalid", email };
  if (!isBackendConfigured()) return { status: "error", error: "not_configured", email };
  const next = safeNextPath(parsed.data.next, "/admin");
  if (await isLikelyBot("auth.password")) return { status: "error", error: "invalid", email };

  const ip = await clientIp();
  const [byIp, byEmail] = await Promise.all([
    rateLimit("passwordIp", ip),
    rateLimit("passwordEmail", parsed.data.email),
  ]);
  if (!byIp.allowed || !byEmail.allowed) {
    log.warn("auth.password_limited", { byIp: !byIp.allowed, byEmail: !byEmail.allowed });
    return { status: "error", error: "rate_limited", email };
  }

  const supabase = await createUserClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsed.data.email,
    password: parsed.data.password,
  });
  if (error || !data.user) {
    log.warn("auth.password_failed", { code: error?.code });
    return { status: "error", error: "invalid", email };
  }
  const { data: roles, error: rolesError } = await adminClient()
    .from("user_roles")
    .select("role")
    .eq("user_id", data.user.id);
  if (rolesError || !roles?.some((r) => r.role === "admin" || r.role === "staff" || r.role === "approver" || r.role === "bus_moderator")) {
    await supabase.auth.signOut();
    log.warn("auth.password_not_staff", { lookupFailed: Boolean(rolesError) });
    return { status: "error", error: "invalid", email };
  }
  redirect(teamLanding(new Set(roles.map((r) => r.role as string)), next));
}

export type ChangePasswordState =
  | { status: "idle" }
  | { status: "saved" }
  | { status: "error"; error: "forbidden" | "rate_limited" | "generic" | "weak"; fieldErrors?: Record<string, string> };

/** Lets a signed-in staff member or admin set or change their own password. */
export async function changePasswordAction(_prev: ChangePasswordState, formData: FormData): Promise<ChangePasswordState> {
  const viewer = await authorize("team");
  if (!viewer) return { status: "error", error: "forbidden" };
  const parsed = newPasswordSchema.safeParse({ password: formData.get("password"), confirm: formData.get("confirm") });
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) fieldErrors[String(issue.path[0])] ??= issue.message;
    return { status: "error", error: "generic", fieldErrors };
  }
  const limit = await rateLimit("passwordChange", viewer.user.id);
  if (!limit.allowed) return { status: "error", error: "rate_limited" };

  const supabase = await createUserClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    log.warn("auth.password_change_failed", { code: error.code });
    // Supabase rejects passwords that fail its strength / leaked-password rules.
    if (error.code === "weak_password" || error.code === "same_password") return { status: "error", error: "weak" };
    return { status: "error", error: "generic" };
  }
  log.info("auth.password_changed", { admin: viewer.isAdmin });
  return { status: "saved" };
}

export async function signOutAction() {
  if (isBackendConfigured()) {
    const supabase = await createUserClient();
    await supabase.auth.signOut();
  }
  redirect("/?signed_out=1");
}
