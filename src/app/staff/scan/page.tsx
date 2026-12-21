import type { Metadata } from "next";
import { AccessDenied } from "@/components/site/access-denied";
import { SiteHeader } from "@/components/site/header";
import { Scanner, type ScanDay } from "@/components/staff/scanner";
import { Alert } from "@/components/ui/card";
import { getI18n } from "@/lib/i18n/server";
import { requireViewer } from "@/lib/services/auth";
import type { Day } from "@/lib/constants";
import { formatEventDate } from "@/lib/format";
import { getEventDays } from "@/lib/services/events";

export const metadata: Metadata = { title: "Entry scanner", robots: { index: false } };

export default async function StaffScanPage() {
  const viewer = await requireViewer("/staff/scan");
  const { locale, t } = await getI18n();
  const events = await getEventDays();
  const event = events.summit ?? events.workshop;
  const days: ScanDay[] = (["workshop", "summit"] as const).flatMap((d) => {
    const e = events[d];
    return e ? [{ day: d, label: t.days[d], dateText: formatEventDate(e.starts_at, locale, false) ?? t.common.tba }] : [];
  });
  // Default to the day happening today (Cairo), else the next one coming up.
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });
  const upcoming = (["workshop", "summit"] as const)
    .filter((d) => events[d]?.starts_at)
    .map((d) => ({ d, date: new Date(events[d]!.starts_at!).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" }) }));
  const defaultDay: Day | null =
    upcoming.find((u) => u.date === today)?.d ?? upcoming.find((u) => u.date > today)?.d ?? days[days.length - 1]?.day ?? null;

  return (
    <>
      <SiteHeader variant="plain" tabBar={false} />
      <main id="main" className="flex-1 overflow-x-clip bg-paper px-4 py-6">
        {!viewer.isStaff ? (
          <AccessDenied t={t} />
        ) : !event ? (
          <div className="mx-auto max-w-lg">
            <Alert tone="warning">{t.common.notConfigured}</Alert>
          </div>
        ) : (
          <>
            <div className="mx-auto mb-5 max-w-lg">
              <p className="font-display text-sm uppercase tracking-widest text-plum">{t.staff.staffOnly}</p>
              <h1 className="font-display text-4xl font-bold uppercase leading-none">{t.staff.title}</h1>
              <p className="mt-1 text-ink/80">{t.staff.intro}</p>
            </div>
            <Scanner t={t} locale={locale} days={days} defaultDay={defaultDay} />
          </>
        )}
      </main>
    </>
  );
}
