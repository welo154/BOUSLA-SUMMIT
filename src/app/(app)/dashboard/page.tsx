import type { Metadata } from "next";
import Link from "next/link";
import { Sticker } from "@/components/brand/stickers";
import { InstallAppCard } from "@/components/pwa/install-app";
import { OfflineTicketSync } from "@/components/pwa/offline-ticket-sync";
import { DashboardTicketSection } from "@/components/student/dashboard-view";
import { ProfileForm } from "@/components/student/profile-form";
import { TransportPanel } from "@/components/student/transport-panel";
import { updateTransportAction } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { formatDateTime, formatEventDate } from "@/lib/format";
import { fmt } from "@/lib/i18n";
import { getI18n } from "@/lib/i18n/server";
import { requireViewer } from "@/lib/services/auth";
import { getCurrentEvent } from "@/lib/services/events";
import { getOwnerTicketQr, getStudentDashboard } from "@/lib/services/tickets";
import { getTransportChoice, listTransportPoints } from "@/lib/services/transport";
import { isTransportLocked, ticketTransportText } from "@/lib/transport";

export const metadata: Metadata = { title: "My ticket", robots: { index: false } };

export default async function DashboardPage(props: PageProps<"/dashboard">) {
  const viewer = await requireViewer("/dashboard");
  const { locale, t } = await getI18n();
  const search = await props.searchParams;
  const event = await getCurrentEvent();

  if (!event) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12">
        <Alert tone="warning" live>
          {t.common.notConfigured}
        </Alert>
      </div>
    );
  }

  const [{ profile, ticket }, transport, points] = await Promise.all([
    getStudentDashboard(viewer.user.id, event.id),
    getTransportChoice(viewer.user.id, event.id),
    listTransportPoints(event.id),
  ]);
  const ar = locale === "ar";
  const name = profile?.full_name ?? viewer.email;
  const qr = ticket?.status === "active" ? await getOwnerTicketQr(viewer.user.id, ticket.id) : null;
  const eventTitle = ar ? event.title_ar : event.title_en;
  const dateText = formatEventDate(event.starts_at, locale, event.time_confirmed) ?? t.common.tba;
  const venueText = (ar ? event.venue_name_ar : event.venue_name_en) ?? t.common.tba;
  const transportText = transport
    ? ticketTransportText(transport.needsTransport, transport.point, locale, t.transport.ownTransport)
    : null;

  return (
    <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="no-print mb-8 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-5xl font-bold uppercase leading-none sm:text-6xl" dir="auto">
            {profile ? fmt(t.dashboard.welcome, { name: profile.full_name.split(" ")[0] }) : t.common.dashboard}
          </h1>
          <p className="mt-2 text-lg text-ink/80">{ticket ? t.dashboard.registered : t.dashboard.notRegistered}</p>
        </div>
        <Sticker icon="compass" className="hidden w-20 sm:block" rotate={10} />
      </div>

      {search.welcome && ticket ? (
        <Alert tone="success" live className="no-print mb-8">
          {t.dashboard.registered}
        </Alert>
      ) : null}

      {!ticket ? (
        <Card className="max-w-xl p-7">
          <p className="font-display text-2xl font-bold uppercase">{t.dashboard.notRegistered}</p>
          <p className="mt-2 text-ink/80">{t.dashboard.notRegisteredBody}</p>
          <Button asChild className="mt-6">
            <Link href="/register">{t.dashboard.completeRegistration}</Link>
          </Button>
        </Card>
      ) : (
        <DashboardTicketSection
          t={t}
          locale={locale}
          holderName={name}
          reference={ticket.reference}
          status={ticket.status}
          qr={qr}
          eventTitle={eventTitle}
          dateText={dateText}
          venueText={venueText}
          checkedInText={ticket.checked_in_at ? fmt(t.dashboard.checkedInAt, { time: formatDateTime(ticket.checked_in_at, locale) }) : null}
          canResend={ticket.status === "active" || ticket.status === "checked_in"}
          mapUrl={event.map_url}
          transportText={transportText}
          transportPanel={
            transport && (points.length > 0 || transport.needsTransport !== null) ? (
              <TransportPanel
                t={t}
                locale={locale}
                points={points}
                needsTransport={transport.needsTransport}
                currentPoint={transport.point}
                locked={isTransportLocked(event, ticket.status)}
                save={updateTransportAction}
              />
            ) : null
          }
        />
      )}

      {/* Active ticket whose QR failed to load: keep whatever copy the device already has. */}
      {ticket?.status === "active" && !qr ? null : (
        <OfflineTicketSync
          ticket={
            ticket && qr
              ? { holderName: name, reference: ticket.reference, qrSvg: qr.svg, eventTitle, dateText, venueText, transportText, locale }
              : null
          }
        />
      )}
      {ticket ? <InstallAppCard t={t.pwa} className="mt-12 max-w-2xl" /> : null}

      {profile ? (
        <section aria-labelledby="profile-heading" className="no-print mt-14 max-w-2xl">
          <h2 id="profile-heading" className="font-display text-3xl font-bold uppercase">
            {t.dashboard.profileTitle}
          </h2>
          <p className="mb-5 mt-1 text-sm text-ink/70">
            {t.auth.email}: <span className="ltr-iso font-semibold">{profile.email}</span>
          </p>
          <Card className="p-6">
            <ProfileForm
              t={t}
              locale={locale}
              initial={{
                fullName: profile.full_name,
                schoolName: profile.school_name,
                schoolYear: profile.school_year,
                governorate: profile.governorate,
                phone: profile.phone ?? "",
                marketingOptIn: profile.marketing_opt_in,
              }}
            />
          </Card>
        </section>
      ) : null}
    </div>
  );
}
