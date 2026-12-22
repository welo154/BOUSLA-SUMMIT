"use client";

import { Bus, Footprints, MapPin } from "lucide-react";
import type { FieldErrors, UseFormRegister } from "react-hook-form";
import { Field, FieldError, Select } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import { formatClockTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { pointDetails, pointMapUrl, pointName, type PickupPointLabel } from "@/lib/transport";
import { cn } from "@/lib/utils";

export type PickupOption = PickupPointLabel & { id: string; /** null = no seat limit */ seatsLeft?: number | null };

export interface TransportFormValues {
  needsTransport?: "" | "yes" | "no";
  transportPointId?: string;
}

/**
 * Required "Do you need transportation?" question with a pickup point picker
 * that appears only after "Yes". Used at registration and on the dashboard.
 */
export function TransportFields<T extends TransportFormValues>({
  t,
  locale,
  points,
  register,
  errors,
  errorText,
  needs,
  selectedPointId,
  idPrefix = "",
  pointOnly = false,
}: {
  t: Dictionary;
  locale: Locale;
  points: PickupOption[];
  register: UseFormRegister<T>;
  errors: FieldErrors<T>;
  errorText: (key?: string) => string | undefined;
  needs: string | undefined;
  selectedPointId: string | undefined;
  idPrefix?: string;
  /** Only the pickup point can change (the bus is part of a paid booking). */
  pointOnly?: boolean;
}) {
  const reg = register as unknown as UseFormRegister<TransportFormValues>;
  const errs = errors as FieldErrors<TransportFormValues>;
  const needsError = errorText(errs.needsTransport?.message);
  const pointError = errorText(errs.transportPointId?.message);
  const selected = points.find((p) => p.id === selectedPointId);
  const selectedTime = selected ? formatClockTime(selected.pickup_time, locale) : null;
  const selectedDetails = selected ? pointDetails(selected, locale) : null;
  const selectedMap = selected ? pointMapUrl(selected) : null;
  const id = (s: string) => `${idPrefix}${s}`;

  const options = [
    { value: "yes", label: t.transport.yes, hint: t.transport.yesHint, Icon: Bus },
    { value: "no", label: t.transport.no, hint: t.transport.noHint, Icon: Footprints },
  ] as const;

  return (
    <fieldset
      className="space-y-4"
      aria-invalid={needsError ? true : undefined}
      aria-describedby={needsError ? id("needsTransport-error") : undefined}
      data-testid="transport-fields"
    >
      {pointOnly ? (
        <input type="hidden" value="yes" {...reg("needsTransport")} />
      ) : (
        <>
          <legend className="mb-1.5 font-display text-base font-medium uppercase tracking-wide">
            {t.transport.question} <span aria-hidden className="text-danger">*</span>
          </legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {options.map(({ value, label, hint, Icon }) => (
              <label
                key={value}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-2xl border-brand bg-white p-4 shadow-brutal-sm transition-colors",
                  "has-[:checked]:bg-blush has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-tangerine/50",
                  needsError && "border-danger",
                )}
              >
                <input type="radio" value={value} className="peer sr-only" {...reg("needsTransport")} />
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-white">
                  <Icon aria-hidden className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold">{label}</span>
                  <span className="block text-sm text-ink/70">{hint}</span>
                </span>
              </label>
            ))}
          </div>
          <FieldError id={id("needsTransport-error")} message={needsError} />
        </>
      )}

      {needs === "yes" ? (
        <Field id={id("transportPointId")} label={t.transport.pickupPoint} hint={t.transport.pickupHint} error={pointError} className="anim-page">
          <Select
            id={id("transportPointId")}
            {...reg("transportPointId")}
            aria-invalid={pointError ? true : undefined}
            aria-describedby={pointError ? id("transportPointId-error") : id("transportPointId-hint")}
          >
            <option value="">{t.register.select}</option>
            {points.map((p) => {
              const full = p.seatsLeft !== undefined && p.seatsLeft !== null && p.seatsLeft <= 0;
              return (
                <option key={p.id} value={p.id} disabled={full}>
                  {pointName(p, locale)}
                  {full ? ` · ${t.booking.pointFull}` : ""}
                </option>
              );
            })}
          </Select>
        </Field>
      ) : null}

      {needs === "yes" && selected && (selectedTime || selectedDetails || selectedMap) ? (
        <p className="flex items-start gap-2 rounded-xl border-2 border-dashed border-ink bg-blush-50 p-3 text-sm" aria-live="polite">
          <MapPin aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {selectedDetails ? <span className="block">{selectedDetails}</span> : null}
            {selectedTime ? <span className="block font-semibold">{fmt(t.transport.pickupAt, { time: selectedTime })}</span> : null}
            {selectedMap ? (
              <a
                href={selectedMap}
                target="_blank"
                rel="noreferrer"
                className="mt-1 inline-block font-semibold text-violet underline"
                data-testid="pickup-map-link"
              >
                {t.transport.openInMaps}
              </a>
            ) : null}
          </span>
        </p>
      ) : null}
    </fieldset>
  );
}
