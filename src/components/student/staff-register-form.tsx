"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { BadgeCheck, Bus, CheckCircle2, MailCheck, Ticket } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type FormEvent } from "react";
import { useForm, useWatch, type UseFormRegister } from "react-hook-form";
import { z } from "zod";
import { bookStaffAction, checkStaffCodeAction, type BookActionResult, type StaffCodeResult } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { Checkbox, Field, FieldError, Input, Select } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { formatEgp } from "@/lib/pricing";
import { normalizePromoCode } from "@/lib/promo";
import { finishSignInInBrowser } from "@/lib/supabase/handoff";
import { emailSchema, staffBookingSchemaFor } from "@/lib/validation";
import { BusQuestion, ResendLink, type BookingDay, type FacultyOption } from "./booking-form";
import { StaffFields, type StaffFormValues } from "./staff-fields";

interface StaffRegisterValues extends StaffFormValues {
  promoCode: string;
  email: string;
  workshopBus: "" | "yes" | "no";
  workshopPointId: string;
  facultyId: string;
  privacyAck: boolean;
}

/**
 * A staff member registers for the workshop day: the staff code first (it
 * carries the bus price), then a short form. The server checks the code again.
 */
export function StaffRegisterForm({
  t,
  locale,
  day,
  faculties,
  holdHours,
  guest,
  initialCode = "",
  initial,
  previewCodes,
  previewResult,
}: {
  t: Dictionary;
  locale: Locale;
  day: BookingDay;
  faculties: FacultyOption[];
  holdHours: number;
  /** No session: ask for the email too. */
  guest: boolean;
  /** From a shared link (?promo=…). */
  initialCode?: string;
  initial?: Partial<StaffFormValues>;
  /** Development preview only: accepted codes and their bus price. */
  previewCodes?: Record<string, number>;
  /** Development preview only: answer submits with this instead of calling the server. */
  previewResult?: BookActionResult;
}) {
  const s = t.staffTicket;
  const router = useRouter();
  const transport = day.points.length > 0;
  const [pending, startTransition] = useTransition();
  const [checking, startCheck] = useTransition();
  const [applied, setApplied] = useState<{ code: string; busPrice: number } | null>(null);
  const [problem, setProblem] = useState<{ tone: "danger" | "info"; text: string; link?: { href: string; label: string } } | null>(null);
  const [done, setDone] = useState<{ email: string; paid: boolean } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!problem) return;
    alertRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    alertRef.current?.focus({ preventScroll: true });
  }, [problem]);

  const schema = useMemo(() => {
    const base = staffBookingSchemaFor(transport);
    return guest ? z.intersection(base, z.object({ email: emailSchema })) : base;
  }, [transport, guest]);
  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    setValue,
    getValues,
    clearErrors,
    control,
    formState: { errors },
  } = useForm<StaffRegisterValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      promoCode: initialCode,
      email: "",
      fullName: initial?.fullName ?? "",
      phone: initial?.phone ?? "",
      workshopBus: "",
      workshopPointId: "",
      facultyId: "",
      privacyAck: false,
    },
    shouldFocusError: true,
  });
  const [bus, pointId] = useWatch({ control, name: ["workshopBus", "workshopPointId"] });
  const total = applied && bus === "yes" ? applied.busPrice : 0;
  const price = (n: number) => (n === 0 ? t.booking.free : formatEgp(n, locale));
  const isolate = (x: string) => "\u2068" + x + "\u2069";
  const errorText = (key?: string) =>
    key === "rate_limited" ? t.common.rateLimited : key ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError) : undefined;

  const checkCode = () => {
    const code = normalizePromoCode(getValues("promoCode"));
    clearErrors("promoCode");
    if (!code) {
      setError("promoCode", { message: "required" });
      setFocus("promoCode");
      return;
    }
    startCheck(async () => {
      let r: StaffCodeResult;
      try {
        r = previewCodes
          ? code in previewCodes
            ? { ok: true, code, busPrice: previewCodes[code] }
            : { ok: false, error: "promo_invalid" }
          : await checkStaffCodeAction(code);
      } catch {
        r = { ok: false, error: "failed" };
      }
      if (r.ok) {
        setValue("promoCode", r.code);
        setApplied({ code: r.code, busPrice: r.busPrice });
      } else {
        setError("promoCode", { message: r.error });
        setFocus("promoCode");
      }
    });
  };

  const submitValues = (values: StaffRegisterValues) => {
    setProblem(null);
    startTransition(async () => {
      let r: BookActionResult;
      try {
        r = previewResult ?? (await bookStaffAction(values));
      } catch {
        r = { ok: false, formError: "failed" };
      }
      if (r.ok) {
        const next = r.orderStatus === "paid" ? "/dashboard?welcome=1" : "/dashboard?booked=1";
        if (r.signedIn) {
          router.push(next);
          router.refresh();
          return;
        }
        if (r.handoff && (await finishSignInInBrowser(r.handoff))) {
          window.location.assign(next);
          return;
        }
        setDone({ email: r.email, paid: r.orderStatus === "paid" });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      // The code stopped working while the form was open: back to the first step.
      if (r.formError === "promo") {
        setApplied(null);
        setError("promoCode", { message: r.fieldErrors?.promoCode ?? "promo_invalid" });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      const fields = Object.entries(r.fieldErrors ?? {});
      for (const [name, message] of fields) setError(name as keyof StaffRegisterValues, { message });
      if (fields[0]) setFocus(fields[0][0] as keyof StaffRegisterValues);
      const ticket = { href: "/dashboard", label: t.booking.goToTicket };
      switch (r.formError) {
        case undefined:
          return;
        case "email_registered":
          setProblem({
            tone: "info",
            text: fmt(t.booking.emailRegistered, { email: isolate(r.email ?? values.email) }),
            link: { href: "/sign-in?next=%2Fdashboard", label: t.booking.haveTicketLink },
          });
          return;
        case "pending_order":
          setProblem({ tone: "info", text: t.booking.pendingOrder, link: ticket });
          return;
        case "already_registered":
          setProblem({ tone: "info", text: fmt(t.booking.alreadyRegistered, { day: day.title }), link: ticket });
          return;
        case "wrong_audience":
          setProblem({ tone: "danger", text: s.otherTicket });
          return;
        default:
          setProblem({
            tone: "danger",
            text:
              r.formError === "sold_out"
                ? s.full
                : r.formError === "rate_limited"
                  ? t.common.rateLimited
                  : r.formError === "transport_full"
                    ? t.booking.transportFull
                    : r.formError === "transport_changed"
                      ? t.register.transportChanged
                      : r.formError === "faculty_full"
                        ? t.booking.facultyGone
                        : r.formError === "closed"
                          ? fmt(t.booking.closedDay, { day: day.title })
                          : t.register.failed,
          });
      }
    });
  };
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (applied) return handleSubmit(submitValues)(e);
    // First step: Enter checks the code.
    e.preventDefault();
    checkCode();
  };

  if (done) {
    return (
      <div className="anim-page space-y-5 text-center" data-testid="staff-register-done" role="status">
        <span className="mx-auto flex size-16 items-center justify-center rounded-full border-brand bg-blush shadow-brutal-sm">
          <MailCheck aria-hidden className="size-8" />
        </span>
        <h2 className="font-display text-3xl font-bold uppercase">{t.booking.doneTitle}</h2>
        <p className="mx-auto max-w-md text-lg">{fmt(done.paid ? t.booking.doneBody : t.booking.donePayBody, { email: isolate(done.email) })}</p>
        <p className="text-sm text-ink/70">{t.booking.doneSpam}</p>
        <ResendLink t={t} email={done.email} />
      </div>
    );
  }

  const heading = (text: string) => <h2 className="font-display text-2xl font-bold uppercase">{text}</h2>;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-10" data-testid="staff-register-form">
      <section className="rounded-2xl border-brand bg-blush p-5 shadow-brutal-sm" data-testid="staff-code">
        {applied ? (
          <div className="flex flex-wrap items-center justify-between gap-3" role="status">
            <p className="flex min-w-0 items-start gap-2 font-semibold">
              <CheckCircle2 aria-hidden className="mt-0.5 size-5 shrink-0 text-success" />
              <span>
                {applied.busPrice > 0
                  ? fmt(s.codeApplied, { code: isolate(applied.code), price: price(applied.busPrice) })
                  : fmt(s.codeAppliedFree, { code: isolate(applied.code) })}
              </span>
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => setApplied(null)}>
              {s.changeCode}
            </Button>
          </div>
        ) : (
          <Field id="promoCode" label={s.codeLabel} hint={s.codeHint} error={errorText(errors.promoCode?.message)}>
            <div className="flex gap-2 max-sm:flex-col">
              <Input
                id="promoCode"
                dir="ltr"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={60}
                className="min-w-0 flex-1 font-mono uppercase"
                {...register("promoCode")}
                aria-invalid={errors.promoCode ? true : undefined}
                aria-describedby={errors.promoCode ? "promoCode-error" : "promoCode-hint"}
              />
              <Button type="submit" variant="dark" disabled={checking} data-testid="staff-code-continue">
                {checking ? t.booking.promoChecking : s.codeContinue}
              </Button>
            </div>
          </Field>
        )}
      </section>

      {applied ? (
        <div className="anim-page space-y-10">
          <section className="space-y-4">
            {heading(s.daysTitle)}
            <div className="flex flex-wrap items-start justify-between gap-3 rounded-2xl border-brand bg-white p-5 shadow-brutal-sm">
              <div>
                <p className="font-display text-2xl font-bold uppercase leading-tight">{day.title}</p>
                <p className="mt-1 text-sm font-semibold">{day.dateText}</p>
                <p className="text-sm text-ink/75">{day.venueText}</p>
              </div>
              <span className="flex items-center gap-1.5 font-display text-lg font-bold uppercase">
                <BadgeCheck aria-hidden className="size-5" />
                {s.free}
              </span>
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
                busPrice={applied.busPrice}
                noHint={s.busNoHint}
                busError={errorText(errors.workshopBus?.message)}
                pointError={errorText(errors.workshopPointId?.message)}
                onPickBus={() => setValue("workshopPointId", "")}
              />
            </section>
          ) : null}

          <section className="space-y-5">
            {heading(fmt(s.aboutTitle, { n: transport ? (locale === "ar" ? "٣" : "3") : locale === "ar" ? "٢" : "2" }))}
            {guest ? (
              <Field id="email" label={t.booking.email} hint={t.booking.emailHint} error={errorText(errors.email?.message)}>
                <Input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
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
            ) : null}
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

          <div className="rounded-2xl border-2 border-dashed border-ink p-4">
            <label className="flex cursor-pointer gap-3">
              <Checkbox
                {...register("privacyAck")}
                aria-invalid={errors.privacyAck ? true : undefined}
                aria-describedby={errors.privacyAck ? "privacyAck-error" : undefined}
                required
              />
              <span className="text-sm leading-relaxed">{t.register.privacyAck}</span>
            </label>
            <FieldError id="privacyAck-error" message={errorText(errors.privacyAck?.message)} />
          </div>

          <Card className="p-5 sm:p-6" data-testid="staff-summary">
            {heading(t.booking.summaryTitle)}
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
                  <span className="tabular-nums">{price(applied.busPrice)}</span>
                </li>
              ) : null}
            </ul>
            <div className="mt-4 flex items-baseline justify-between gap-3 border-t-2 border-dashed border-ink pt-4">
              <span className="font-display text-xl uppercase">{t.booking.total}</span>
              <span className="ltr-iso font-display text-3xl font-bold tabular-nums" data-testid="staff-total" aria-live="polite">
                {price(total)}
              </span>
            </div>
            {total > 0 ? <p className="mt-3 text-sm text-ink/80">{fmt(t.booking.payNote, { hours: holdHours })}</p> : null}
          </Card>

          {problem ? (
            <div ref={alertRef} tabIndex={-1} className="outline-none">
              <Alert tone={problem.tone} live>
                {problem.text}{" "}
                {problem.link ? (
                  <Link href={problem.link.href} className="font-semibold underline">
                    {problem.link.label}
                  </Link>
                ) : null}
              </Alert>
            </div>
          ) : null}

          <Button type="submit" size="lg" className="w-full" disabled={pending}>
            <Ticket aria-hidden />
            {pending ? t.booking.submitting : total === 0 ? t.booking.submitFree : fmt(t.booking.submit, { price: price(total) })}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
