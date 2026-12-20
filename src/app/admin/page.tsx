import { Download, GraduationCap, Mail, Ticket, UsersRound, UserCheck, Users, XCircle, Armchair, MailX, Bus, Hourglass, Banknote, ReceiptText } from "lucide-react";
import { DayTabs } from "@/components/admin/day-tabs";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { isEmailConfigured } from "@/lib/env";
import { getI18n } from "@/lib/i18n/server";
import { resolveAdminDay } from "@/lib/services/admin-day";
import { bookingSchemaReady, getPaymentStats } from "@/lib/services/booking";
import { getEventStats } from "@/lib/services/events";
import { getTransportSummary, transportSchemaReady } from "@/lib/services/transport";
import { requireAdminPage } from "@/lib/services/auth";

export default async function AdminOverviewPage(props: PageProps<"/admin">) {
  await requireAdminPage();
  const { t } = await getI18n();
  const sel = await resolveAdminDay((await props.searchParams).day);
  if (!sel) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  const { event, day } = sel;
  const [stats, transport, schemaReady, bookingReady, payments] = await Promise.all([
    getEventStats(event.id),
    getTransportSummary(event.id),
    transportSchemaReady(),
    bookingSchemaReady(),
    getPaymentStats(),
  ]);
  if (!stats) return <Alert tone="danger">{t.common.genericError}</Alert>;

  const cards = [
    { label: t.admin.stats.registrations, value: stats.registrations, icon: Users },
    { label: t.admin.stats.active, value: stats.active, icon: Ticket },
    { label: t.admin.stats.checked_in, value: stats.checked_in, icon: UserCheck },
    { label: t.admin.stats.remaining, value: `${stats.remaining} / ${stats.capacity}`, icon: Armchair },
    { label: t.admin.stats.cancelledRevoked, value: `${stats.cancelled} / ${stats.revoked}`, icon: XCircle },
    { label: t.admin.stats.emailFailed, value: stats.email_failed, icon: MailX },
    { label: t.admin.stats.pending_payment, value: stats.pending_payment ?? 0, icon: Hourglass },
    { label: t.admin.transportYes, value: transport?.needs_transport ?? 0, icon: Bus },
    // Parents come to the summit only.
    ...(day === "summit" && stats.parents !== undefined
      ? [
          { label: t.admin.stats.students, value: Math.max(stats.active + stats.checked_in + (stats.pending_payment ?? 0) - stats.parents, 0), icon: GraduationCap },
          { label: t.admin.stats.parents, value: stats.parents, icon: UsersRound },
        ]
      : []),
  ];
  const q = `?day=${day}`;

  return (
    <div className="space-y-8">
      <DayTabs t={t} path="/admin" current={day} available={sel.available} />
      {!bookingReady ? (
        <Alert tone="warning" live>
          {t.admin.paymentsPage.schemaMissing}
        </Alert>
      ) : null}
      {payments ? (
        <Link
          href="/admin/payments"
          className="flex flex-wrap items-center gap-x-8 gap-y-3 rounded-[var(--radius-card)] border-2 border-ink bg-white p-5 shadow-brutal-sm hover:bg-blush-50"
          data-testid="payment-summary"
        >
          <span className="flex items-center gap-3">
            <ReceiptText aria-hidden className="size-6" />
            <span className="text-sm font-semibold uppercase tracking-wide text-ink/70">{t.admin.stats.toReview}</span>
            <span className="ltr-iso font-display text-3xl font-bold tabular-nums">{payments.in_review}</span>
          </span>
          <span className="flex items-center gap-3">
            <Hourglass aria-hidden className="size-6" />
            <span className="text-sm font-semibold uppercase tracking-wide text-ink/70">{t.admin.stats.pending_payment}</span>
            <span className="ltr-iso font-display text-3xl font-bold tabular-nums">{payments.awaiting_payment}</span>
          </span>
          <span className="flex items-center gap-3">
            <Banknote aria-hidden className="size-6" />
            <span className="text-sm font-semibold uppercase tracking-wide text-ink/70">{t.admin.stats.revenue}</span>
            <span className="ltr-iso font-display text-3xl font-bold tabular-nums">{payments.revenue_egp.toLocaleString("en-US")}</span>
          </span>
        </Link>
      ) : null}
      {!schemaReady ? (
        <Alert tone="warning" live>
          {t.admin.transportPage.schemaMissing}
        </Alert>
      ) : null}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map(({ label, value, icon: Icon }) => (
          <li key={label}>
            <Card className="flex items-center gap-4 p-5 shadow-brutal-sm">
              <span className="flex size-12 items-center justify-center rounded-full border-2 border-ink bg-blush">
                <Icon aria-hidden className="size-6" />
              </span>
              <div>
                <p className="text-sm font-semibold uppercase tracking-wide text-ink/70">{label}</p>
                <p className="ltr-iso font-display text-4xl font-bold tabular-nums" data-testid={`stat-${label}`}>
                  {value}
                </p>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      <Alert tone={isEmailConfigured() ? "success" : "warning"} title={t.admin.emailStatus}>
        <span className="inline-flex items-center gap-2">
          <Mail aria-hidden className="size-4" />
          {isEmailConfigured() ? t.admin.emailConfigured : t.admin.emailUnconfigured}
        </span>
      </Alert>

      <div className="flex flex-wrap gap-3">
        <Button asChild variant="dark">
          <Link href={`/admin/students${q}`}>{t.admin.students}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href={`/admin/transport${q}`}>
            <Bus aria-hidden />
            {t.admin.transport}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <a href={`/admin/export${q}`}>
            <Download aria-hidden />
            {t.admin.exportCsv}
          </a>
        </Button>
      </div>
    </div>
  );
}
