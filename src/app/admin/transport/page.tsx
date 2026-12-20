import { Bus, CircleHelp, Footprints } from "lucide-react";
import { TransportManager } from "@/components/admin/transport-manager";
import { Alert, Card } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { DayTabs } from "@/components/admin/day-tabs";
import { resolveAdminDay } from "@/lib/services/admin-day";
import { getTransportSummary, listTransportPoints, transportSchemaReady } from "@/lib/services/transport";
import { requireAdminPage } from "@/lib/services/auth";

export default async function TransportPage(props: PageProps<"/admin/transport">) {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const sel = await resolveAdminDay((await props.searchParams).day);
  const event = sel?.event;
  if (!sel || !event) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  if (!(await transportSchemaReady())) return <Alert tone="warning">{t.admin.transportPage.schemaMissing}</Alert>;
  const [points, summary] = await Promise.all([listTransportPoints(event.id, true), getTransportSummary(event.id)]);

  const cards = [
    { label: t.admin.transportYes, value: summary?.needs_transport ?? 0, icon: Bus },
    { label: t.admin.transportNo, value: summary?.own_transport ?? 0, icon: Footprints },
    { label: t.admin.transportNone, value: summary?.unanswered ?? 0, icon: CircleHelp },
  ];

  return (
    <div className="space-y-8">
      <DayTabs t={t} path="/admin/transport" current={sel.day} available={sel.available} />
      <ul className="grid gap-4 sm:grid-cols-3">
        {cards.map(({ label, value, icon: Icon }) => (
          <li key={label}>
            <Card className="flex items-center gap-4 p-5 shadow-brutal-sm">
              <span className="flex size-12 items-center justify-center rounded-full border-2 border-ink bg-blush">
                <Icon aria-hidden className="size-6" />
              </span>
              <div>
                <p className="text-sm font-semibold uppercase tracking-wide text-ink/70">{label}</p>
                <p className="ltr-iso font-display text-4xl font-bold tabular-nums">{value}</p>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <TransportManager
        key={sel.day}
        day={sel.day}
        t={t}
        locale={locale}
        points={points.map((p) => ({ ...p, riders: summary?.points[p.id] ?? 0, held: summary?.held?.[p.id] ?? 0 }))}
      />
    </div>
  );
}
