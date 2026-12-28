"use client";

import { useEffect, useState } from "react";
import { ATTENDEE_POLL_MS, type WorkshopSeats } from "@/lib/attendee-counter";
import type { Locale } from "@/lib/constants";
import { formatCount } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { takenPercent } from "@/lib/register-nudge";
import { cn } from "@/lib/utils";

/**
 * Live workshop seats: how many are reserved, how many are left, and a bar of
 * the share taken. Asks for the latest numbers every 30 seconds while the tab
 * is visible and notes "+N just reserved" when new bookings arrive. Reserved
 * and left always add up to the capacity, and both come from the server.
 */
export function WorkshopSeatCounter({
  initial,
  t,
  locale,
  className,
}: {
  initial: WorkshopSeats;
  t: Pick<Dictionary, "workshopSeats">;
  locale: Locale;
  className?: string;
}) {
  const [{ seats, added }, setState] = useState({ seats: initial, added: 0 });

  useEffect(() => {
    let stopped = false;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/attendees", { cache: "no-store" });
        if (!res.ok) return;
        const { workshop } = (await res.json()) as { workshop?: WorkshopSeats | null };
        if (stopped || !workshop) return;
        setState((prev) => ({ seats: workshop, added: Math.max(0, workshop.reserved - prev.seats.reserved) }));
      } catch {
        // offline or a blip: keep the last numbers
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

  const s = t.workshopSeats;
  return (
    <section
      aria-label={s.title}
      data-testid="workshop-seats"
      className={cn("w-full max-w-md rounded-2xl border-2 border-ink bg-white p-4 text-ink shadow-brutal", className)}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="font-display text-sm font-bold uppercase tracking-wide">{s.title}</p>
        <span className="inline-flex items-center gap-1.5 rounded bg-ink px-2 py-0.5 text-xs font-bold uppercase text-white">
          <span aria-hidden className="size-2 rounded-full bg-amber motion-desk:animate-pulse" />
          {s.live}
        </span>
      </div>
      <div className="mt-2 flex items-end justify-between gap-4">
        <p className="leading-tight">
          <span className="block font-display text-4xl font-bold tabular-nums" data-testid="workshop-reserved">
            {formatCount(seats.reserved, locale)}
          </span>
          <span className="text-sm font-semibold">{s.reserved}</span>
        </p>
        <p className="text-end leading-tight text-maroon">
          <span className="block font-display text-4xl font-bold tabular-nums" data-testid="workshop-left">
            {formatCount(seats.remaining, locale)}
          </span>
          <span className="text-sm font-semibold">{s.left}</span>
        </p>
      </div>
      <div aria-hidden className="mt-3 h-3 overflow-hidden rounded-full border-2 border-ink bg-blush-50">
        <div
          className="h-full bg-tangerine transition-[width] duration-700 motion-reduce:transition-none"
          style={{ width: `${takenPercent(seats)}%` }}
        />
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-xs font-semibold text-ink/75">
        <span>{fmt(s.of, { capacity: formatCount(seats.capacity, locale) })}</span>
        <span aria-live="polite" className={cn(added > 0 && "text-violet")}>
          {added > 0 ? fmt(s.justReserved, { n: formatCount(added, locale) }) : s.prompt}
        </span>
      </div>
    </section>
  );
}
