import { BouslaLogo } from "@/components/brand/logo";
import { Badge } from "@/components/ui/card";
import type { TicketStatus } from "@/lib/constants";
import { StaffBadge } from "./staff-badge";
import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export interface TicketCardProps {
  t: Dictionary;
  holderName: string;
  reference: string;
  status: TicketStatus;
  qrSvg: string | null;
  eventTitle: string;
  dateText: string;
  venueText: string;
  checkedInText?: string | null;
  /** Pickup point summary or "Own transport"; null hides the row. */
  transportText?: string | null;
  /** Two-day tickets: one row per day (replaces date/venue/transport). */
  days?: TicketDayRow[] | null;
  /** Parent tickets: "Parent of Mona Ali" (shows the parent badge and colour). */
  parentOf?: string | null;
  /** A staff member's free workshop ticket. */
  staff?: boolean;
}

export interface TicketDayRow {
  key: string;
  title: string;
  dateText: string;
  venueText: string;
  /** Faculty (workshop) — optional. */
  detail?: string | null;
  transportText?: string | null;
  /** e.g. "Checked in 9:41" or "Waiting for payment". */
  note?: string | null;
}

/** The student's admission ticket. Also the print layout (.print-ticket). */
export function TicketCard({
  t,
  holderName,
  reference,
  status,
  qrSvg,
  eventTitle,
  dateText,
  venueText,
  checkedInText,
  transportText,
  days = null,
  parentOf = null,
  staff = false,
}: TicketCardProps) {
  const tone = status;
  return (
    <article
      aria-label={t.dashboard.yourTicket}
      data-reveal="tilt"
      className="print-ticket relative mx-auto w-full max-w-md overflow-visible rounded-[var(--radius-ticket)] border-brand bg-white shadow-brutal-lg"
    >
      <header
        className={cn(
          "flex items-center justify-between gap-3 rounded-t-[calc(var(--radius-ticket)-3px)] border-b-[3px] border-ink px-5 py-4 [print-color-adjust:exact]",
          staff ? "bg-ink" : parentOf ? "bg-violet" : "bg-poster",
        )}
      >
        <BouslaLogo className="h-12 w-auto text-blush" />
        <div className="text-end">
          <p className="font-display text-xs uppercase tracking-[0.2em] text-blush-50" data-testid="ticket-pass-kind">
            {staff ? t.staffTicket.pass : parentOf ? t.parent.pass : t.ticketArt.studentPass}
          </p>
          <p className="font-display text-lg font-bold uppercase text-blush">{eventTitle}</p>
        </div>
      </header>

      <div className="px-5 pb-5 pt-5 sm:px-7">
        <div className="flex items-center justify-between gap-3">
          <p className="font-display text-sm uppercase tracking-widest text-plum">{t.dashboard.status}</p>
          <Badge tone={tone} className="text-sm">
            {t.ticketStatus[status]}
          </Badge>
        </div>

        <div
          className={cn(
            "relative mx-auto mt-4 aspect-square w-full max-w-[300px] rounded-2xl border-brand bg-white p-2",
            !qrSvg && "flex items-center justify-center bg-blush-50",
          )}
        >
          {qrSvg ? (
            <div
              role="img"
              aria-label={t.dashboard.qrAlt}
              className="[&_svg]:block [&_svg]:h-full [&_svg]:w-full"
              data-testid="ticket-qr"
              dangerouslySetInnerHTML={{ __html: qrSvg }}
            />
          ) : (
            <p className="px-4 text-center font-display text-lg uppercase text-ink/70">{t.ticketStatus[`${status}Body`]}</p>
          )}
        </div>

        <dl className="mt-5 space-y-3 text-center">
          <div>
            <dt className="sr-only">{t.dashboard.holder}</dt>
            <dd className="font-display text-3xl font-bold uppercase leading-tight [overflow-wrap:anywhere]" dir="auto">
              {holderName}
            </dd>
            {staff ? (
              <dd className="mt-2" data-testid="ticket-staff">
                <StaffBadge t={t} />
              </dd>
            ) : null}
            {parentOf ? (
              <dd className="mt-2 flex flex-wrap items-center justify-center gap-2" data-testid="ticket-parent">
                <span className="rounded-full border-2 border-ink bg-violet px-3 py-0.5 font-display text-xs font-bold uppercase tracking-widest text-blush [print-color-adjust:exact]">
                  {t.parent.badge}
                </span>
                <span className="text-sm font-semibold" dir="auto">
                  {parentOf}
                </span>
              </dd>
            ) : null}
          </div>
          <div>
            <dt className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.dashboard.reference}</dt>
            <dd className="ltr-iso font-mono text-2xl font-bold tracking-[0.12em]" data-testid="ticket-reference">
              {reference}
            </dd>
          </div>
          {checkedInText ? <dd className="text-sm font-semibold text-violet">{checkedInText}</dd> : null}
        </dl>
      </div>

      <div className="ticket-notch border-t-[3px] border-dashed border-ink [--notch-bg:var(--color-paper)] print:[--notch-bg:#fff]" />

      {days && days.length > 0 ? (
        <ol className="divide-y-2 divide-dashed divide-ink/40 px-5 sm:px-7" data-testid="ticket-days">
          {days.map((d) => (
            <li key={d.key} className="py-4">
              <p className="font-display text-lg font-bold uppercase leading-tight">{d.title}</p>
              <p className="font-display text-base font-semibold leading-snug">{d.dateText}</p>
              <p className="text-sm text-ink/80">{d.venueText}</p>
              {d.detail ? (
                <p className="mt-1 text-sm font-semibold text-violet" dir="auto">
                  {d.detail}
                </p>
              ) : null}
              {d.transportText ? (
                <p className="text-sm" dir="auto">
                  <span className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.transport.onTicket}: </span>
                  {d.transportText}
                </p>
              ) : null}
              {d.note ? <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-ink/70">{d.note}</p> : null}
            </li>
          ))}
        </ol>
      ) : (
        <dl className="grid grid-cols-2 gap-4 px-5 py-5 sm:px-7">
          <div className="min-w-0">
            <dt className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.venue.date}</dt>
            <dd className="font-display text-base font-semibold leading-snug">{dateText}</dd>
          </div>
          <div className="min-w-0">
            <dt className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.venue.heading}</dt>
            <dd className="font-display text-base font-semibold leading-snug">{venueText}</dd>
          </div>
          {transportText ? (
            <div className="col-span-2 min-w-0" data-testid="ticket-transport">
              <dt className="font-display text-xs uppercase tracking-[0.2em] text-plum">{t.transport.onTicket}</dt>
              <dd className="font-display text-base font-semibold leading-snug" dir="auto">
                {transportText}
              </dd>
            </div>
          ) : null}
        </dl>
      )}
      <p className="print-only border-t-2 border-dashed border-ink px-6 py-3 text-center text-xs">{t.dashboard.screenshotNote}</p>
    </article>
  );
}
