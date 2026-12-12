"use client";

import { useActionState } from "react";
import { saveSettingsAction, type AdminActionState } from "@/app/actions/admin";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { Checkbox, Field, Input, Textarea } from "@/components/ui/form-controls";
import { toCairoLocalInput } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import type { EventRow } from "@/lib/services/events";
import { outcomeMessage } from "./ticket-controls";

export function SettingsForm({ t, event, allocated }: { t: Dictionary; event: EventRow; allocated: number }) {
  const day = event.kind ?? "summit";
  const [state, action, pending] = useActionState<AdminActionState, FormData>(saveSettingsAction, { outcome: null });
  const f = t.admin.settingsForm;
  const err = (k: string) => {
    const key = state.fieldErrors?.[k];
    return key ? ((t.validation as Record<string, string>)[key] ?? key) : undefined;
  };
  const text = (name: keyof EventRow & string, opts: { dir?: "ltr" | "rtl"; type?: string; required?: boolean; area?: boolean } = {}) => {
    const value = event[name];
    const common = {
      id: name,
      name,
      defaultValue: value === null || value === undefined ? "" : String(value),
      dir: opts.dir,
      required: opts.required,
      "aria-invalid": err(name) ? true : undefined,
      "aria-describedby": err(name) ? `${name}-error` : undefined,
      className: "shadow-none",
    };
    return (
      <Field id={name} label={(f as Record<string, string>)[name]} error={err(name)}>
        {opts.area ? <Textarea {...common} maxLength={2000} /> : <Input {...common} type={opts.type ?? "text"} />}
      </Field>
    );
  };
  const dateField = (name: "starts_at" | "ends_at" | "registration_opens_at" | "registration_closes_at" | "checkin_opens_at" | "checkin_closes_at") => (
    <Field id={name} label={f[name]} error={err(name)}>
      <Input
        id={name}
        name={name}
        type="datetime-local"
        defaultValue={toCairoLocalInput(event[name])}
        className="shadow-none"
        aria-invalid={err(name) ? true : undefined}
        aria-describedby={err(name) ? `${name}-error` : undefined}
      />
    </Field>
  );
  const check = (name: "time_confirmed" | "registration_open") => (
    <label className="flex cursor-pointer items-start gap-3">
      <Checkbox name={name} defaultChecked={event[name]} />
      <span className="font-semibold">{f[name]}</span>
    </label>
  );

  const msg = outcomeMessage(t, state);
  const section = (title: string, children: React.ReactNode) => (
    <Card className="p-5 shadow-brutal-sm">
      <fieldset>
        <legend className="mb-4 font-display text-xl font-bold uppercase">{title}</legend>
        <div className="grid gap-4 md:grid-cols-2">{children}</div>
      </fieldset>
    </Card>
  );

  return (
    <form action={action} className="space-y-6" noValidate>
      <input type="hidden" name="day" value={day} />
      {msg ? (
        <Alert tone={msg.tone} live>
          {msg.text}
        </Alert>
      ) : null}
      {section(
        f.basics,
        <>
          {text("title_en", { required: true, dir: "ltr" })}
          {text("title_ar", { required: true, dir: "rtl" })}
          {text("description_en", { area: true, dir: "ltr" })}
          {text("description_ar", { area: true, dir: "rtl" })}
        </>,
      )}
      {section(
        f.schedule,
        <>
          {dateField("starts_at")}
          {dateField("ends_at")}
          <div className="md:col-span-2">{check("time_confirmed")}</div>
        </>,
      )}
      {section(
        f.venue,
        <>
          {text("venue_name_en", { dir: "ltr" })}
          {text("venue_name_ar", { dir: "rtl" })}
          {text("venue_address_en", { dir: "ltr" })}
          {text("venue_address_ar", { dir: "rtl" })}
          <div className="md:col-span-2">{text("map_url", { dir: "ltr", type: "url" })}</div>
        </>,
      )}
      {section(
        f.registration,
        <>
          <div>
            {text("capacity", { type: "number", dir: "ltr", required: true })}
            <p className="mt-1.5 text-sm text-ink/70">{fmt(f.capacityHint, { allocated })}</p>
          </div>
          <div className="flex items-center">{check("registration_open")}</div>
          {dateField("registration_opens_at")}
          {dateField("registration_closes_at")}
        </>,
      )}
      {section(
        f.checkin,
        <>
          {dateField("checkin_opens_at")}
          {dateField("checkin_closes_at")}
          <p className="text-sm text-ink/70 md:col-span-2">{f.checkinHint}</p>
        </>,
      )}
      {section(
        f.contact,
        <>
          {text("contact_email", { type: "email", dir: "ltr" })}
          {text("contact_phone", { type: "tel", dir: "ltr" })}
        </>,
      )}
      <div className="sticky bottom-0 -mx-4 border-t-2 border-ink bg-[#faf7ff]/95 px-4 py-3 backdrop-blur">
        <Button type="submit" variant="dark" disabled={pending}>
          {pending ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}
