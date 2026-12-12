"use client";

import { Check, CircleCheckBig, LocateFixed, MapPin, Navigation, Pause, RotateCcw, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { busFinishAction, busPingAction, busStopAction, type BusActionState } from "@/app/actions/buses";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import {
  busProgress,
  busRiders,
  formatAgo,
  formatCairoTime,
  nextStop,
  PING_INTERVAL_MS,
  tripState,
  type BusView,
} from "@/lib/bus-tracking";
import type { Locale } from "@/lib/constants";
import { formatClockTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { TrackerAppSetup, type TrackerActions } from "./tracker-app-setup";

/** Server actions, injectable so the development preview can run without a backend. */
export interface BusModeratorActions {
  ping: typeof busPingAction;
  stop: typeof busStopAction;
  finish: typeof busFinishAction;
}

const realActions: BusModeratorActions = { ping: busPingAction, stop: busStopAction, finish: busFinishAction };

type GeoStatus = "idle" | "starting" | "sharing" | "denied" | "unavailable";

interface Fix {
  lat: number;
  lng: number;
  accuracy: number | null;
  heading: number | null;
  speed: number | null;
  at: number;
}

interface BatteryLike {
  level: number;
}

const resumeKey = (busId: string) => `bousla.bus.sharing.${busId}`;

/**
 * The bus moderator's phone page: shares the bus's location while open and
 * marks each pickup checkpoint as reached. Phones pause location in the
 * background, so the page keeps the screen awake (Wake Lock) and asks the
 * moderator to keep it open.
 */
export function BusModerator({
  t,
  locale,
  bus,
  dayLabel,
  actions = realActions,
  trackerActions,
}: {
  t: Dictionary;
  locale: Locale;
  bus: BusView;
  dayLabel: string;
  actions?: BusModeratorActions;
  trackerActions?: TrackerActions;
}) {
  const b = t.busMod;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busyPoint, setBusyPoint] = useState<string | null>(null);
  const [status, setStatus] = useState<GeoStatus>("idle");
  const [fix, setFix] = useState<Fix | null>(null);
  const [lastSent, setLastSent] = useState<number | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [wakeLocked, setWakeLocked] = useState(false);
  const [online, setOnline] = useState(true);
  const [actionError, setActionError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const watchId = useRef<number | null>(null);
  const fixRef = useRef<Fix | null>(null);
  const sentFixAt = useRef<number>(0);
  const sending = useRef(false);
  const wakeLock = useRef<{ release: () => Promise<void> } | null>(null);
  const battery = useRef<BatteryLike | null>(null);
  const sharingRef = useRef(false);

  const state = tripState(bus);
  const arrived = state === "arrived";
  const progress = busProgress(bus.stops);
  const next = nextStop(bus.stops);
  const name = (s: { name_en: string; name_ar: string }) => (locale === "ar" ? s.name_ar : s.name_en);

  // Clock for "sent 8 s ago".
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  const requestWakeLock = useCallback(async () => {
    const wl = (navigator as Navigator & { wakeLock?: { request: (type: "screen") => Promise<{ release: () => Promise<void>; addEventListener: (e: string, f: () => void) => void }> } }).wakeLock;
    if (!wl || document.visibilityState !== "visible") return;
    try {
      const lock = await wl.request("screen");
      wakeLock.current = lock;
      setWakeLocked(true);
      lock.addEventListener("release", () => setWakeLocked(false));
    } catch {
      setWakeLocked(false);
    }
  }, []);

  /** Stops the GPS watch and screen lock (also on leaving the page). */
  const teardown = useCallback(() => {
    sharingRef.current = false;
    if (watchId.current != null) navigator.geolocation?.clearWatch(watchId.current);
    watchId.current = null;
    void wakeLock.current?.release().catch(() => undefined);
    wakeLock.current = null;
  }, []);

  /** The moderator pressed Stop (or the trip ended): don't resume on reopen. */
  const stopSharing = useCallback(() => {
    teardown();
    setWakeLocked(false);
    setStatus("idle");
    try {
      localStorage.removeItem(resumeKey(bus.id));
    } catch {}
  }, [bus.id, teardown]);

  const send = useCallback(
    async (force = false) => {
      const f = fixRef.current;
      if (!f || sending.current || !sharingRef.current) return;
      if (!force && f.at === sentFixAt.current) return;
      sending.current = true;
      try {
        const r = await actions.ping({
          busId: bus.id,
          lat: f.lat,
          lng: f.lng,
          accuracy: f.accuracy,
          heading: f.heading,
          speed: f.speed,
          battery: battery.current ? Math.round(battery.current.level * 100) : null,
        });
        if (r.outcome === "ok" || r.outcome === "too_soon") {
          sentFixAt.current = f.at;
          setLastSent(Date.now());
          setSendError(null);
        } else if (r.outcome === "finished") {
          stopSharing();
          router.refresh();
        } else {
          setSendError(r.outcome === "auth" ? b.errorAuth : r.outcome === "forbidden" ? b.errorForbidden : b.errorSend);
        }
      } catch {
        setSendError(b.errorSend);
      } finally {
        sending.current = false;
      }
    },
    [actions, bus.id, b, router, stopSharing],
  );

  const startSharing = useCallback(() => {
    if (!("geolocation" in navigator)) {
      setStatus("unavailable");
      return;
    }
    setStatus("starting");
    sharingRef.current = true;
    try {
      localStorage.setItem(resumeKey(bus.id), "1");
    } catch {}
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryLike> };
    nav.getBattery?.().then((bt) => (battery.current = bt)).catch(() => undefined);
    void requestWakeLock();
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        const f: Fix = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
          heading: pos.coords.heading != null && Number.isFinite(pos.coords.heading) ? pos.coords.heading : null,
          speed: pos.coords.speed != null && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null,
          at: pos.timestamp || Date.now(),
        };
        const first = fixRef.current == null;
        fixRef.current = f;
        setFix(f);
        setStatus("sharing");
        if (first) void send(true);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          stopSharing();
          setStatus("denied");
        } else if (!fixRef.current) {
          setStatus("starting");
        }
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 30_000 },
    );
  }, [bus.id, requestWakeLock, send, stopSharing]);

  // Send the latest position every PING_INTERVAL_MS while sharing.
  useEffect(() => {
    if (status !== "sharing") return;
    const id = window.setInterval(() => void send(), PING_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, [status, send]);

  // Back on screen: take the wake lock again and send straight away.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && sharingRef.current) {
        void requestWakeLock();
        void send(true);
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [requestWakeLock, send]);

  // Reopening the page resumes sharing if it was on and permission is still granted.
  useEffect(() => {
    if (arrived) return;
    let resume = false;
    try {
      resume = localStorage.getItem(resumeKey(bus.id)) === "1";
    } catch {}
    if (!resume) return;
    const perms = navigator.permissions;
    if (!perms?.query) return;
    perms
      .query({ name: "geolocation" as PermissionName })
      .then((p) => {
        if (p.state === "granted" && !sharingRef.current) startSharing();
      })
      .catch(() => undefined);
    // Only on mount / bus change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bus.id]);

  useEffect(() => teardown, [teardown]);

  /** The latest position if it is recent and precise enough to pin a checkpoint. */
  const freshFix = useCallback(() => {
    const f = fixRef.current;
    return f && Date.now() - f.at < 60_000 && (f.accuracy == null || f.accuracy <= 150) ? { lat: f.lat, lng: f.lng } : null;
  }, []);

  const run = (fn: () => Promise<BusActionState>, pointId: string | null) => {
    setBusyPoint(pointId);
    setActionError(null);
    start(async () => {
      try {
        const r = await fn();
        if (r.outcome === "updated") router.refresh();
        else setActionError(r.outcome === "rate_limited" ? t.common.rateLimited : r.outcome === "forbidden" ? b.errorForbidden : t.common.genericError);
      } catch {
        setActionError(b.errorOffline);
      } finally {
        setBusyPoint(null);
      }
    });
  };

  const markStop = (pointId: string, reached: boolean) => {
    const at = reached ? freshFix() : null;
    run(() => actions.stop({ busId: bus.id, pointId, reached, lat: at?.lat ?? null, lng: at?.lng ?? null }), pointId);
  };

  const sharing = status === "sharing" || status === "starting";
  const sentAgo = lastSent ? formatAgo(new Date(lastSent).toISOString(), locale, now) : null;

  return (
    <div className="mx-auto max-w-lg space-y-5" data-testid="bus-moderator">
      <Card className="p-5 shadow-brutal-sm">
        <p className="font-display text-sm uppercase tracking-widest text-plum">{dayLabel}</p>
        <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="font-display text-3xl font-bold uppercase leading-none">{bus.name}</h2>
          {bus.plate ? <span className="ltr-iso rounded-md border-2 border-ink px-2 font-mono text-sm">{bus.plate}</span> : null}
        </div>
        <p className="mt-2 text-sm text-ink/75">
          {fmt(b.progress, { reached: progress.reached, total: progress.total })} ·{" "}
          {fmt(b.riders, { count: busRiders(bus.stops) })}
        </p>
      </Card>

      {!arrived ? <TrackerAppSetup t={t} locale={locale} bus={bus} actions={trackerActions} /> : null}

      {arrived ? (
        <Alert tone="success" title={b.arrivedTitle} live>
          {fmt(b.arrivedBody, { time: formatCairoTime(bus.tripFinishedAt, locale) ?? "" })}
        </Alert>
      ) : (
        <Card
          className={cn("p-5 shadow-brutal-sm", status === "sharing" ? "bg-success-bg" : "bg-white")}
          data-testid="share-card"
        >
          {sharing ? (
            <>
              <div className="flex items-center gap-3">
                <span className="relative flex size-4" aria-hidden>
                  <span className="absolute inline-flex size-full rounded-full bg-success opacity-60 motion-safe:animate-ping" />
                  <span className="relative inline-flex size-4 rounded-full bg-success" />
                </span>
                <p className="font-display text-xl font-bold uppercase text-success" role="status">
                  {status === "starting" ? b.findingLocation : b.sharingLive}
                </p>
              </div>
              <p className="mt-2 text-sm text-ink/80" data-testid="share-status">
                {sentAgo ? fmt(b.lastSent, { ago: sentAgo }) : b.notSentYet}
                {fix?.accuracy != null ? ` · ${fmt(b.accuracy, { m: Math.round(fix.accuracy) })}` : ""}
              </p>
              {!online ? <p className="mt-2 text-sm font-semibold text-warning">{b.offline}</p> : null}
              {sendError ? <p className="mt-2 text-sm font-semibold text-danger">{sendError}</p> : null}
              <Alert tone="warning" className="mt-4" title={b.keepOpenTitle}>
                {b.keepOpenBody} {wakeLocked ? b.screenStaysOn : b.screenMayLock}
              </Alert>
              <Button variant="outline" size="sm" className="mt-4" onClick={stopSharing}>
                <Pause aria-hidden />
                {b.stop}
              </Button>
            </>
          ) : (
            <>
              <p className="font-display text-xl font-bold uppercase">{bus.trackerLinkedAt ? b.shareTitleBackup : b.shareTitle}</p>
              <p className="mt-1 text-sm text-ink/80">{b.shareBody}</p>
              {status === "denied" ? (
                <Alert tone="danger" className="mt-3" live>
                  {b.denied}
                </Alert>
              ) : null}
              {status === "unavailable" ? (
                <Alert tone="danger" className="mt-3" live>
                  {b.unavailable}
                </Alert>
              ) : null}
              <Button
                variant={bus.trackerLinkedAt ? "outline" : "success"}
                size="lg"
                className="mt-4 w-full"
                onClick={startSharing}
                data-testid="start-sharing"
              >
                <LocateFixed aria-hidden />
                {b.start}
              </Button>
            </>
          )}
        </Card>
      )}

      {actionError ? (
        <Alert tone="danger" live>
          {actionError}
        </Alert>
      ) : null}

      <section aria-labelledby="bus-stops-title">
        <h3 id="bus-stops-title" className="mb-3 font-display text-2xl font-bold uppercase">
          {b.checkpoints}
        </h3>
        {bus.stops.length === 0 ? (
          <Card className="p-5 text-center shadow-brutal-sm">{b.noStops}</Card>
        ) : (
          <ol className="space-y-3" data-testid="bus-stops">
            {bus.stops.map((s, i) => {
              const isNext = next?.pointId === s.pointId && !arrived;
              const busy = pending && busyPoint === s.pointId;
              return (
                <li key={s.pointId}>
                  <Card
                    className={cn(
                      "p-4 shadow-brutal-sm",
                      s.reachedAt ? "bg-blush-50" : isNext ? "border-[3px] bg-white ring-4 ring-amber/60" : "bg-white",
                    )}
                    aria-current={isNext ? "step" : undefined}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          "flex size-9 shrink-0 items-center justify-center rounded-full border-2 border-ink font-display text-lg font-bold",
                          s.reachedAt ? "bg-success text-white" : isNext ? "bg-amber" : "bg-white",
                        )}
                        aria-hidden
                      >
                        {s.reachedAt ? <Check className="size-5" /> : i + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-lg font-semibold leading-tight">{name(s)}</p>
                        <p className="mt-0.5 flex flex-wrap gap-x-3 text-sm text-ink/70">
                          {s.pickupTime ? <span>{fmt(b.pickupAt, { time: formatClockTime(s.pickupTime, locale) ?? "" })}</span> : null}
                          <span className="inline-flex items-center gap-1">
                            <Users aria-hidden className="size-4" />
                            {fmt(b.riders, { count: s.riders })}
                          </span>
                          {!s.location ? (
                            <span className="inline-flex items-center gap-1">
                              <MapPin aria-hidden className="size-4" />
                              {b.notMapped}
                            </span>
                          ) : null}
                        </p>
                        {s.reachedAt ? (
                          <p className="mt-1 text-sm font-semibold text-success">
                            {fmt(b.reachedAt, { time: formatCairoTime(s.reachedAt, locale) ?? "" })}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {s.reachedAt ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="mt-2"
                        disabled={pending}
                        onClick={() => markStop(s.pointId, false)}
                      >
                        <RotateCcw aria-hidden />
                        {b.undo}
                      </Button>
                    ) : !arrived ? (
                      <Button
                        variant={isNext ? "dark" : "outline"}
                        size={isNext ? "lg" : "sm"}
                        className={cn("mt-3", isNext && "w-full")}
                        disabled={pending}
                        onClick={() => markStop(s.pointId, true)}
                        data-testid={isNext ? "mark-next" : undefined}
                      >
                        <CircleCheckBig aria-hidden />
                        {busy ? b.saving : isNext ? fmt(b.reachedNext, { name: name(s) }) : b.markReached}
                      </Button>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <Card className="p-5 shadow-brutal-sm">
        {arrived ? (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => run(() => actions.finish({ busId: bus.id, finished: false }), null)}>
            <RotateCcw aria-hidden />
            {b.undoArrived}
          </Button>
        ) : (
          <>
            <p className="text-sm text-ink/80">{b.arriveHint}</p>
            <ConfirmDialog
              trigger={
                <Button variant="sunset" size="lg" className="mt-3 w-full" disabled={pending}>
                  <Navigation aria-hidden />
                  {b.arrive}
                </Button>
              }
              title={b.arriveConfirm}
              description={b.arriveConfirmBody}
              confirmLabel={b.arrive}
              cancelLabel={t.common.cancel}
              onConfirm={() =>
                run(async () => {
                  const r = await actions.finish({ busId: bus.id, finished: true });
                  if (r.outcome === "updated") stopSharing();
                  return r;
                }, null)
              }
            />
          </>
        )}
      </Card>
    </div>
  );
}
