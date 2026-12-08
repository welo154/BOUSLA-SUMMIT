import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { SignInForm } from "@/components/auth/sign-in-form";
import { RegistrationForm } from "@/components/student/registration-form";
import { AuthPanel } from "@/components/site/page-shell";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { formatDateTime } from "@/lib/format";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { getCurrentUser } from "@/lib/services/auth";
import { getPublicEvent } from "@/lib/services/events";
import { listTransportPoints } from "@/lib/services/transport";
import { createUserClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Register", robots: { index: false } };

export default async function RegisterPage() {
  const { locale, t } = await getI18n();
  const { configured, event, registration } = await getPublicEvent();

  if (!configured || !event) {
    return (
      <AuthPanel title={t.auth.registerTitle}>
        <Alert tone="warning" live>
          {t.common.notConfigured}
        </Alert>
        <Button asChild variant="outline" className="mt-6">
          <Link href="/">{t.common.backHome}</Link>
        </Button>
      </AuthPanel>
    );
  }

  const user = await getCurrentUser();
  if (!user) {
    return (
      <AuthPanel title={t.auth.registerTitle} intro={t.auth.registerBody}>
        <SignInForm t={t} next="/register" />
      </AuthPanel>
    );
  }

  // Already registered → the dashboard holds the (single) ticket.
  const supabase = await createUserClient();
  const { data: existing } = await supabase
    .from("registrations")
    .select("id")
    .eq("user_id", user.id)
    .eq("event_id", event.id)
    .maybeSingle();
  if (existing) redirect("/dashboard");

  if (registration.kind !== "open") {
    const message =
      registration.kind === "sold_out"
        ? t.register.soldOut
        : registration.kind === "not_yet"
          ? fmt(t.tickets.opensAt, { date: formatDateTime(registration.opensAt, locale) })
          : t.register.closed;
    return (
      <AuthPanel title={t.auth.registerTitle}>
        <Alert tone={registration.kind === "sold_out" ? "danger" : "warning"} live>
          {message}
        </Alert>
      </AuthPanel>
    );
  }

  return (
    <AuthPanel
      wide
      title={t.register.title}
      intro={fmt(t.register.intro, { email: "⁨" + (user.email ?? "") + "⁩" })}
      sticker="pencil"
    >
      <RegistrationForm t={t} locale={locale} points={await listTransportPoints(event.id)} />
    </AuthPanel>
  );
}
