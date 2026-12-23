"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Bus, Footprints, MapPin, Pencil } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import type { TransportActionResult } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import type { Locale } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import { pointDetails, pointMapUrl, pointSummary } from "@/lib/transport";
import { transportChoiceSchema } from "@/lib/validation";
import { TransportFields, type PickupOption, type TransportFormValues } from "./transport-fields";

/**
 * Shows the current transport answer and lets the owner (or an admin, via
 * `save`) change it. `save` is a server action.
 */
export function TransportPanel({
  t,
  locale,
  points,
  needsTransport,
  currentPoint,
  locked,
  save,
  variant = "card",
  title,
  extra,
  pointOnly = false,
}: {
  t: Dictionary;
  locale: Locale;
  points: PickupOption[];
  needsTransport: boolean | null;
  currentPoint: PickupOption | null;
  locked: boolean;
  save: (input: unknown) => Promise<TransportActionResult>;
  variant?: "card" | "plain";
  /** Card heading (defaults to "Transportation"). */
  title?: string;
  /** Merged into what `save` receives (e.g. which day). */
  extra?: Record<string, string>;
  /** Students can only switch pickup point while on the bus. */
  pointOnly?: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pending, start] = useTransition();
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  // A point hidden after it was chosen stays selectable for this student.
  const options = currentPoint && !points.some((p) => p.id === currentPoint.id) ? [...points, currentPoint] : points;

  const defaults: TransportFormValues = {
    needsTransport: needsTransport === null ? "" : needsTransport ? "yes" : "no",
    transportPointId: currentPoint?.id ?? "",
  };
  const {
    register,
    handleSubmit,
    setError,
    reset,
    control,
    formState: { errors },
  } = useForm<TransportFormValues>({ resolver: zodResolver(transportChoiceSchema) as never, defaultValues: defaults });
  const [needs, pointId] = useWatch({ control, name: ["needsTransport", "transportPointId"] });

  const errorText = (key?: string) => (key ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError) : undefined);

  const submitValues = (values: TransportFormValues) => {
    setMessage(null);
    start(async () => {
      try {
        const r = await save({ ...values, ...extra });
        if (r.ok) {
          setEditing(false);
          setMessage({ tone: "success", text: t.transport.saved });
          router.refresh();
          return;
        }
        for (const [name, msg] of Object.entries(r.fieldErrors ?? {})) {
          setError(name as keyof TransportFormValues, { message: msg });
        }
        if (r.formError) {
          setMessage({
            tone: "danger",
            text:
              r.formError === "locked"
                ? t.transport.locked
                : r.formError === "bus_locked"
                  ? t.transport.busLocked
                : r.formError === "rate_limited"
                  ? t.common.rateLimited
                  : r.formError === "no_registration"
                    ? t.transport.noRegistration
                    : t.common.genericError,
          });
        }
      } catch {
        setMessage({ tone: "danger", text: t.common.genericError });
      }
    });
  };
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => handleSubmit(submitValues)(e);

  const Icon = needsTransport ? Bus : Footprints;
  const summary =
    needsTransport === null
      ? t.transport.notAsked
      : needsTransport && currentPoint
        ? pointSummary(currentPoint, locale)
        : t.transport.ownTransport;
  const details = needsTransport && currentPoint ? pointDetails(currentPoint, locale) : null;
  const mapUrl = needsTransport && currentPoint ? pointMapUrl(currentPoint) : null;

  const body = (
    <>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-blush">
          <Icon aria-hidden className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-display text-xl font-bold uppercase" dir="auto" data-testid="transport-summary">
            {summary}
          </p>
          {details ? <p className="text-sm text-ink/80">{details}</p> : null}
          {mapUrl ? (
            <a
              href={mapUrl}
              target="_blank"
              rel="noreferrer"
              className="mt-1 inline-flex items-center gap-1 text-sm font-semibold text-violet underline"
              data-testid="transport-map-link"
            >
              <MapPin aria-hidden className="size-4" />
              {t.transport.openInMaps}
            </a>
          ) : null}
          {variant === "card" && !locked ? (
            <p className="mt-1 text-sm text-ink/70">
              {pointOnly ? (needsTransport ? t.transport.pointOnlyIntro : t.transport.busLocked) : t.transport.dashboardIntro}
            </p>
          ) : null}
        </div>
        {!editing && !locked && options.length > 0 && (!pointOnly || needsTransport === true) ? (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {t.transport.change}
          </Button>
        ) : null}
      </div>

      {editing ? (
        <form onSubmit={onSubmit} noValidate className="mt-5 space-y-4">
          <TransportFields
            t={t}
            locale={locale}
            points={options}
            register={register}
            errors={errors}
            errorText={errorText}
            needs={needs}
            selectedPointId={pointId}
            idPrefix={`edit-${extra?.day ?? ""}-`}
            pointOnly={pointOnly}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" size="sm" variant="dark" disabled={pending}>
              {pending ? t.transport.saving : t.transport.save}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                reset(defaults);
                setEditing(false);
              }}
            >
              {t.transport.cancel}
            </Button>
          </div>
        </form>
      ) : null}

      {message ? (
        <Alert tone={message.tone} live className="mt-4">
          {message.text}
        </Alert>
      ) : null}
    </>
  );

  if (variant === "plain") return <div>{body}</div>;
  return (
    <Card className="p-6" data-reveal="end" style={{ "--d": "225ms" } as React.CSSProperties}>
      <h2 className="mb-4 font-display text-2xl font-bold uppercase">{title ?? t.transport.title}</h2>
      {body}
    </Card>
  );
}
