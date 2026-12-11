import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PasswordSignInForm } from "@/components/auth/password-sign-in-form";
import { AuthPanel } from "@/components/site/page-shell";
import { getI18n } from "@/lib/i18n/server";
import { safeNextPath } from "@/lib/security/request";
import { getCurrentUser } from "@/lib/services/auth";

export const metadata: Metadata = { title: "Staff sign in", robots: { index: false } };

export default async function AdminLoginPage(props: PageProps<"/admin-login">) {
  const { t } = await getI18n();
  const { next } = await props.searchParams;
  const nextPath = safeNextPath(typeof next === "string" ? next : null, "/admin");
  if (await getCurrentUser()) redirect(nextPath);

  return (
    <AuthPanel title={t.auth.passwordTitle} intro={t.auth.passwordBody} sticker="compass">
      <PasswordSignInForm t={t} next={nextPath} />
    </AuthPanel>
  );
}
