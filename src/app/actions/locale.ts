"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LOCALE_COOKIE, LOCALES, type Locale } from "@/lib/constants";
import { safeNextPath } from "@/lib/security/request";

/** Sets the UI language cookie and returns to the same page. Works without JS. */
export async function setLocaleAction(formData: FormData) {
  const value = String(formData.get("locale") ?? "");
  const locale: Locale = (LOCALES as readonly string[]).includes(value) ? (value as Locale) : "en";
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    httpOnly: false,
  });
  redirect(safeNextPath(String(formData.get("returnTo") ?? "/"), "/"));
}
