import "server-only";
import { randomUUID } from "node:crypto";
import type { Locale } from "@/lib/constants";
import { serverEnv } from "@/lib/env";
import { log } from "@/lib/log";
import { adminClient } from "@/lib/supabase/admin";
import { sendViaResend } from "./outbox";

const copy = {
  en: {
    subject: "Your Bousla sign-in link · رابط الدخول إلى بوصلة",
    title: "Sign in to Bousla Summit",
    body: "Tap the button to sign in. The link works once and expires soon.",
    button: "Sign in",
    codeIntro: "Or type this code on the sign-in page:",
    ignore: "If you didn’t ask to sign in, you can ignore this email.",
  },
  ar: {
    subject: "رابط الدخول إلى بوصلة · Your Bousla sign-in link",
    title: "تسجيل الدخول إلى قمة بوصلة",
    body: "اضغط الزر لتسجيل الدخول. يعمل الرابط مرة واحدة وتنتهي صلاحيته قريبًا.",
    button: "تسجيل الدخول",
    codeIntro: "أو اكتب هذا الرمز في صفحة الدخول:",
    ignore: "إذا لم تطلب تسجيل الدخول، تجاهل هذه الرسالة.",
  },
} as const;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function renderSignInEmail(locale: Locale, link: string, code: string) {
  const c = copy[locale];
  const dir = locale === "ar" ? "rtl" : "ltr";
  const html = `<!doctype html><html lang="${locale}" dir="${dir}"><body style="margin:0;background:#faf7ff">
<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:28px 20px;color:#1a0066;text-align:${dir === "rtl" ? "right" : "left"}">
  <p style="font-weight:bold;letter-spacing:2px;text-transform:uppercase;margin:0 0 16px">Bousla · بوصلة</p>
  <h1 style="font-size:24px;margin:0 0 12px">${esc(c.title)}</h1>
  <p style="line-height:1.6;margin:0 0 24px">${esc(c.body)}</p>
  <p style="text-align:center;margin:0 0 28px"><a href="${esc(link)}" style="display:inline-block;background:#ffbcff;color:#1a0066;border:3px solid #1a0066;border-radius:999px;padding:14px 28px;font-weight:bold;text-decoration:none;text-transform:uppercase">${esc(c.button)}</a></p>
  <p style="margin:0 0 8px">${esc(c.codeIntro)}</p>
  <p dir="ltr" style="font-family:'Courier New',monospace;font-size:30px;font-weight:bold;letter-spacing:8px;text-align:center;margin:0 0 28px">${esc(code)}</p>
  <p style="font-size:12px;color:#6b5a8e;margin:0">${esc(c.ignore)}</p>
</div></body></html>`;
  const text = `${c.title}\n\n${c.body}\n${link}\n\n${c.codeIntro} ${code}\n\n${c.ignore}`;
  return { subject: c.subject, html, text };
}

export type SignInEmailResult = { ok: true } | { ok: false; reason: "generate_failed" | "send_failed" };

/**
 * Creates the sign-in link + one-time code with the service role (Supabase
 * sends nothing) and delivers it through Resend from our own domain. Also
 * creates the account on first sign-in. The link goes straight to our
 * /auth/callback with a token_hash, so it doesn't depend on Supabase's
 * redirect allow-list and works on any device.
 */
export async function sendSignInEmail(email: string, next: string, locale: Locale): Promise<SignInEmailResult> {
  const { data, error } = await adminClient().auth.admin.generateLink({ type: "magiclink", email });
  if (error || !data?.properties?.hashed_token) {
    log.warn("auth.generate_link_failed", { code: error?.code, status: error?.status });
    return { ok: false, reason: "generate_failed" };
  }
  const { hashed_token, email_otp, verification_type } = data.properties;
  const site = serverEnv().NEXT_PUBLIC_SITE_URL.replace(/\/$/, "");
  const link = `${site}/auth/callback?token_hash=${encodeURIComponent(hashed_token)}&type=${encodeURIComponent(verification_type)}&next=${encodeURIComponent(next)}`;
  const sent = await sendViaResend({ to: email, ...renderSignInEmail(locale, link, email_otp) }, `signin-${randomUUID()}`);
  if (!sent.ok) {
    log.warn("auth.signin_email_failed", { error: sent.error });
    return { ok: false, reason: "send_failed" };
  }
  return { ok: true };
}

const linkCopy = {
  en: {
    subject: "Your Bousla ticket link · رابط تذكرتك في بوصلة",
    title: "You’re already registered",
    body: "Someone (probably you) just tried to register for Bousla with this email. You already have a booking, so nothing new was booked. Tap the button to open your ticket.",
    button: "Open my ticket",
    keep: "Keep this email: the button always opens your ticket. Don’t forward it.",
    ignore: "If this wasn’t you, you can ignore this email. Your ticket hasn’t changed.",
  },
  ar: {
    subject: "رابط تذكرتك في بوصلة · Your Bousla ticket link",
    title: "أنت مسجّل بالفعل",
    body: "حاول أحدهم (غالبًا أنت) التسجيل في بوصلة بهذا البريد الآن. لديك حجز بالفعل، لذلك لم نحجز شيئًا جديدًا. اضغط الزر لفتح تذكرتك.",
    button: "افتح تذكرتي",
    keep: "احتفظ بهذه الرسالة: الزر يفتح تذكرتك دائمًا. لا تعِد إرسالها لأحد.",
    ignore: "إذا لم تكن أنت، تجاهل هذه الرسالة. تذكرتك لم تتغير.",
  },
} as const;

export function renderTicketLinkEmail(locale: Locale, link: string) {
  const c = linkCopy[locale];
  const dir = locale === "ar" ? "rtl" : "ltr";
  const html = `<!doctype html><html lang="${locale}" dir="${dir}"><body style="margin:0;background:#faf7ff">
<div style="font-family:Arial,Helvetica,sans-serif;max-width:520px;margin:0 auto;padding:28px 20px;color:#1a0066;text-align:${dir === "rtl" ? "right" : "left"}">
  <p style="font-weight:bold;letter-spacing:2px;text-transform:uppercase;margin:0 0 16px">Bousla · بوصلة</p>
  <h1 style="font-size:24px;margin:0 0 12px">${esc(c.title)}</h1>
  <p style="line-height:1.6;margin:0 0 24px">${esc(c.body)}</p>
  <p style="text-align:center;margin:0 0 28px"><a href="${esc(link)}" style="display:inline-block;background:#ffbcff;color:#1a0066;border:3px solid #1a0066;border-radius:999px;padding:14px 28px;font-weight:bold;text-decoration:none;text-transform:uppercase">${esc(c.button)}</a></p>
  <p style="font-size:13px;line-height:1.5;margin:0 0 8px">${esc(c.keep)}</p>
  <p style="font-size:12px;color:#6b5a8e;margin:0">${esc(c.ignore)}</p>
</div></body></html>`;
  const text = `${c.title}\n\n${c.body}\n${link}\n\n${c.keep}\n${c.ignore}`;
  return { subject: c.subject, html, text };
}

/** Emails a returning student their personal ticket link (no new booking was made). */
export async function sendTicketLinkEmail(email: string, link: string, locale: Locale): Promise<boolean> {
  const sent = await sendViaResend({ to: email, ...renderTicketLinkEmail(locale, link) }, `ticketlink-${randomUUID()}`);
  if (!sent.ok) log.warn("guest.ticket_link_email_failed", { error: sent.error });
  return sent.ok;
}
