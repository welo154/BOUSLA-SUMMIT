import { OverviewDashboard } from "@/components/admin/overview-dashboard";
import { Alert } from "@/components/ui/card";
import { isEmailConfigured } from "@/lib/env";
import { getI18n } from "@/lib/i18n/server";
import { getDashboardInsights } from "@/lib/services/admin";
import { computeRegistrationState, getCurrentEvent, getEventStats } from "@/lib/services/events";
import { getTransportSummary, transportSchemaReady } from "@/lib/services/transport";

export default async function AdminOverviewPage() {
  const { locale, t } = await getI18n();
  const event = await getCurrentEvent();
  if (!event) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  const now = new Date();
  const [stats, transport, schemaReady, insights] = await Promise.all([
    getEventStats(event.id),
    getTransportSummary(event.id),
    transportSchemaReady(),
    getDashboardInsights(event.id, now),
  ]);
  if (!stats) return <Alert tone="danger">{t.common.genericError}</Alert>;

  return (
    <OverviewDashboard
      t={t}
      locale={locale}
      event={event}
      registration={computeRegistrationState(event, stats.remaining, now)}
      stats={stats}
      transport={transport}
      insights={insights}
      emailConfigured={isEmailConfigured()}
      schemaReady={schemaReady}
      now={now}
    />
  );
}
