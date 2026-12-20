"use client";

import { Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ATTENDEE_POLL_MS } from "@/lib/attendee-counter";
import type { Locale } from "@/lib/constants";
import { formatCount } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

const COUNT_UP_MS = 1400;

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * "{count} attendees already going": a live counter in the hero. It counts up once
 * when it first appears, then asks for the latest number every 30 seconds
 * while the tab is visible and rolls up with a short "+N just joined" note
 * when new people book. The number is always the real one from the server.
 */
export function LiveAttendees({
  initial,
  t,
  locale,
  className,
}: {
  initial: number;
  t: Pick<Dictionary, "attendees">;
  locale: Locale;
  className?: string;
}) {
  const [target, setTarget] = useState(initial);
  const [shown, setShown] = useState(initial);
  const [joined, setJoined] = useState(0);
  const shownRef = useRef(initial);
  const firstRun = useRef(true);

  // Animate the shown number toward the target.
  useEffect(() => {
    const from = firstRun.current ? Math.max(0, Math.round(target * 0.82)) : shownRef.current;
    firstRun.current = false;
    if (from === target || prefersReducedMotion()) {
      shownRef.current = target;
      setShown(target);
      return;
    }
    let raf = 0;
    const start = performance.now();
    const duration = from < target - 20 ? COUNT_UP_MS : 700;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      const value = Math.round(from + (target - from) * eased);
      shownRef.current = value;
      setShown(value);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target]);

  // Poll for new bookings while the page is visible.
  useEffect(() => {
    let stopped = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/attendees", { cache: "no-store" });
        if (!res.ok) return;
        const { count } = (await res.json()) as { count: number | null };
        if (stopped || typeof count !== "number") return;
        setTarget((prev) => {
          if (count > prev) setJoined(count - prev);
          return Math.max(prev, count); // never visibly count down
        });
      } catch {
        // offline or a blip: keep the last number
      }
    };
    const timer = window.setInterval(refresh, ATTENDEE_POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  // Hide the "+N just joined" note after a few seconds.
  useEffect(() => {
    if (!joined) return;
    const timer = window.setTimeout(() => setJoined(0), 6000);
    return () => window.clearTimeout(timer);
  }, [joined]);

  return (
    <div
      data-testid="live-attendees"
      className={cn(
        "inline-flex items-center gap-3 rounded-2xl border-2 border-ink bg-white px-4 py-3 text-ink shadow-brutal",
        className,
      )}
    >
      <span className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border-2 border-ink bg-amber">
        <Users aria-hidden className="size-5 text-maroon" />
        <span className="absolute -end-1 -top-1 flex size-3" aria-hidden>
          <span className="absolute inline-flex size-full rounded-full bg-magenta opacity-75 motion-safe:animate-ping" />
          <span className="relative inline-flex size-3 rounded-full border border-ink bg-magenta" />
        </span>
      </span>
      <span className="flex flex-col leading-tight">
        <span className="flex items-baseline gap-2">
          {/* Screen readers get the final number, not every animation frame. */}
          <span className="sr-only">{formatCount(target, locale)}</span>
          <span aria-hidden className="font-display text-3xl font-bold tabular-nums">
            {formatCount(shown, locale)}
          </span>
          <span className="font-display text-sm font-semibold uppercase tracking-wide">{t.attendees.going}</span>
        </span>
        <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-ink/70">
          <span className="rounded bg-magenta px-1.5 py-0.5 text-[10px] font-bold text-white">{t.attendees.live}</span>
          <span aria-live="polite" className={cn(joined && "text-violet")}>
            {joined ? fmt(t.attendees.justJoined, { n: formatCount(joined, locale) }) : t.attendees.join}
          </span>
        </span>
      </span>
    </div>
  );
}
