import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { isBackendConfigured } from "@/lib/env";
import { log } from "@/lib/log";
import { safeNextPath } from "@/lib/security/request";
import { createUserClient } from "@/lib/supabase/server";

const OTP_TYPES: EmailOtpType[] = ["email", "magiclink", "signup", "invite", "recovery", "email_change"];

/**
 * Email verification callback. Supports both the PKCE `code` flow (same
 * browser) and the `token_hash` flow (works across devices; requires the
 * email template from README → Supabase setup). Expired or reused links go
 * to /auth/expired. Redirect targets are restricted to same-site paths.
 */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const next = safeNextPath(url.searchParams.get("next"));
  const fail = () => NextResponse.redirect(new URL(`/auth/expired?next=${encodeURIComponent(next)}`, url.origin));

  if (!isBackendConfigured()) return fail();
  if (url.searchParams.get("error")) return fail();

  const supabase = await createUserClient();
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type") as EmailOtpType | null;

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) {
      log.warn("auth.callback_code_failed", { code: error.code });
      return fail();
    }
  } else if (tokenHash && type && OTP_TYPES.includes(type)) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });
    if (error) {
      log.warn("auth.callback_otp_failed", { code: error.code });
      return fail();
    }
  } else {
    return fail();
  }
  return NextResponse.redirect(new URL(next, url.origin));
}
