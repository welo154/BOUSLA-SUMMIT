import { BouslaLogo } from "@/components/brand/logo";
import { Sticker } from "@/components/brand/stickers";
import type { Locale } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/*
 * Decorative event ticket for the hero. The outline is an SVG path with real
 * semicircle notches on the tear line and an offset shadow that follows the
 * shape; content is HTML laid over it and sized in container-query units.
 * Not a real ticket and contains no QR code.
 */
const TICKET_PATH =
  "M24 0H412A18 18 0 0 0 448 0H576A24 24 0 0 1 600 24V316A24 24 0 0 1 576 340H448A18 18 0 0 0 412 340H24A24 24 0 0 1 0 316V24A24 24 0 0 1 24 0Z";

export function TicketArt({
  t,
  locale,
  dateText,
  venueText,
  workshop = false,
  className,
}: {
  t: Dictionary;
  locale: Locale;
  dateText: string;
  venueText: string;
  /** The workshop day's ticket instead of the two-day one. */
  workshop?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("relative mx-auto w-full max-w-[600px] text-ink", className)} aria-hidden>
      <div
        className="relative [container-type:inline-size] motion-desk:animate-float [animation-delay:1.5s]"
        style={{ "--r": "-4deg", transform: "rotate(-4deg)" } as React.CSSProperties}
      >
        <svg viewBox="0 0 612 352" className="block w-full rtl:-scale-x-100" focusable="false">
          <path d={TICKET_PATH} transform="translate(10 10)" fill="var(--color-ink)" />
          <path d={TICKET_PATH} transform="translate(1.5 1.5)" fill="var(--color-blush)" stroke="var(--color-ink)" strokeWidth="3" />
          <rect x="18" y="18" width="404" height="306" rx="14" fill="url(#bousla-holo)" opacity="0.55" />
          <line x1="431.5" y1="26" x2="431.5" y2="316" stroke="var(--color-ink)" strokeWidth="3" strokeDasharray="10 9" />
        </svg>

        {/* Overlay content, positioned within the 612×352 frame. */}
        <div className="absolute inset-0 grid grid-cols-[71.5fr_28.5fr] ps-[3.5%] pe-[2%] pt-[4%] pb-[5%]">
          <div className="flex min-w-0 flex-col justify-between pe-[4%]">
            <div className="flex items-start justify-between gap-2">
              <BouslaLogo className="h-[14cqw] w-auto text-ink" />
              <span className="rounded-full border-2 border-ink bg-white px-[2cqw] py-[0.6cqw] font-display text-[2.6cqw] font-semibold uppercase tracking-wider">
                {t.ticketArt.studentPass}
              </span>
            </div>
            <div className="flex items-end gap-[2cqw]">
              <span className={cn("font-display font-bold uppercase leading-[0.8] text-ink", workshop ? "text-[10cqw]" : "text-[15cqw]")}>
                {workshop ? t.ticketArt.workshop : t.ticketArt.twoDays}
              </span>
              <span className="mb-[1cqw] rounded-lg bg-ink px-[1.6cqw] py-[0.5cqw] font-display text-[3.4cqw] font-semibold text-blush">
                {t.ticketArt.price}
              </span>
            </div>
            <dl className="grid grid-cols-2 gap-[2cqw] border-t-2 border-dashed border-ink pt-[2cqw]">
              <div className="min-w-0">
                <dt className="font-display text-[2.2cqw] uppercase tracking-widest text-plum">{t.ticketArt.date}</dt>
                <dd className="truncate font-display text-[3.2cqw] font-semibold leading-tight">{dateText}</dd>
              </div>
              <div className="min-w-0">
                <dt className="font-display text-[2.2cqw] uppercase tracking-widest text-plum">{t.ticketArt.venue}</dt>
                <dd className="line-clamp-2 font-display text-[3.2cqw] font-semibold leading-tight">{venueText}</dd>
              </div>
            </dl>
          </div>
          <div className="flex flex-col items-center justify-between ps-[3%] text-center">
            <span
              className={cn(
                "font-display text-[3.6cqw] font-bold uppercase tracking-[0.2em] text-ink",
                locale === "ar" ? "tracking-normal" : "",
              )}
            >
              {t.ticketArt.admitOne}
            </span>
            <Sticker icon="compass" className="w-[17cqw] motion-desk:animate-[spin_14s_linear_infinite]" rotate={8} />
            <div className="leading-none">
              <span className="block font-display text-[9cqw] font-bold text-ink">7</span>
              <span className="font-display text-[2.6cqw] uppercase tracking-widest text-plum">{workshop ? t.ticketArt.faculties : t.ticketArt.zones}</span>
            </div>
          </div>
        </div>
      </div>

      <Sticker icon="mic" className="absolute -top-14 start-[40%] w-[14%]" rotate={-14} float delay={1100} parallax={-0.08} wiggle />
      <Sticker icon="pencil" className="absolute -bottom-10 start-[10%] w-[16%]" rotate={10} float delay={1250} parallax={0.06} wiggle />
      <Sticker icon="bolt" className="absolute -top-16 end-[-4%] w-[11%]" rotate={12} float delay={1400} parallax={-0.14} wiggle />
      <Sticker icon="smile" className="absolute -bottom-14 end-[-3%] w-[15%]" rotate={-8} float delay={1550} parallax={0.1} wiggle />
    </div>
  );
}
