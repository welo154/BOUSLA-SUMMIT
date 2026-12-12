"use client";

import { Battery, BatteryLow, Check, Crosshair, MapPin, RefreshCw, UserRound, Users } from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import {
  BOARD_REFRESH_MS,
  busProgress,
  busRiders,
  formatAgo,
  formatCairoTime,
  nextStop,
  signalState,
  tripState,
  type BusBoard,
  type BusView,
  type SignalState,
  type TripState,
} from "@/lib/bus-tracking";
import type { Day, Locale } from "@/lib/constants";
import { formatClockTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { busColor } from "./bus-map";

const BusMap = dynamic(() => import("./bus-map").then((m) => m.BusMap), {
  ssr: false,
  loading: () => (
    <div className="h-[min(70vh,560px)] min-h-[360px] w-full animate-pulse rounded-[var(--radius-card)] border-brand bg-blush-50" />
  ),
});

const tripTone: Record<TripState, string> = {
  not_started: "bg-blush-50 text-ink",
  on_the_way: "bg-amber/50 text-ink",
  arrived: "bg-success-bg text-success",
};
const signalTone: Record<SignalState, string> = {
  live: "text-success",
  delayed: "text-warning",
  lost: "text-danger",
  none: "text-ink/60",
};

/**
 * Admin live view: the map plus one card per bus (status, signal freshness,
 * checkpoint progress, next stop, battery, moderator). Refreshes every
 * BOARD_REFRESH_MS while the tab is visible.
 */
export function BusLiveBoard({
  t,
  locale,
  day,
  initial,
  poll = true,
}: {
  t: Dictionary;
  locale: Locale;
  day: Day;
  initial: BusBoard;
  poll?: boolean;
}) {
  const p = t.admin.busesPage;
  const [board, setBoard] = useState(initial);
  const [selected, setSelected] = useState<string | null>(null);
  const [fitSignal, setFitSignal] = useState(0);
  const [error, setError] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/buses?day=${day}`, { cache: "no-store" });
      if (!res.ok) throw new Error(String(res.status));
      setBoard((await res.json()) as BusBoard);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, [day]);

  useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    if (!poll) return () => window.clearInterval(tick);
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, BOARD_REFRESH_MS);
    const onVisible = () => document.visibilityState === "visible" && void refresh();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [poll, refresh]);

  const stats = useMemo(() => {
    const s = { on_the_way: 0, arrived: 0, not_started: 0, attention: [] as BusView[] };
    for (const bus of board.buses) {
      const st = tripState(bus);
      s[st]++;
      const sig = signalState(bus.position?.seenAt, now);
      if (st === "on_the_way" && (sig === "lost" || sig === "none")) s.attention.push(bus);
    }
    return s;
  }, [board, now]);

  const name = (x: { name_en: string; name_ar: string }) => (locale === "ar" ? x.name_ar : x.name_en);
  const refreshedAgo = formatAgo(board.generatedAt, locale, now);

  if (board.buses.length === 0) {
    return (
      <Card className="p-8 text-center shadow-brutal-sm" data-testid="no-buses">
        <p className="font-display text-xl uppercase">{p.emptyLive}</p>
        <p className="mt-2 text-ink/75">{p.emptyLiveHint}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-5" data-testid="bus-live-board">
      <ul className="grid grid-cols-3 gap-3">
        {(
          [
            ["on_the_way", p.onTheWay],
            ["arrived", p.arrived],
            ["not_started", p.notStarted],
          ] as const
        ).map(([k, label]) => (
          <li key={k}>
            <Card className={cn("p-3 shadow-brutal-sm sm:p-4", tripTone[k])}>
              <p className="text-xs font-semibold uppercase tracking-wide sm:text-sm">{label}</p>
              <p className="ltr-iso font-display text-3xl font-bold tabular-nums sm:text-4xl">{stats[k]}</p>
            </Card>
          </li>
        ))}
      </ul>

      {stats.attention.length ? (
        <Alert tone="danger" title={p.attentionTitle} live>
          {stats.attention
            .map((bus) =>
              fmt(p.attentionBus, {
                bus: bus.name,
                ago: formatAgo(bus.position?.seenAt, locale, now) ?? p.never,
                moderator: bus.moderatorEmail ?? p.noModerator,
              }),
            )
            .join(" ")}
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-ink/70">
        <p aria-live="polite">
          {error ? <span className="font-semibold text-danger">{p.refreshFailed}</span> : fmt(p.updated, { ago: refreshedAgo ?? "" })}
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={() => setFitSignal((n) => n + 1)}>
            <Crosshair aria-hidden />
            {p.showAll}
          </Button>
          {poll ? (
            <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={loading}>
              <RefreshCw aria-hidden className={cn(loading && "motion-safe:animate-spin")} />
              {p.refresh}
            </Button>
          ) : null}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
        <BusMap
          board={board}
          locale={locale}
          selectedId={selected}
          onSelect={(id) => setSelected((cur) => (cur === id ? null : id))}
          fitSignal={fitSignal}
          labels={{ venue: p.venue, noSignal: p.signal.lost, mapLabel: p.mapLabel }}
        />

        <ul className="space-y-3 lg:max-h-[560px] lg:overflow-y-auto lg:pe-1" data-testid="bus-cards">
          {board.buses.map((bus, i) => {
            const st = tripState(bus);
            const sig = signalState(bus.position?.seenAt, now);
            const prog = busProgress(bus.stops);
            const nxt = st === "arrived" ? null : nextStop(bus.stops);
            const isSel = selected === bus.id;
            return (
              <li key={bus.id}>
                <Card
                  className={cn("p-4 shadow-brutal-sm transition-colors", isSel && "ring-4 ring-amber/70")}
                  data-testid="bus-card"
                >
                  <button
                    type="button"
                    className="block w-full text-start"
                    aria-expanded={isSel}
                    onClick={() => setSelected(isSel ? null : bus.id)}
                  >
                    <div className="flex items-start gap-3">
                      <span className="mt-1 size-4 shrink-0 rounded-full border-2 border-ink" style={{ background: busColor(i) }} aria-hidden />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-display text-xl font-bold uppercase leading-none">{bus.name}</span>
                          {bus.plate ? <span className="ltr-iso rounded border border-ink/40 px-1.5 font-mono text-xs">{bus.plate}</span> : null}
                          <span className={cn("rounded-full border-2 border-ink px-2 py-0.5 text-xs font-bold uppercase", tripTone[st])}>
                            {p.trip[st]}
                          </span>
                        </div>
                        <p className={cn("mt-1 text-sm font-semibold", signalTone[sig])}>
                          {sig === "none"
                            ? p.signal.none
                            : `${p.signal[sig]} · ${formatAgo(bus.position?.seenAt, locale, now)}${bus.source ? ` · ${p.source[bus.source]}` : ""}`}
                          {bus.battery != null ? (
                            <span className={cn("ms-2 inline-flex items-center gap-1", bus.battery <= 20 ? "text-danger" : "text-ink/70")}>
                              {bus.battery <= 20 ? <BatteryLow aria-hidden className="size-4" /> : <Battery aria-hidden className="size-4" />}
                              <span className="ltr-iso">{bus.battery}%</span>
                            </span>
                          ) : null}
                        </p>
                      </div>
                    </div>

                    <div className="mt-3">
                      <div className="flex justify-between text-xs font-semibold uppercase tracking-wide text-ink/70">
                        <span>{fmt(p.progress, { reached: prog.reached, total: prog.total })}</span>
                        <span className="inline-flex items-center gap-1">
                          <Users aria-hidden className="size-3.5" />
                          {fmt(p.riders, { count: busRiders(bus.stops) })}
                        </span>
                      </div>
                      <div
                        className="mt-1 h-2.5 overflow-hidden rounded-full border-2 border-ink bg-white"
                        role="progressbar"
                        aria-valuemin={0}
                        aria-valuemax={prog.total}
                        aria-valuenow={prog.reached}
                        aria-label={fmt(p.progress, { reached: prog.reached, total: prog.total })}
                      >
                        <div
                          className="h-full"
                          style={{ width: `${prog.total ? (prog.reached / prog.total) * 100 : 0}%`, background: busColor(i) }}
                        />
                      </div>
                    </div>

                    <p className="mt-2 text-sm">
                      {st === "arrived"
                        ? fmt(p.arrivedAt, { time: formatCairoTime(bus.tripFinishedAt, locale) ?? "" })
                        : nxt
                          ? fmt(p.nextStop, {
                              name: name(nxt),
                              time: nxt.pickupTime ? ` (${formatClockTime(nxt.pickupTime, locale)})` : "",
                            })
                          : prog.total
                            ? p.allReached
                            : p.noRoute}
                    </p>
                    <p className="mt-1 inline-flex min-w-0 items-center gap-1 text-xs text-ink/70">
                      <UserRound aria-hidden className="size-3.5 shrink-0" />
                      <span className={cn("ltr-iso truncate", !bus.moderatorEmail && "font-semibold text-warning")}>
                        {bus.moderatorEmail ?? p.noModerator}
                      </span>
                    </p>
                  </button>

                  {isSel && bus.stops.length ? (
                    <ol className="mt-3 space-y-1.5 border-t-2 border-dashed border-ink/20 pt-3 text-sm" data-testid="bus-timeline">
                      {bus.stops.map((s, n) => (
                        <li key={s.pointId} className="flex items-center gap-2">
                          <span
                            className={cn(
                              "flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-xs font-bold",
                              s.reachedAt ? "text-white" : "bg-white",
                            )}
                            style={s.reachedAt ? { background: busColor(i) } : undefined}
                            aria-hidden
                          >
                            {s.reachedAt ? <Check className="size-3.5" /> : n + 1}
                          </span>
                          <span className={cn("min-w-0 flex-1 truncate", s.reachedAt && "text-ink/60")}>{name(s)}</span>
                          {!s.location ? <MapPin aria-label={p.notMapped} className="size-3.5 text-ink/40" /> : null}
                          <span className="ltr-iso shrink-0 text-xs text-ink/70">
                            {s.reachedAt
                              ? formatCairoTime(s.reachedAt, locale)
                              : s.pickupTime
                                ? formatClockTime(s.pickupTime, locale)
                                : ""}
                          </span>
                          <span className="sr-only">{s.reachedAt ? p.reached : p.pending}</span>
                        </li>
                      ))}
                    </ol>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
