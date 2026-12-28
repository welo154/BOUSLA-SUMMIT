"use client";

import { Ticket, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, useSyncExternalStore } from "react";
import { BOOK_HREF, BOOK_SUMMIT_HREF, type Locale } from "@/lib/constants";
import { formatCount } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import {
  NUDGE_DELAY_MS,
  NUDGE_DISMISS_KEY,
  NUDGE_SCROLL_FRACTION,
  isFewSeats,
  isNudgeHiddenPath,
  isNudgeSnoozed,
  takenPercent,
  type NudgeData,
} from "@/lib/register-nudge";
import { cn } from "@/lib/utils";

function readDismissedAt(): string | null {
  try {
    return window.localStorage.getItem(NUDGE_DISMISS_KEY);
  } catch {
    return null; // storage blocked (private mode, strict settings)
  }
}

function subscribeStorage(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

/** On the server there is no storage: render nothing until the client knows. */
const SERVER_SNAPSHOT = "server";

/**
 * A small, dismissible "book your workshop seat" reminder pinned to the bottom of
 * the screen. Deliberately gentle:
 *  - appears only after the visitor scrolls a bit or spends a few seconds on
 *    the page, never on first paint;
 *  - steps aside while another register button is already on screen;
 *  - one tap hides it for a few days (remembered in localStorage);
 *  - no focus stealing, no live-region announcements, no motion for visitors
 *    who prefer reduced motion.
 * The server decides whether to render it at all (registration open, viewer
 * has no ticket, not an organiser); `preview` is for the dev harness page.
 */
export function RegisterNudge({
  data,
  t,
  locale,
  preview = false,
}: {
  data: NudgeData;
  t: Pick<Dictionary, "nudge">;
  locale: Locale;
  /** Dev preview only: show on /dev pages too. */
  preview?: boolean;
}) {
  const pathname = usePathname();
  // Snooze check reads localStorage on the client only, so the server render never flashes it.
  const dismissedAt = useSyncExternalStore(subscribeStorage, readDismissedAt, () => SERVER_SNAPSHOT);
  const allowed = dismissedAt !== SERVER_SNAPSHOT && !isNudgeSnoozed(dismissedAt);
  const [armed, setArmed] = useState(false); // scrolled far enough or waited long enough
  const [ctaInView, setCtaInView] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  const hiddenPath = !preview && isNudgeHiddenPath(pathname);

  // Arm after some scrolling or a short delay.
  useEffect(() => {
    if (armed || hiddenPath) return;
    const arm = () => setArmed(true);
    const onScroll = () => {
      if (window.scrollY > window.innerHeight * NUDGE_SCROLL_FRACTION) arm();
    };
    const timer = window.setTimeout(arm, NUDGE_DELAY_MS);
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", onScroll);
    };
  }, [armed, hiddenPath]);

  // Step aside while any on-page register button ([data-register-cta]) is visible.
  useEffect(() => {
    if (hiddenPath || !("IntersectionObserver" in window)) return;
    const visible = new Set<Element>();
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      setCtaInView(visible.size > 0);
    });
    const scan = () => document.querySelectorAll("[data-register-cta]").forEach((el) => io.observe(el));
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => {
      io.disconnect();
      mo.disconnect();
      setCtaInView(false);
    };
  }, [hiddenPath, pathname]);

  const dismiss = () => {
    setDismissed(true);
    try {
      window.localStorage.setItem(NUDGE_DISMISS_KEY, String(Date.now()));
    } catch {
      // Storage blocked: it stays hidden for this visit only.
    }
  };

  if (hiddenPath || !allowed || dismissed) return null;
  const shown = armed && !ctaInView;

  const { seats } = data;
  const workshop = data.day === "workshop";
  const few = seats ? isFewSeats(seats) : false;
  const line = seats
    ? fmt(few ? t.nudge.fewSeats : t.nudge.seats, {
        remaining: formatCount(seats.remaining, locale),
        capacity: formatCount(seats.capacity, locale),
      })
    : t.nudge.noCount;

  return (
    <aside
      aria-label={t.nudge.label}
      aria-hidden={!shown}
      inert={!shown}
      data-testid="register-nudge"
      data-state={shown ? "open" : "closed"}
      className={cn(
        "no-print fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 sm:inset-x-auto sm:end-6 sm:bottom-6 sm:w-[24rem]",
        "transition-[opacity,translate] duration-500 ease-[var(--ease-spring)]",
        shown ? "translate-y-0 opacity-100" : "pointer-events-none translate-y-6 opacity-0",
      )}
    >
      <div className="relative rounded-card border-[3px] border-ink bg-white p-4 text-ink shadow-brutal sm:p-5">
        <button
          type="button"
          onClick={dismiss}
          aria-label={t.nudge.dismiss}
          title={t.nudge.dismiss}
          className="absolute end-2 top-2 inline-flex size-10 items-center justify-center rounded-full text-ink/70 transition-colors hover:bg-blush-50 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
        >
          <X aria-hidden className="size-5" />
        </button>

        <div className="flex items-start gap-3 pe-9">
          <span
            aria-hidden
            className="mt-0.5 inline-flex size-11 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-magenta"
          >
            <Ticket className="size-5 -rotate-12" />
          </span>
          <div className="min-w-0">
            <p className="font-display text-xl font-bold uppercase leading-tight tracking-wide">{workshop ? t.nudge.workshopTitle : t.nudge.title}</p>
            {workshop ? <p className="mt-1 text-sm font-semibold text-violet">{t.nudge.workshopWhen}</p> : null}
            <p className={cn("mt-1 text-sm font-medium", few ? "text-maroon" : "text-ink/80")} data-testid="register-nudge-seats">
              {line}
            </p>
          </div>
        </div>

        {seats ? (
          <div
            aria-hidden
            className="mt-3 h-2 overflow-hidden rounded-full border-2 border-ink bg-blush-50"
          >
            <div
              className={cn("h-full rounded-full", few ? "bg-tangerine" : "bg-orchid")}
              style={{ width: `${Math.max(4, takenPercent(seats))}%` }}
            />
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 sm:mt-4">
          <span className="hidden text-xs text-ink/70 sm:inline">{t.nudge.takes}</span>
          <Link
            href={workshop ? BOOK_HREF : BOOK_SUMMIT_HREF}
            className="inline-flex min-h-11 w-full items-center justify-center gap-2 sm:w-auto rounded-full border-2 border-ink bg-blush px-5 font-display text-base font-semibold uppercase tracking-wide text-ink shadow-brutal-sm transition-[transform,box-shadow,background-color] duration-200 hover:bg-blush-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink active:translate-y-0.5 active:shadow-none motion-safe:hover:-translate-y-0.5"
          >
            <Ticket aria-hidden className="size-4" />
            {workshop ? t.nudge.workshopCta : t.nudge.cta}
          </Link>
        </div>
      </div>
    </aside>
  );
}
