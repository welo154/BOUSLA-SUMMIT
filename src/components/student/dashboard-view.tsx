import { CheckCircle2, ExternalLink, Info, MapPin, Navigation, ScanLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { Locale, TicketStatus } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import { venueDirectionsUrl, venueLocation, venueMapUrl } from "@/lib/venue";
import { TicketActions, type TicketImageData } from "./ticket-actions";
import { TicketCard, type TicketDayRow } from "./ticket-card";

/** One place the student needs to get to (one per booked day). */
export interface DashboardPlace {
  key: string;
  title: string;
  venueText: string;
  address: string | null;
  mapUrl: string;
  directionsUrl: string;
}

/** Presentational dashboard body shared by /dashboard and the dev preview. */
export function DashboardTicketSection({
  t,
  locale,
  holderName,
  reference,
  status,
  qr,
  eventTitle,
  dateText,
  venueText,
  checkedInText,
  canResend,
  transportText = null,
  transportPanel = null,
  mapUrl = null,
  days = null,
  sideTop = null,
  places = null,
  parentOf = null,
}: {
  t: Dictionary;
  locale: Locale;
  holderName: string;
  reference: string;
  status: TicketStatus;
  qr: { svg: string; pngDataUrl: string } | null;
  eventTitle: string;
  dateText: string;
  venueText: string;
  checkedInText: string | null;
  canResend: boolean;
  transportText?: string | null;
  /** Optional "change transport" card shown in the side column. */
  transportPanel?: React.ReactNode;
  /** Organiser-set Google Maps link (admin settings); falls back to the school's place page. */
  mapUrl?: string | null;
  /** Per-day rows on a ticket that covers more than one day. */
  days?: TicketDayRow[] | null;
  /** Shown first in the side column (payment panel, add-a-day…). */
  sideTop?: React.ReactNode;
  /** Venues per booked day; defaults to the summit venue. */
  places?: DashboardPlace[] | null;
  /** Parent tickets: "Parent of …". */
  parentOf?: string | null;
}) {
  const venues: DashboardPlace[] = places ?? [
    {
      key: "summit",
      title: venueText,
      venueText,
      address: venueLocation.fullAddress[locale],
      mapUrl: venueMapUrl(mapUrl),
      directionsUrl: venueDirectionsUrl(),
    },
  ];
  const image: TicketImageData | null = qr
    ? {
        pngDataUrl: qr.pngDataUrl,
        holderName,
        reference,
        eventTitle,
        dateText,
        venueText,
        transportText: transportText ? `${t.transport.onTicket}: ${transportText}` : null,
        studentPassLabel: t.ticketArt.studentPass,
        referenceLabel: t.dashboard.reference,
        note: t.dashboard.screenshotNote,
      }
    : null;
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)]">
      <section aria-labelledby="ticket-heading">
        <h2 id="ticket-heading" className="no-print mb-5 font-display text-3xl font-bold uppercase">
          {t.dashboard.yourTicket}
        </h2>
        <TicketCard
          t={t}
          holderName={holderName}
          reference={reference}
          status={status}
          qrSvg={qr?.svg ?? null}
          eventTitle={eventTitle}
          dateText={dateText}
          venueText={venueText}
          checkedInText={checkedInText}
          transportText={transportText}
          days={days}
          parentOf={parentOf}
        />
        <TicketActions t={t} image={image} canResend={canResend} />
      </section>

      <div className="no-print space-y-6">
        {sideTop}
        <Card className="p-6" data-reveal="end" style={{ "--d": "150ms" } as React.CSSProperties}>
          <div className="flex items-start gap-3">
            {status === "active" ? (
              <CheckCircle2 aria-hidden className="anim-check mt-0.5 size-7 shrink-0 text-success" />
            ) : (
              <Info aria-hidden className="mt-0.5 size-7 shrink-0 text-violet" />
            )}
            <div>
              <p className="font-display text-2xl font-bold uppercase">{t.ticketStatus[status]}</p>
              <p className="text-ink/80">{t.ticketStatus[`${status}Body`]}</p>
            </div>
          </div>
        </Card>
        {transportPanel}
        <Card className="p-6" data-reveal="end" style={{ "--d": "225ms" } as React.CSSProperties} data-testid="getting-there">
          <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
            <MapPin aria-hidden className="size-6" />
            {t.venue.gettingThere}
          </h2>
          <p className="mt-2 text-ink/80">{t.venue.gettingThereBody}</p>
          {venues.map((v) => (
            <div key={v.key} className="mt-4" data-testid={`venue-${v.key}`}>
              {venues.length > 1 ? <p className="font-display text-lg font-bold uppercase">{v.title}</p> : null}
              <p className="mt-1 rounded-xl border-2 border-dashed border-ink bg-blush-50 p-3 text-sm">
                <span className="block font-semibold">{v.venueText}</span>
                {v.address ? <span className="block">{v.address}</span> : null}
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <Button asChild variant="sunset" size="sm">
                  <a href={v.directionsUrl} target="_blank" rel="noopener noreferrer">
                    <Navigation aria-hidden />
                    {t.venue.directions}
                  </a>
                </Button>
                <Button asChild variant="outline" size="sm">
                  <a href={v.mapUrl} target="_blank" rel="noopener noreferrer">
                    <ExternalLink aria-hidden />
                    {t.venue.openMap}
                  </a>
                </Button>
              </div>
            </div>
          ))}
        </Card>
        <Card className="p-6" data-reveal="end" style={{ "--d": "300ms" } as React.CSSProperties}>
          <h2 className="flex items-center gap-2 font-display text-2xl font-bold uppercase">
            <ScanLine aria-hidden className="size-6" />
            {t.dashboard.instructionsTitle}
          </h2>
          <ol className="mt-4 space-y-3">
            {t.dashboard.instructions.map((step, i) => (
              <li key={step} className="flex gap-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-blush font-display font-bold">
                  {i + 1}
                </span>
                <span className="pt-1">{step}</span>
              </li>
            ))}
          </ol>
          <p className="mt-5 rounded-xl border-2 border-dashed border-ink bg-warning-bg/60 p-3 text-sm">{t.dashboard.screenshotNote}</p>
        </Card>
      </div>
    </div>
  );
}
