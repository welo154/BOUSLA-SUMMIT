import { Download, Mail, Ticket, UserCheck, Users, XCircle, Armchair, MailX, Bus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { isEmailConfigured } from "@/lib/env";
import { getI18n } from "@/lib/i18n/server";
import { getCurrentEvent, getEventStats } from "@/lib/services/events";
import { getTransportSummary, transportSchemaReady } from "@/lib/services/transport";

export default async function AdminOverviewPage() {
  const { t } = await getI18n();
  const event = await getCurrentEvent();
  if (!event) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  const [stats, transport, schemaReady] = await Promise.all([
    getEventStats(event.id),
    getTransportSummary(event.id),
    transportSchemaReady(),
  ]);
  if (!stats) return <Alert tone="danger">{t.common.genericError}</Alert>;

  const cards = [
    { label: t.admin.stats.registrations, value: stats.registrations, icon: Users },
    { label: t.admin.stats.active, value: stats.active, icon: Ticket },
    { label: t.admin.stats.checked_in, value: stats.checked_in, icon: UserCheck },
    { label: t.admin.stats.remaining, value: `${stats.remaining} / ${stats.capacity}`, icon: Armchair },
    { label: t.admin.stats.cancelledRevoked, value: `${stats.cancelled} / ${stats.revoked}`, icon: XCircle },
    { label: t.admin.stats.emailFailed, value: stats.email_failed, icon: MailX },
    { label: t.admin.transportYes, value: transport?.needs_transport ?? 0, icon: Bus },
  ];

  return (
    <div className="space-y-8">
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
          <Link href="/admin/students">{t.admin.students}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/admin/transport">
            <Bus aria-hidden />
            {t.admin.transport}
          </Link>
        </Button>
        <Button asChild variant="outline">
          <a href="/admin/export">
            <Download aria-hidden />
            {t.admin.exportCsv}
          </a>
        </Button>
      </div>
    </div>
  );
}
