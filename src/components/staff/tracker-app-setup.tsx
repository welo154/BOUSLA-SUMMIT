"use client";

import { Check, Copy, ExternalLink, KeyRound, Smartphone, Unlink } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { createTrackerLinkAction, revokeTrackerLinkAction, type BusActionState, type TrackerLinkState } from "@/app/actions/buses";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { formatAgo, signalState, type BusView } from "@/lib/bus-tracking";
import type { Locale } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { TRACCAR_ANDROID_URL, TRACCAR_IOS_URL, traccarSetupLink } from "@/lib/tracker-protocol";
import { cn } from "@/lib/utils";

export interface TrackerActions {
  create: (input: { busId: string }) => Promise<TrackerLinkState>;
  revoke: (input: { busId: string }) => Promise<BusActionState>;
}

const realActions: TrackerActions = { create: createTrackerLinkAction, revoke: revokeTrackerLinkAction };

/**
 * Sets up the free Traccar Client app for a bus, so the location keeps
 * going when the phone is locked, in another app or on a call. Shows a
 * one-tap setup link, a QR code (for an organiser to show the moderator)
 * and the two values to type in by hand.
 */
export function TrackerAppSetup({
  t,
  locale,
  bus,
  actions = realActions,
  compact = false,
}: {
  t: Dictionary;
  locale: Locale;
  bus: Pick<BusView, "id" | "name" | "trackerLinkedAt" | "source" | "position">;
  actions?: TrackerActions;
  /** Admin list: no intro card chrome. */
  compact?: boolean;
}) {
  const a = t.busMod.app;
  const router = useRouter();
  const [pending, start] = useTransition();
  const [link, setLink] = useState<{ token: string; serverUrl: string } | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  const setupUrl = link ? traccarSetupLink(link.serverUrl, link.token) : null;

  useEffect(() => {
    if (!setupUrl) return;
    let alive = true;
    void import("qrcode")
      .then((q) => q.toDataURL(setupUrl, { margin: 1, width: 240, errorCorrectionLevel: "M" }))
      .then((url) => alive && setQr(url))
      .catch(() => alive && setQr(null));
    return () => {
      alive = false;
    };
  }, [setupUrl]);

  const makeLink = () =>
    start(async () => {
      setError(null);
      try {
        const r = await actions.create({ busId: bus.id });
        if (r.outcome === "updated" && r.token && r.serverUrl) {
          setQr(null);
          setLink({ token: r.token, serverUrl: r.serverUrl });
          router.refresh();
        } else setError(r.outcome === "rate_limited" ? t.common.rateLimited : t.common.genericError);
      } catch {
        setError(t.busMod.errorOffline);
      }
    });

  const turnOff = () =>
    start(async () => {
      setError(null);
      const r = await actions.revoke({ busId: bus.id }).catch(() => ({ outcome: "error" }));
      if (r.outcome === "updated") {
        setLink(null);
        router.refresh();
      } else setError(t.common.genericError);
    });

  const copy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
      window.setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    } catch {}
  };

  const appLive = bus.source === "app" && signalState(bus.position?.seenAt) === "live";
  const appSeen = bus.source === "app" && bus.position ? formatAgo(bus.position.seenAt, locale) : null;

  const body = (
    <div className="space-y-4" data-testid="tracker-setup">
      {!compact ? (
        <div>
          <p className="flex items-center gap-2 font-display text-xl font-bold uppercase">
            <Smartphone aria-hidden className="size-5" />
            {a.title}
          </p>
          <p className="mt-1 text-sm text-ink/80">{a.intro}</p>
        </div>
      ) : null}

      {bus.trackerLinkedAt ? (
        <p className={cn("text-sm font-semibold", appLive ? "text-success" : "text-ink/75")} role="status" data-testid="tracker-status">
          {appLive
            ? fmt(a.sending, { ago: appSeen ?? "" })
            : appSeen
              ? fmt(a.lastFromApp, { ago: appSeen })
              : fmt(a.linkedWaiting, { ago: formatAgo(bus.trackerLinkedAt, locale) ?? "" })}
        </p>
      ) : null}

      {error ? (
        <Alert tone="danger" live>
          {error}
        </Alert>
      ) : null}

      {link && setupUrl ? (
        <ol className="space-y-4 text-sm">
          <li>
            <p className="font-semibold">1. {a.step1}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline">
                <a href={TRACCAR_IOS_URL} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden />
                  {a.appStore}
                </a>
              </Button>
              <Button asChild size="sm" variant="outline">
                <a href={TRACCAR_ANDROID_URL} target="_blank" rel="noreferrer">
                  <ExternalLink aria-hidden />
                  {a.googlePlay}
                </a>
              </Button>
            </div>
          </li>
          <li>
            <p className="font-semibold">2. {a.step2}</p>
            <Button asChild size="md" variant="dark" className="mt-2 h-auto w-full whitespace-normal py-3 text-center sm:w-auto">
              <a href={setupUrl} data-testid="tracker-open-app">
                <Smartphone aria-hidden />
                {a.openApp}
              </a>
            </Button>
            {qr ? (
              <figure className="mt-3 flex flex-col items-start gap-1">
                {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated in the browser */}
                <img src={qr} alt={fmt(a.qrAlt, { bus: bus.name })} width={180} height={180} className="rounded-lg border-2 border-ink bg-white" />
                <figcaption className="text-xs text-ink/70">{a.qrHint}</figcaption>
              </figure>
            ) : null}
            <details className="mt-3">
              <summary className="cursor-pointer font-semibold text-violet">{a.manual}</summary>
              <dl className="mt-2 space-y-2">
                {(
                  [
                    ["url", a.serverUrl, link.serverUrl],
                    ["id", a.deviceId, link.token],
                  ] as const
                ).map(([key, label, value]) => (
                  <div key={key}>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-ink/70">{label}</dt>
                    <dd className="mt-1 flex items-center gap-2">
                      <code className="ltr-iso min-w-0 flex-1 break-all rounded-lg border-2 border-ink/30 bg-blush-50 px-2 py-1 text-xs" data-testid={`tracker-${key}`}>
                        {value}
                      </code>
                      <Button type="button" size="icon" variant="ghost" className="size-9" aria-label={`${a.copy}: ${label}`} onClick={() => void copy(key, value)}>
                        {copied === key ? <Check aria-hidden /> : <Copy aria-hidden />}
                      </Button>
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs text-ink/70">{a.manualHint}</p>
            </details>
          </li>
          <li>
            <p className="font-semibold">3. {a.step3}</p>
            <ul className="mt-1 list-disc space-y-1 ps-5 text-ink/80">
              <li>{a.tipStart}</li>
              <li>{a.tipAlways}</li>
              <li>{a.tipBattery}</li>
            </ul>
          </li>
          <li>
            <Alert tone="warning">{a.secret}</Alert>
          </li>
        </ol>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant={bus.trackerLinkedAt ? "outline" : "dark"}
            size="sm"
            disabled={pending}
            onClick={makeLink}
            data-testid="tracker-make-link"
          >
            <KeyRound aria-hidden />
            {bus.trackerLinkedAt ? a.newLink : a.setUp}
          </Button>
          {bus.trackerLinkedAt ? (
            <ConfirmDialog
              trigger={
                <Button type="button" variant="ghost" size="sm" disabled={pending}>
                  <Unlink aria-hidden />
                  {a.turnOff}
                </Button>
              }
              title={a.turnOffConfirm}
              description={a.turnOffBody}
              confirmLabel={a.turnOff}
              cancelLabel={t.common.cancel}
              tone="danger"
              onConfirm={turnOff}
            />
          ) : null}
        </div>
      )}
      {bus.trackerLinkedAt && !link ? <p className="text-xs text-ink/60">{a.newLinkHint}</p> : null}
    </div>
  );

  return compact ? body : <Card className="p-5 shadow-brutal-sm">{body}</Card>;
}
