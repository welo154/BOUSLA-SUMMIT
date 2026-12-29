"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { BadgeCheck, Bus, Clock, Ticket, UserPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useForm, useWatch, type FieldErrors, type UseFormRegister } from "react-hook-form";
import { adminAddStaffTicketAction, type AdminAddResult } from "@/app/actions/admin";
import { BusQuestion, type BookingDay, type FacultyOption } from "@/components/student/booking-form";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp } from "@/lib/pricing";
import { staffTicketSchemaFor } from "@/lib/validation";

export interface StaffFormValues {
  fullName: string;
  phone: string;
}

interface StaffTicketValues extends StaffFormValues {
  email: string;
  workshopBus: "" | "yes" | "no";
  workshopPointId: string;
  facultyId: string;
  payment: "paid" | "later";
}

/** Name and phone: all we ask about staff (adding and editing). */
export function StaffFields({
  t,
  register,
  errors,
  errorText,
}: {
  t: Dictionary;
  register: UseFormRegister<StaffFormValues>;
  errors: FieldErrors<StaffFormValues>;
  errorText: (key?: string) => string | undefined;
}) {
  const a11y = (name: keyof StaffFormValues) => ({
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${name}-error` : undefined,
  });
  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field id="fullName" label={t.staffTicket.fullName} error={errorText(errors.fullName?.message)}>
        <Input id="fullName" autoComplete="off" maxLength={120} {...register("fullName")} {...a11y("fullName")} />
      </Field>
      <Field id="phone" label={t.staffTicket.phone} error={errorText(errors.phone?.message)}>
        <Input id="phone" type="tel" inputMode="tel" autoComplete="off" dir="ltr" maxLength={20} placeholder="01XXXXXXXXX" {...register("phone")} {...a11y("phone")} />
      </Field>
    </div>
  );
}

/** An admin adds a staff member to the workshop day: free, paying only for the bus. */
export function StaffTicketForm({
  t,
  locale,
  day,
  faculties,
  busPrice,
  holdHours,
  teamEmails = [],
  previewResult,
}: {
  t: Dictionary;
  locale: Locale;
  day: BookingDay;
  faculties: FacultyOption[];
  busPrice: number;
  holdHours: number;
  /** Suggested in the email field: people already on the team. */
  teamEmails?: string[];
  /** Development preview only: answer submits with this instead of calling the server. */
  previewResult?: AdminAddResult;
}) {
  const s = t.staffTicket;
  const a = t.admin.add;
  const router = useRouter();
  const transport = day.points.length > 0;
  const [pending, startTransition] = useTransition();
  const [problem, setProblem] = useState<{ tone: "danger" | "info"; text: string; link?: string } | null>(null);
  const [done, setDone] = useState<{ name: string; email: string; paid: boolean; registrationId: string | null } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (problem) alertRef.current?.focus();
  }, [problem]);

  const schema = useMemo(() => staffTicketSchemaFor(transport), [transport]);
  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    setValue,
    getValues,
    reset,
    control,
    formState: { errors },
  } = useForm<StaffTicketValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: { email: "", fullName: "", phone: "", workshopBus: "", workshopPointId: "", facultyId: "", payment: "later" },
    shouldFocusError: true,
  });
  const [bus, pointId, payment] = useWatch({ control, name: ["workshopBus", "workshopPointId", "payment"] });
  const total = bus === "yes" ? busPrice : 0;
  const errorText = (key?: string) => (key ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError) : undefined);
  const isolate = (x: string) => "\u2068" + x + "\u2069";

  const submitValues = (values: StaffTicketValues) => {
    setProblem(null);
    startTransition(async () => {
      let r: AdminAddResult;
      try {
        // The payment choice isn't part of the schema, so read it from the form.
        r = previewResult ?? (await adminAddStaffTicketAction({ ...values, payment: getValues("payment") }));
      } catch {
        r = { ok: false, formError: "failed" };
      }
      if (r.ok) {
        setDone({ name: values.fullName, email: r.email, paid: r.orderStatus === "paid", registrationId: r.registrationId ?? null });
        window.scrollTo({ top: 0, behavior: "smooth" });
        router.refresh();
        return;
      }
      const fields = Object.entries(r.fieldErrors ?? {});
      for (const [name, message] of fields) setError(name as keyof StaffTicketValues, { message });
      if (fields[0]) {
        setFocus(fields[0][0] as keyof StaffTicketValues);
        return;
      }
      if (r.formError === "email_registered") {
        setProblem({
          tone: "info",
          text: fmt(a.emailRegistered, { email: isolate(r.email ?? values.email) }),
          link: r.registrationId ? `/admin/students/${r.registrationId}` : undefined,
        });
        return;
      }
      const text =
        r.formError === "sold_out"
          ? s.full
          : r.formError === "rate_limited"
            ? t.common.rateLimited
            : r.formError === "auth"
              ? t.auth.expiredBody
              : r.formError === "transport_full"
                ? t.booking.transportFull
                : r.formError === "transport_changed"
                  ? t.register.transportChanged
                  : t.common.genericError;
      setProblem({ tone: "danger", text });
    });
  };
  const onSubmit = (e: FormEvent<HTMLFormElement>) => handleSubmit(submitValues)(e);

  if (done) {
    return (
      <div className="anim-page space-y-5 text-center" data-testid="staff-add-done" role="status">
        <span className="mx-auto flex size-16 items-center justify-center rounded-full border-brand bg-blush shadow-brutal-sm">
          <UserPlus aria-hidden className="size-8" />
        </span>
        <h2 className="font-display text-3xl font-bold uppercase" dir="auto">
          {fmt(a.doneTitle, { name: done.name })}
        </h2>
        <p className="mx-auto max-w-md text-lg">{fmt(done.paid ? a.donePaid : a.doneLater, { email: isolate(done.email) })}</p>
        <div className="flex flex-wrap justify-center gap-3">
          {done.registrationId ? (
            <Button asChild variant="outline">
              <Link href={`/admin/students/${done.registrationId}`}>{a.openStudent}</Link>
            </Button>
          ) : null}
          <Button
            type="button"
            variant="dark"
            onClick={() => {
              reset();
              setDone(null);
            }}
          >
            {s.addAnother}
          </Button>
        </div>
      </div>
    );
  }

  const heading = (text: ReactNode, id?: string) => (
    <h2 id={id} className="font-display text-2xl font-bold uppercase">
      {text}
    </h2>
  );

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-10" data-testid="staff-ticket-form">
      <section className="space-y-4">
        {heading(s.daysTitle)}
        <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border-brand bg-blush p-5 shadow-brutal-sm">
          <div>
            <p className="font-display text-2xl font-bold uppercase leading-tight">{day.title}</p>
            <p className="mt-1 text-sm font-semibold">{day.dateText}</p>
            <p className="text-sm text-ink/75">{day.venueText}</p>
          </div>
          <span className="font-display text-lg font-bold uppercase">{s.free}</span>
        </div>
      </section>

      {transport ? (
        <section className="space-y-6">
          {heading(s.transportTitle)}
          <BusQuestion
            t={t}
            locale={locale}
            day={day}
            register={register as unknown as UseFormRegister<Record<string, unknown>>}
            busName="workshopBus"
            pointName="workshopPointId"
            bus={bus}
            pointId={pointId}
            busPrice={busPrice}
            busError={errorText(errors.workshopBus?.message)}
            pointError={errorText(errors.workshopPointId?.message)}
            onPickBus={() => setValue("workshopPointId", "")}
          />
        </section>
      ) : null}

      <section className="space-y-5">
        {heading(fmt(s.aboutTitle, { n: transport ? "3" : "2" }))}
        <Field id="email" label={s.email} hint={s.emailHint} error={errorText(errors.email?.message)}>
          <Input
            id="email"
            type="email"
            inputMode="email"
            list="team-emails"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            dir="ltr"
            maxLength={254}
            placeholder={t.auth.emailPlaceholder}
            {...register("email")}
            aria-invalid={errors.email ? true : undefined}
            aria-describedby={errors.email ? "email-error" : "email-hint"}
          />
        </Field>
        <datalist id="team-emails">
          {teamEmails.map((e) => (
            <option key={e} value={e} />
          ))}
        </datalist>
        <StaffFields t={t} register={register as unknown as UseFormRegister<StaffFormValues>} errors={errors} errorText={errorText} />
        {faculties.length > 0 ? (
          <Field id="facultyId" label={s.faculty} hint={s.facultyHint} error={errorText(errors.facultyId?.message)}>
            <Select
              id="facultyId"
              {...register("facultyId")}
              aria-invalid={errors.facultyId ? true : undefined}
              aria-describedby={errors.facultyId ? "facultyId-error" : "facultyId-hint"}
            >
              <option value="">{s.noFaculty}</option>
              {faculties.map((f) => {
                const full = f.seatsLeft !== null && f.seatsLeft <= 0;
                return (
                  <option key={f.id} value={f.id} disabled={full}>
                    {f.name}
                    {full ? ` · ${t.booking.facultyFull}` : ""}
                  </option>
                );
              })}
            </Select>
          </Field>
        ) : null}
      </section>

      {total > 0 ? (
        <fieldset className="anim-page space-y-3" data-testid="staff-payment">
          <legend className="mb-1.5 font-display text-2xl font-bold uppercase">{a.paymentTitle}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                { value: "later", label: a.payLater, hint: fmt(a.payLaterHint, { hours: holdHours }), Icon: Clock },
                { value: "paid", label: a.paidNow, hint: a.paidNowHint, Icon: BadgeCheck },
              ] as const
            ).map(({ value, label, hint, Icon }) => (
              <label
                key={value}
                className="flex cursor-pointer items-start gap-3 rounded-2xl border-brand bg-white p-4 shadow-brutal-sm transition-colors has-[:checked]:bg-blush has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-tangerine/50"
              >
                <input type="radio" value={value} className="peer sr-only" {...register("payment")} />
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
        </fieldset>
      ) : null}

      <Card className="p-5 sm:p-6" data-testid="staff-summary">
        {heading(s.summaryTitle)}
        <ul className="mt-3 space-y-1.5">
          <li className="flex items-center justify-between gap-3 font-semibold">
            <span className="flex items-center gap-2">
              <Ticket aria-hidden className="size-4" />
              {day.title}
            </span>
            <span>{t.booking.free}</span>
          </li>
          {bus === "yes" ? (
            <li className="flex items-center justify-between gap-3 font-semibold">
              <span className="flex items-center gap-2">
                <Bus aria-hidden className="size-4" />
                {s.bus}
              </span>
              <span className="tabular-nums">{busPrice > 0 ? formatEgp(busPrice, locale) : t.booking.free}</span>
            </li>
          ) : null}
        </ul>
        <div className="mt-4 flex items-baseline justify-between gap-3 border-t-2 border-dashed border-ink pt-4">
          <span className="font-display text-xl uppercase">{t.booking.total}</span>
          <span className="font-display text-3xl font-bold tabular-nums" data-testid="staff-total" aria-live="polite">
            {total > 0 ? formatEgp(total, locale) : t.booking.free}
          </span>
        </div>
        <p className="mt-3 text-sm text-ink/80">{total > 0 && payment === "later" ? fmt(a.payLaterHint, { hours: holdHours }) : a.paidNowHint}</p>
      </Card>

      {problem ? (
        <div ref={alertRef} tabIndex={-1} className="outline-none">
          <Alert tone={problem.tone} live>
            {problem.text}{" "}
            {problem.link ? (
              <Link href={problem.link} className="font-semibold underline">
                {a.openStudent}
              </Link>
            ) : null}
          </Alert>
        </div>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        <UserPlus aria-hidden />
        {pending ? t.booking.submitting : s.submit}
      </Button>
    </form>
  );
}
