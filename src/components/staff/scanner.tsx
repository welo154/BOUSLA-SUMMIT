"use client";

import {
  Ban,
  Camera,
  CameraOff,
  CheckCircle2,
  CircleAlert,
  Clock,
  Loader2,
  RefreshCw,
  Search,
  ShieldX,
  SwitchCamera,
  UserCheck,
  WifiOff,
  XCircle,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { StaffBadge } from "@/components/student/staff-badge";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form-controls";
import { SCHOOL_YEAR_LABELS, type Day, type Locale, type SchoolYear } from "@/lib/constants";
import { formatDateTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type ScanInput = { qr: string } | { reference: string };

interface ScanResult {
  outcome:
    | "valid"
    | "approved"
    | "already_checked_in"
    | "cancelled"
    | "revoked"
    | "invalid"
    | "wrong_event"
    | "outside_window"
    | "unpaid"
    | "forbidden";
  fullName?: string;
  reference?: string;
  schoolYear?: string;
  checkedInAt?: string | null;
  days?: string[];
  facultyEn?: string | null;
  facultyAr?: string | null;
  needsTransport?: boolean | null;
  pickupEn?: string | null;
  pickupAr?: string | null;
  isParent?: boolean;
  isStaff?: boolean;
  childName?: string | null;
}

/** A day staff can scan for. */
export interface ScanDay {
  day: Day;
  label: string;
  dateText: string;
}

const DAY_KEY = "bousla.scanDay";

type ErrorKind = "offline" | "server" | "rate_limited" | "forbidden";
type CameraState = "off" | "starting" | "on" | "denied" | "unavailable";

type View =
  | { kind: "ready" }
  | { kind: "checking" }
  | { kind: "result"; result: ScanResult; input: ScanInput }
  | { kind: "approving"; result: ScanResult; input: ScanInput }
  | { kind: "error"; error: ErrorKind; input: ScanInput | null; during: "lookup" | "approve"; result?: ScanResult };

const REF_RE = /^\s*(BSL)?[\s-]*[0-9A-Za-z]{4}[\s-]*[0-9A-Za-z]{4}\s*$/i;

async function postScan(
  path: "/api/staff/lookup" | "/api/staff/approve",
  input: ScanInput,
  day: Day | null,
): Promise<ScanResult | { error: ErrorKind }> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) return { error: "offline" };
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(day ? { ...input, day } : input),
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    return { error: "offline" };
  }
  if (res.status === 429) return { error: "rate_limited" };
  if (res.status === 401 || res.status === 403) return { error: "forbidden" };
  if (!res.ok) return { error: "server" };
  try {
    const data = (await res.json()) as ScanResult;
    if (!data || typeof data.outcome !== "string") return { error: "server" };
    return data;
  } catch {
    return { error: "server" };
  }
}

export function Scanner({
  t,
  locale,
  days = [],
  defaultDay = null,
}: {
  t: Dictionary;
  locale: Locale;
  /** Days to choose from; empty means the single main event. */
  days?: ScanDay[];
  defaultDay?: Day | null;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const controlsRef = useRef<{ stop: () => void } | null>(null);
  const pausedRef = useRef(false);
  const lastRef = useRef<{ text: string; at: number } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  const [camera, setCamera] = useState<CameraState>("off");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceIndex, setDeviceIndex] = useState<number | null>(null);
  const [view, setView] = useState<View>({ kind: "ready" });
  const [manual, setManual] = useState("");
  const [manualError, setManualError] = useState<string | undefined>();
  const [day, setDay] = useState<Day | null>(defaultDay ?? days[0]?.day ?? null);
  const dayRef = useRef(day);
  useEffect(() => {
    dayRef.current = day;
  }, [day]);

  // Remember the door's day on this device (a reload shouldn't switch it).
  useEffect(() => {
    const saved = window.localStorage.getItem(DAY_KEY) as Day | null;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore a client-only preference
    if (saved && days.some((d) => d.day === saved)) setDay(saved);
  }, [days]);
  const pickDay = (d: Day) => {
    setDay(d);
    window.localStorage.setItem(DAY_KEY, d);
    setView({ kind: "ready" });
    lastRef.current = null;
    pausedRef.current = false;
  };

  const stopCamera = useCallback(() => {
    controlsRef.current?.stop();
    controlsRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, []);

  // Always release the camera when leaving the page or backgrounding it.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") {
        stopCamera();
        setCamera((c) => (c === "on" || c === "starting" ? "off" : c));
      }
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", stopCamera);
    return () => {
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", stopCamera);
      stopCamera();
    };
  }, [stopCamera]);

  const showResult = useCallback((next: View) => {
    setView(next);
    requestAnimationFrame(() => resultRef.current?.focus());
  }, []);

  const lookup = useCallback(
    async (input: ScanInput) => {
      pausedRef.current = true; // pause decoding while a result is displayed
      setView({ kind: "checking" });
      const r = await postScan("/api/staff/lookup", input, dayRef.current);
      if ("error" in r) return showResult({ kind: "error", error: r.error, input, during: "lookup" });
      if (typeof navigator.vibrate === "function") navigator.vibrate(r.outcome === "valid" ? 60 : [80, 60, 80]);
      showResult({ kind: "result", result: r, input });
    },
    [showResult],
  );

  const onDecoded = useCallback(
    (text: string) => {
      if (pausedRef.current) return;
      const now = Date.now();
      if (lastRef.current && lastRef.current.text === text && now - lastRef.current.at < 3000) return;
      lastRef.current = { text, at: now };
      void lookup({ qr: text });
    },
    [lookup],
  );

  const startCamera = useCallback(
    async (index: number | null) => {
      stopCamera();
      if (!navigator.mediaDevices?.getUserMedia) {
        setCamera("unavailable");
        return;
      }
      setCamera("starting");
      try {
        const deviceId = index !== null ? devices[index]?.deviceId : undefined;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: deviceId
            ? { deviceId: { exact: deviceId } }
            : { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
        });
        streamRef.current = stream;
        const { BrowserQRCodeReader } = await import("@zxing/browser");
        const reader = new BrowserQRCodeReader(undefined, { delayBetweenScanAttempts: 150, delayBetweenScanSuccess: 600 });
        const video = videoRef.current;
        if (!video) throw new Error("no video element");
        controlsRef.current = await reader.decodeFromStream(stream, video, (result) => {
          if (result) onDecoded(result.getText());
        });
        setCamera("on");
        // Device labels are only available after permission is granted.
        const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
        setDevices(all);
        if (index === null) {
          const activeId = stream.getVideoTracks()[0]?.getSettings().deviceId;
          const found = all.findIndex((d) => d.deviceId === activeId);
          setDeviceIndex(found >= 0 ? found : 0);
        }
      } catch (err) {
        stopCamera();
        const name = err instanceof DOMException ? err.name : "";
        setCamera(name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable");
      }
    },
    [devices, onDecoded, stopCamera],
  );

  const switchCamera = () => {
    if (devices.length < 2) return;
    const next = ((deviceIndex ?? 0) + 1) % devices.length;
    setDeviceIndex(next);
    void startCamera(next);
  };

  const approve = async () => {
    if (view.kind !== "result" && !(view.kind === "error" && view.during === "approve")) return;
    const input = view.input;
    const result = view.kind === "result" ? view.result : view.result;
    if (!input || !result) return;
    setView({ kind: "approving", result, input });
    const r = await postScan("/api/staff/approve", input, dayRef.current);
    if ("error" in r) return showResult({ kind: "error", error: r.error, input, during: "approve", result });
    if (typeof navigator.vibrate === "function") navigator.vibrate(r.outcome === "approved" ? [40, 40, 120] : [80, 60, 80]);
    showResult({ kind: "result", result: r, input });
  };

  const next = () => {
    setView({ kind: "ready" });
    setManual("");
    lastRef.current = null;
    pausedRef.current = false;
  };

  const submitManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!REF_RE.test(manual)) {
      setManualError(t.staff.referenceInvalid);
      return;
    }
    setManualError(undefined);
    void lookup({ reference: manual.trim() });
  };

  const busy = view.kind === "checking" || view.kind === "approving";
  const dayLabels = Object.fromEntries(days.map((d) => [d.day, d.label])) as Partial<Record<string, string>>;

  return (
    <div className="mx-auto flex w-full max-w-lg flex-col gap-5 pb-40">
      {days.length > 1 ? (
        <fieldset className="rounded-[var(--radius-card)] border-brand bg-white p-3 shadow-brutal-sm" data-testid="scan-day">
          <legend className="sr-only">{t.staff.scanningFor}</legend>
          <p aria-hidden className="mb-2 px-1 font-display text-xs uppercase tracking-widest text-plum">
            {t.staff.scanningFor}
          </p>
          <div className="grid grid-cols-2 gap-2">
            {days.map((d) => (
              <label
                key={d.day}
                className={cn(
                  "flex cursor-pointer flex-col rounded-xl border-2 border-ink px-3 py-2 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2",
                  day === d.day ? "bg-ink text-blush" : "bg-blush-50 hover:bg-blush",
                )}
              >
                <input
                  type="radio"
                  name="scan-day"
                  value={d.day}
                  checked={day === d.day}
                  onChange={() => pickDay(d.day)}
                  disabled={busy}
                  className="sr-only"
                />
                <span className="font-display text-lg font-bold uppercase leading-tight">{d.label}</span>
                <span className="text-xs opacity-80">{d.dateText}</span>
              </label>
            ))}
          </div>
        </fieldset>
      ) : null}
      {/* Camera */}
      <section aria-label={t.staff.title} className="overflow-hidden rounded-[var(--radius-card)] border-brand bg-ink shadow-brutal">
        <div className="relative aspect-[4/3] w-full">
          <video
            ref={videoRef}
            className={cn("absolute inset-0 h-full w-full object-cover", camera !== "on" && "invisible")}
            muted
            playsInline
            autoPlay
            aria-hidden
          />
          {camera === "on" && view.kind === "ready" ? (
            <div aria-hidden className="pointer-events-none absolute inset-[14%] rounded-3xl border-4 border-dashed border-blush/90">
              {/* Decorative overlay only; the decoder reads the raw camera stream. */}
              <div className="scan-line absolute inset-x-[6%] h-1 rounded-full bg-amber shadow-[0_0_14px_3px_rgb(252_188_2/0.75)]" />
            </div>
          ) : null}
          {camera !== "on" ? (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-6 text-center text-blush">
              {camera === "starting" ? <Loader2 aria-hidden className="size-12 animate-spin" /> : null}
              {camera === "off" ? <Camera aria-hidden className="size-12" /> : null}
              {camera === "denied" || camera === "unavailable" ? <CameraOff aria-hidden className="size-12" /> : null}
              {camera === "denied" ? (
                <div role="alert">
                  <p className="font-display text-2xl font-bold uppercase">{t.staff.cameraDenied}</p>
                  <p className="mt-1 text-sm text-blush-50/90">{t.staff.cameraDeniedBody}</p>
                </div>
              ) : null}
              {camera === "unavailable" ? (
                <div role="alert">
                  <p className="font-display text-2xl font-bold uppercase">{t.staff.cameraUnavailable}</p>
                  <p className="mt-1 text-sm text-blush-50/90">{t.staff.cameraUnavailableBody}</p>
                </div>
              ) : null}
              {camera !== "starting" ? (
                <Button onClick={() => void startCamera(deviceIndex)} size="lg">
                  <Camera aria-hidden />
                  {camera === "off" ? t.staff.enableCamera : t.common.retry}
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
        {camera === "on" ? (
          <div className="flex items-center justify-between gap-2 border-t-[3px] border-ink bg-blush-50 p-3">
            <p className="font-display text-sm uppercase tracking-wide" aria-live="polite">
              {view.kind === "ready" ? t.staff.scanning : ""}
            </p>
            <div className="flex gap-2">
              {devices.length > 1 ? (
                <Button variant="outline" size="sm" onClick={switchCamera} aria-label={t.staff.switchCamera}>
                  <SwitchCamera aria-hidden />
                  <span className="hidden min-[380px]:inline">{t.staff.switchCamera}</span>
                </Button>
              ) : null}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  stopCamera();
                  setCamera("off");
                }}
              >
                {t.staff.stopCamera}
              </Button>
            </div>
          </div>
        ) : null}
      </section>

      {/* Result */}
      <div ref={resultRef} tabIndex={-1} aria-live="assertive" className="outline-none">
        {/* Keyed so each new outcome replays its entrance animation. */}
        <div key={panelKey(view)} className={view.kind === "ready" ? undefined : "anim-pop"}>
          <ResultPanel view={view} t={t} locale={locale} dayLabels={dayLabels} />
        </div>
      </div>

      {/* Manual lookup */}
      <section aria-labelledby="manual-title" className="rounded-[var(--radius-card)] border-brand bg-white p-5 shadow-brutal-sm">
        <h2 id="manual-title" className="font-display text-xl font-bold uppercase">
          {t.staff.manualTitle}
        </h2>
        <p className="mb-3 text-sm text-ink/70">{t.staff.manualHint}</p>
        <form onSubmit={submitManual} className="flex items-start gap-2" noValidate>
          <Field id="manual-ref" label={<span className="sr-only">{t.dashboard.reference}</span>} error={manualError} className="flex-1">
            <Input
              id="manual-ref"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder={t.staff.referencePlaceholder}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              dir="ltr"
              maxLength={20}
              className="font-mono uppercase tracking-widest"
              aria-invalid={manualError ? true : undefined}
              aria-describedby={manualError ? "manual-ref-error" : undefined}
            />
          </Field>
          <Button type="submit" variant="dark" disabled={busy} className="shrink-0">
            <Search aria-hidden />
            {t.staff.lookup}
          </Button>
        </form>
      </section>

      {/* Thumb-zone action bar */}
      <div className="fixed inset-x-0 bottom-0 z-30 border-t-[3px] border-ink bg-white/95 p-4 backdrop-blur">
        <div className="mx-auto flex max-w-lg flex-col gap-3">
          {(view.kind === "result" && view.result.outcome === "valid") || view.kind === "approving" || (view.kind === "error" && view.during === "approve") ? (
            <Button variant="success" size="xl" className="w-full" onClick={() => void approve()} disabled={view.kind === "approving"} data-testid="approve-entry">
              {view.kind === "approving" ? <Loader2 aria-hidden className="animate-spin" /> : <UserCheck aria-hidden />}
              {view.kind === "approving" ? t.staff.approving : t.staff.approve}
            </Button>
          ) : null}
          {view.kind === "result" || view.kind === "error" ? (
            <Button variant="outline" size="lg" className="w-full" onClick={next} data-testid="scan-next">
              <RefreshCw aria-hidden />
              {t.staff.nextScan}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function panelKey(view: View): string {
  if (view.kind === "result") return `result-${view.result.outcome}`;
  if (view.kind === "approving") return "result-valid";
  if (view.kind === "error") return `error-${view.error}-${view.during}`;
  return view.kind;
}

type Labels = Partial<Record<string, string>>;

function ResultPanel({ view, t, locale, dayLabels }: { view: View; t: Dictionary; locale: Locale; dayLabels: Labels }) {
  if (view.kind === "ready") return null;
  if (view.kind === "checking") {
    return (
      <Panel tone="neutral" icon={<Loader2 className="size-10 animate-spin" />} title={t.common.loading} testId="scan-checking" />
    );
  }
  if (view.kind === "error") {
    const map: Record<ErrorKind, { title: string; body?: string; icon: ReactNode }> = {
      offline: { title: t.staff.offline, body: t.staff.offlineBody, icon: <WifiOff className="size-10" /> },
      server: { title: t.staff.serverError, body: t.staff.serverErrorBody, icon: <CircleAlert className="size-10" /> },
      rate_limited: { title: t.staff.rateLimited, icon: <Clock className="size-10" /> },
      forbidden: { title: t.staff.forbidden, icon: <ShieldX className="size-10" /> },
    };
    const m = map[view.error];
    return (
      <Panel tone="danger" icon={m.icon} title={m.title} body={m.body} testId={`scan-error-${view.error}`}>
        {view.result?.fullName ? <Person result={view.result} t={t} locale={locale} dayLabels={dayLabels} /> : null}
      </Panel>
    );
  }

  const r = view.result;
  const approving = view.kind === "approving";
  switch (r.outcome) {
    case "valid":
      return (
        <Panel tone="valid" icon={<UserCheck className="size-10" />} title={t.staff.valid} body={t.staff.confirmName} testId="scan-valid">
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
          {approving ? <span className="sr-only">{t.staff.approving}</span> : null}
        </Panel>
      );
    case "approved":
      return (
        <Panel tone="success" icon={<CheckCircle2 className="anim-check size-12" />} title={t.staff.approved} testId="scan-approved">
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
        </Panel>
      );
    case "already_checked_in":
      return (
        <Panel
          tone="warning"
          icon={<Clock className="size-10" />}
          title={t.staff.alreadyCheckedIn}
          body={fmt(t.staff.alreadyCheckedInAt, { time: formatDateTime(r.checkedInAt ?? null, locale) })}
          testId="scan-already"
        >
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
        </Panel>
      );
    case "cancelled":
    case "revoked":
      return (
        <Panel tone="danger" icon={<Ban className="size-10" />} title={r.outcome === "revoked" ? t.staff.revoked : t.staff.cancelled} testId={`scan-${r.outcome}`}>
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
        </Panel>
      );
    case "unpaid":
      return (
        <Panel tone="danger" icon={<Ban className="size-10" />} title={t.staff.unpaid} body={t.staff.unpaidBody} testId="scan-unpaid">
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
        </Panel>
      );
    case "wrong_event":
      // The code is real but for another day: say which day(s) it is for.
      return r.fullName && r.days && r.days.length > 0 ? (
        <Panel
          tone="danger"
          icon={<XCircle className="size-10" />}
          title={t.staff.wrongDay}
          body={fmt(t.staff.wrongDayBody, { days: r.days.map((d) => dayLabels[d] ?? d).join(" + ") })}
          testId="scan-wrong-day"
        >
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
        </Panel>
      ) : (
        <Panel tone="danger" icon={<XCircle className="size-10" />} title={t.staff.wrongEvent} testId="scan-wrong-event" />
      );
    case "outside_window":
      return (
        <Panel tone="warning" icon={<Clock className="size-10" />} title={t.staff.outsideWindow} testId="scan-outside-window">
          <Person result={r} t={t} locale={locale} dayLabels={dayLabels} />
        </Panel>
      );
    case "forbidden":
      return <Panel tone="danger" icon={<ShieldX className="size-10" />} title={t.staff.forbidden} testId="scan-forbidden" />;
    default:
      return <Panel tone="danger" icon={<XCircle className="size-10" />} title={t.staff.invalid} body={t.staff.invalidBody} testId="scan-invalid" />;
  }
}

const panelTones = {
  neutral: "bg-blush-50 text-ink",
  valid: "bg-lavender text-ink",
  success: "bg-success-bg text-success",
  warning: "bg-warning-bg text-warning",
  danger: "bg-danger-bg text-danger",
} as const;

function Panel({
  tone,
  icon,
  title,
  body,
  children,
  testId,
}: {
  tone: keyof typeof panelTones;
  icon: ReactNode;
  title: string;
  body?: string;
  children?: ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className={cn("rounded-[var(--radius-card)] border-brand p-5 shadow-brutal", panelTones[tone])}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="shrink-0">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="font-display text-2xl font-bold uppercase leading-tight sm:text-3xl">{title}</p>
          {body ? <p className="mt-1 font-semibold">{body}</p> : null}
        </div>
      </div>
      {children ? <div className="mt-4">{children}</div> : null}
    </div>
  );
}

function Person({ result, t, locale, dayLabels }: { result: ScanResult; t: Dictionary; locale: Locale; dayLabels: Labels }) {
  const ar = locale === "ar";
  const faculty = ar ? (result.facultyAr ?? result.facultyEn) : (result.facultyEn ?? result.facultyAr);
  const pickup = ar ? (result.pickupAr ?? result.pickupEn) : (result.pickupEn ?? result.pickupAr);
  const bus =
    result.needsTransport === true ? (pickup ?? "✓") : result.needsTransport === false ? t.staff.ownTransport : null;
  const validFor = result.days && result.days.length > 0 && Object.keys(dayLabels).length > 1 ? result.days : null;
  return (
    <dl className="grid gap-2 rounded-xl border-2 border-ink bg-white p-4 text-ink">
      <div>
        <dt className="font-display text-xs uppercase tracking-widest text-plum">{t.staff.name}</dt>
        <dd className="font-display text-3xl font-bold leading-tight [overflow-wrap:anywhere]" dir="auto" data-testid="scan-name">
          {result.fullName ?? "—"}
        </dd>
        {result.isStaff ? (
          <dd className="mt-1" data-testid="scan-staff">
            <StaffBadge t={t} />
          </dd>
        ) : null}
        {result.isParent ? (
          <dd className="mt-1 flex flex-wrap items-center gap-2" data-testid="scan-parent">
            <span className="rounded-full border-2 border-ink bg-violet px-3 py-0.5 font-display text-xs font-bold uppercase tracking-widest text-blush">
              {t.parent.badge}
            </span>
            {result.childName ? (
              <span className="font-semibold" dir="auto">
                {fmt(t.parent.parentOf, { name: result.childName })}
              </span>
            ) : null}
          </dd>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        <div>
          <dt className="font-display text-xs uppercase tracking-widest text-plum">{t.dashboard.reference}</dt>
          <dd className="ltr-iso font-mono text-lg font-bold">{result.reference ?? "—"}</dd>
        </div>
        {result.schoolYear ? (
          <div>
            <dt className="font-display text-xs uppercase tracking-widest text-plum">{t.staff.year}</dt>
            <dd className="font-semibold">{SCHOOL_YEAR_LABELS[result.schoolYear as SchoolYear]?.[locale] ?? result.schoolYear}</dd>
          </div>
        ) : null}
        {validFor ? (
          <div>
            <dt className="font-display text-xs uppercase tracking-widest text-plum">{t.staff.validFor}</dt>
            <dd className="font-semibold" data-testid="scan-valid-for">
              {validFor.map((d) => dayLabels[d] ?? d).join(" + ")}
            </dd>
          </div>
        ) : null}
        {faculty ? (
          <div>
            <dt className="font-display text-xs uppercase tracking-widest text-plum">{t.staff.faculty}</dt>
            <dd className="font-semibold" dir="auto" data-testid="scan-faculty">
              {faculty}
            </dd>
          </div>
        ) : null}
        {bus ? (
          <div>
            <dt className="font-display text-xs uppercase tracking-widest text-plum">{t.staff.bus}</dt>
            <dd className="font-semibold" dir="auto">
              {bus}
            </dd>
          </div>
        ) : null}
      </div>
    </dl>
  );
}
