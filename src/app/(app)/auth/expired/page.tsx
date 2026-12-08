import type { Metadata } from "next";
import { SignInForm } from "@/components/auth/sign-in-form";
import { AuthPanel } from "@/components/site/page-shell";
import { getI18n } from "@/lib/i18n/server";
import { safeNextPath } from "@/lib/security/request";

export const metadata: Metadata = { title: "Link expired", robots: { index: false } };

export default async function ExpiredLinkPage(props: PageProps<"/auth/expired">) {
  const { t } = await getI18n();
  const { next } = await props.searchParams;
  return (
    <AuthPanel title={t.auth.expiredTitle} intro={t.auth.expiredBody} sticker="exclaim">
      <SignInForm t={t} next={safeNextPath(typeof next === "string" ? next : null)} />
    </AuthPanel>
  );
}
