import type { Metadata } from "next";
import { ContinueSignIn } from "@/components/auth/continue-sign-in";
import { AuthPanel } from "@/components/site/page-shell";
import { getI18n } from "@/lib/i18n/server";

export const metadata: Metadata = { title: "Opening your ticket", robots: { index: false } };

/**
 * Where "Open my ticket" lands when the server couldn't finish the sign-in
 * (Supabase's per-address limit): the browser finishes it from the token in
 * the URL fragment, then opens the dashboard.
 */
export default async function ContinueSignInPage() {
  const { t } = await getI18n();
  return (
    <AuthPanel title={t.auth.continueTitle} intro={t.auth.continueBody} sticker="ticket">
      <ContinueSignIn t={t} />
    </AuthPanel>
  );
}
