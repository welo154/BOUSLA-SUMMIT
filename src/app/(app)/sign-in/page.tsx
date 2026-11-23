import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/sign-in-form";
import { AuthPanel } from "@/components/site/page-shell";
import { getI18n } from "@/lib/i18n/server";
import { safeNextPath } from "@/lib/security/request";
import { getCurrentUser } from "@/lib/services/auth";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function SignInPage(props: PageProps<"/sign-in">) {
  const { t } = await getI18n();
  const { next } = await props.searchParams;
  const nextPath = safeNextPath(typeof next === "string" ? next : null);
  if (await getCurrentUser()) redirect(nextPath);

  return (
    <AuthPanel title={t.auth.signInTitle} intro={t.auth.signInBody} sticker="compass">
      <SignInForm t={t} next={nextPath} />
    </AuthPanel>
  );
}
