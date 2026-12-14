import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/sign-in-form";
import { AuthPanel } from "@/components/site/page-shell";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { safeNextPath } from "@/lib/security/request";
import { getCurrentUser } from "@/lib/services/auth";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function SignInPage(props: PageProps<"/sign-in">) {
  const { t } = await getI18n();
  const { next, link } = await props.searchParams;
  const nextPath = safeNextPath(typeof next === "string" ? next : null);
  if (await getCurrentUser()) redirect(nextPath);

  return (
    <AuthPanel title={t.auth.signInTitle} intro={t.auth.signInBody} sticker="compass">
      {link === "invalid" ? (
        <Alert tone="warning" className="mb-6" live>
          {t.auth.linkInvalid}
        </Alert>
      ) : (
        <p className="-mt-2 mb-6 text-sm text-ink/75">{t.auth.signInTicketHint}</p>
      )}
      <SignInForm t={t} next={nextPath} />
      <p className="mt-6 border-t-2 border-ink/10 pt-4 text-sm">
        <Link href={`/admin-login?next=${encodeURIComponent(nextPath.startsWith("/admin") || nextPath.startsWith("/staff") ? nextPath : "/admin")}`} className="font-semibold underline underline-offset-4">
          {t.auth.staffPasswordLink}
        </Link>
      </p>
    </AuthPanel>
  );
}
