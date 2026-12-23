import { BusLiveBoard } from "@/components/admin/bus-live-board";
import { BusesManager } from "@/components/admin/buses-manager";
import { DayTabs } from "@/components/admin/day-tabs";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { resolveAdminDay } from "@/lib/services/admin-day";
import { busSchemaReady, getBusBoard, listCheckpoints } from "@/lib/services/buses";
import { getTransportSummary } from "@/lib/services/transport";
import { requireAdminPage } from "@/lib/services/auth";

/** Live bus tracking: the map of the day's buses, then bus/route/moderator setup. */
export default async function BusesPage(props: PageProps<"/admin/buses">) {
  await requireAdminPage();
  const { locale, t } = await getI18n();
  const sel = await resolveAdminDay((await props.searchParams).day);
  const event = sel?.event;
  if (!sel || !event) return <Alert tone="warning">{t.common.notConfigured}</Alert>;
  if (!(await busSchemaReady())) return <Alert tone="warning">{t.admin.busesPage.schemaMissing}</Alert>;
  const [board, checkpoints, summary] = await Promise.all([
    getBusBoard(event.id, sel.day),
    listCheckpoints(event.id),
    getTransportSummary(event.id),
  ]);

  return (
    <div className="space-y-10">
      <DayTabs t={t} path="/admin/buses" current={sel.day} available={sel.available} />
      <section aria-labelledby="live-title" className="space-y-4">
        <div>
          <h2 id="live-title" className="font-display text-2xl font-bold uppercase">
            {t.admin.busesPage.liveTitle}
          </h2>
          <p className="mt-1 max-w-3xl text-ink/80">{t.admin.busesPage.liveIntro}</p>
        </div>
        <BusLiveBoard key={`${sel.day}-${board.generatedAt}`} t={t} locale={locale} day={sel.day} initial={board} />
      </section>
      <BusesManager
        key={sel.day}
        t={t}
        locale={locale}
        day={sel.day}
        buses={board.buses.map((b) => ({
          id: b.id,
          name: b.name,
          plate: b.plate,
          sortOrder: b.sortOrder,
          moderatorEmail: b.moderatorEmail,
          stops: b.stops.map((s) => s.pointId),
          started: Boolean(b.tripStartedAt || b.position || b.stops.some((s) => s.reachedAt)),
          trackerLinkedAt: b.trackerLinkedAt,
          source: b.source,
          position: b.position,
        }))}
        checkpoints={checkpoints.map((c) => ({
          id: c.id,
          name_en: c.name_en,
          name_ar: c.name_ar,
          pickup_time: c.pickup_time,
          is_active: c.is_active,
          location: c.latitude != null && c.longitude != null ? { lat: c.latitude, lng: c.longitude } : null,
          riders: summary?.points[c.id] ?? 0,
        }))}
      />
    </div>
  );
}
