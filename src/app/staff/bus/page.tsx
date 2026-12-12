import { Bus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { SiteHeader } from "@/components/site/header";
import { BusModerator } from "@/components/staff/bus-moderator";
import { Alert, Card } from "@/components/ui/card";
import { DAYS, type Day } from "@/lib/constants";
import { formatEventDate } from "@/lib/format";
import { getI18n } from "@/lib/i18n/server";
import { requireViewer } from "@/lib/services/auth";
import { busSchemaReady, listOperableBuses } from "@/lib/services/buses";
import { getEventDays } from "@/lib/services/events";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "My bus", robots: { index: false } };

const cairoDate = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/**
 * Bus moderator page (works in the installed app). Shows the buses this
 * person rides with; admins see every bus and can stand in for a moderator.
 */
export default async function BusModeratorPage(props: PageProps<"/staff/bus">) {
  const viewer = await requireViewer("/staff/bus");
  const { locale, t } = await getI18n();
  const b = t.busMod;
  const wanted = (await props.searchParams).bus;
  const events = await getEventDays();
  const days = DAYS.filter((d) => events[d]);
  const ready = days.length > 0 && (await busSchemaReady());
  const buses = ready ? await listOperableBuses(viewer.user.id, viewer.isAdmin, days.map((d) => events[d]!.id)) : [];
  const dayOf = (eventId: string): Day => days.find((d) => events[d]!.id === eventId) ?? "summit";

  // Today's bus first (Cairo), then the next day coming up, then the rest.
  const today = cairoDate(new Date().toISOString());
  const dateOf = (eventId: string) => {
    const iso = events[dayOf(eventId)]?.starts_at;
    return iso ? cairoDate(iso) : "9999-12-31";
  };
  const rank = (eventId: string) => {
    const d = dateOf(eventId);
    return d === today ? 0 : d > today ? 1 : 2;
  };
  const ordered = [...buses].sort((a, c) => rank(a.eventId) - rank(c.eventId) || dateOf(a.eventId).localeCompare(dateOf(c.eventId)) || a.sortOrder - c.sortOrder);
  const selected = ordered.find((x) => x.id === wanted) ?? ordered[0] ?? null;
  const dayLabel = (eventId: string) => {
    const d = dayOf(eventId);
    const date = formatEventDate(events[d]?.starts_at ?? null, locale, false);
    return [t.days[d], date].filter(Boolean).join(" · ");
  };

  return (
    <>
      <SiteHeader variant="plain" />
      <main id="main" className="flex-1 overflow-x-clip bg-paper px-4 py-6">
        <div className="mx-auto mb-5 max-w-lg">
          <p className="font-display text-sm uppercase tracking-widest text-plum">{b.eyebrow}</p>
          <h1 className="font-display text-4xl font-bold uppercase leading-none">{b.title}</h1>
        </div>
        {!ready ? (
          <div className="mx-auto max-w-lg">
            <Alert tone="warning">{b.notReady}</Alert>
          </div>
        ) : !selected ? (
          <Card className="mx-auto max-w-lg p-6 text-center shadow-brutal-sm" data-testid="no-bus">
            <Bus aria-hidden className="mx-auto size-10" />
            <p className="mt-3 font-display text-xl font-bold uppercase">{b.noBusTitle}</p>
            <p className="mt-2 text-ink/80">{b.noBusBody}</p>
          </Card>
        ) : (
          <>
            {ordered.length > 1 ? (
              <nav aria-label={b.chooseBus} className="mx-auto mb-5 flex max-w-lg flex-wrap gap-2">
                {ordered.map((x) => (
                  <Link
                    key={x.id}
                    href={`/staff/bus?bus=${x.id}`}
                    aria-current={x.id === selected.id ? "page" : undefined}
                    className={cn(
                      "inline-flex min-h-10 items-center rounded-xl border-2 border-ink px-3 text-sm font-semibold",
                      x.id === selected.id ? "bg-violet text-white" : "bg-white hover:bg-blush-50",
                    )}
                  >
                    {x.name} · {t.days[dayOf(x.eventId)]}
                  </Link>
                ))}
              </nav>
            ) : null}
            <BusModerator key={selected.id} t={t} locale={locale} bus={selected} dayLabel={dayLabel(selected.eventId)} />
          </>
        )}
      </main>
    </>
  );
}
