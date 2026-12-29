"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { BadgeCheck, BadgePercent, Bus, Check, CheckCircle2, Clock, Footprints, GraduationCap, Lock, MailCheck, MapPin, Ticket, UserPlus, Users, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useForm, useWatch, type UseFormRegister } from "react-hook-form";
import { adminAddAttendeeAction, type AdminAddResult } from "@/app/actions/admin";
import { bookAction, bookParentAction, checkPromoAction, resendTicketLinkAction, type PromoActionResult } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert, Badge, Card } from "@/components/ui/card";
import { Checkbox, Field, FieldError, Input, Select } from "@/components/ui/form-controls";
import { BOOKING_SCHOOL_YEARS, workshopAllows, type Day, type Locale } from "@/lib/constants";
import { formatClockTime } from "@/lib/format";
import { fmt, type Dictionary } from "@/lib/i18n";
import { bookingPrice, bundleSaving, dayPrice, formatEgp, NOTHING, type DaySelection, type TicketPackage } from "@/lib/pricing";
import { normalizePromoCode, promoDiscount, staffRegisterHref, type PromoDiscount } from "@/lib/promo";
import { finishSignInInBrowser } from "@/lib/supabase/handoff";
import { pointDetails, pointMapUrl, pointName, type PickupPointLabel } from "@/lib/transport";
import { cn } from "@/lib/utils";
import { z } from "zod";
import { bookingSchemaFor, emailSchema, parentBookingSchemaFor, type BookingOptions } from "@/lib/validation";
import { ParentFields, type ParentFormValues } from "./parent-fields";
import { ProfileFields, type ProfileFormValues } from "./profile-fields";

export type PickupOption = PickupPointLabel & { id: string; /** null = no seat limit */ seatsLeft?: number | null };

/** One bookable (or not) day, as the form needs it. Serializable. */
export interface BookingDay {
  day: Day;
  title: string;
  dateText: string;
  venueText: string;
  bookable: boolean;
  /** Why it can't be booked: "held" (already on the ticket), "pending", or a closed/sold-out message. */
  unavailable: { kind: "held" | "pending" | "closed"; text: string } | null;
  points: PickupOption[];
}

export interface FacultyOption {
  id: string;
  name: string;
  description: string | null;
  specialisations: string[];
  seatsLeft: number | null;
}

interface BookingValues extends ProfileFormValues, Omit<ParentFormValues, keyof ProfileFormValues> {
  wantSummit: boolean;
  wantWorkshop: boolean;
  summitBus: "" | "yes" | "no";
  summitPointId: string;
  workshopBus: "" | "yes" | "no";
  workshopPointId: string;
  facultyId: string;
  /** School promo code (students only). */
  promoCode: string;
  /** Only when registering without a session (guest), or added by an admin. */
  email: string;
  /** Admin only: already paid (ticket now) or pay later (InstaPay email). */
  payment: "paid" | "later";
}

export function BookingForm({
  t,
  locale,
  days: allDays,
  faculties,
  packages,
  held,
  options,
  holdHours,
  initial,
  preselect,
  guest: guestProp = false,
  previewResult,
  previewPromoCodes,
  audience = "student",
  mode = "public",
}: {
  t: Dictionary;
  locale: Locale;
  days: BookingDay[];
  faculties: FacultyOption[];
  packages: TicketPackage[];
  held: DaySelection;
  options: BookingOptions;
  holdHours: number;
  /** Prefill from an existing profile (adding a day later). */
  initial?: Partial<ProfileFormValues>;
  /** Day to tick on arrival (e.g. from the landing page's "Book the workshop day"). */
  preselect?: "summit" | "workshop";
  /** No session yet: the form asks for the email too and books in one step. */
  guest?: boolean;
  /** Development preview only: answer submits with this instead of calling the server. */
  previewResult?: AdminAddResult;
  /** Development preview only: codes "Apply" accepts instead of asking the server. */
  previewPromoCodes?: PromoDiscount[];
  /** "parent": the summit only, with the parent's own questions. */
  audience?: "student" | "parent";
  /** "admin": a full admin adds someone by hand (email field, payment choice, no sign-in). */
  mode?: "public" | "admin";
}) {
  const parent = audience === "parent";
  const isAdmin = mode === "admin";
  const a = t.admin.add;
  const guest = guestProp || isAdmin;
  const [adminDone, setAdminDone] = useState<{ email: string; paid: boolean; registrationId: string | null; name: string } | null>(null);
  const [existingId, setExistingId] = useState<string | null>(null);
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [formNotice, setFormNotice] = useState<string | null>(null);
  const [done, setDone] = useState<{ email: string; paid: boolean } | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  // Form-level messages sit right above the submit button; bring them into
  // view (and focus for screen readers) once they've rendered.
  useEffect(() => {
    if (!formNotice && !formError) return;
    alertRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    alertRef.current?.focus({ preventScroll: true });
  }, [formNotice, formError]);
  const schema = useMemo(() => {
    const base = parent ? parentBookingSchemaFor(options) : bookingSchemaFor(options);
    return guest ? z.intersection(base, z.object({ email: emailSchema })) : base;
  }, [options, guest, parent]);
  // Parents only book the summit.
  const days = parent ? allDays.filter((d) => d.day === "summit") : allDays;
  const onlyDay = days.filter((d) => d.bookable).length === 1 ? days.find((d) => d.bookable)!.day : null;
  const startDay = onlyDay ?? (preselect && days.some((d) => d.day === preselect && d.bookable) ? preselect : null);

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
  } = useForm<BookingValues>({
    resolver: zodResolver(schema) as never,
    defaultValues: {
      fullName: initial?.fullName ?? "",
      schoolName: initial?.schoolName ?? "",
      schoolYear: initial?.schoolYear && (BOOKING_SCHOOL_YEARS as readonly string[]).includes(initial.schoolYear) ? initial.schoolYear : "",
      certificateType: initial?.certificateType ?? "",
      governorate: initial?.governorate ?? "",
      phone: initial?.phone ?? "",
      marketingOptIn: initial?.marketingOptIn ?? false,
      privacyAck: false,
      wantSummit: parent || startDay === "summit",
      wantWorkshop: startDay === "workshop",
      summitBus: "",
      summitPointId: "",
      workshopBus: "",
      workshopPointId: "",
      facultyId: "",
      promoCode: "",
      email: "",
      payment: "paid",
      relation: "",
      childName: "",
      childSchool: "",
      childGrade: "",
      occupation: "",
      educationLevel: "",
      heardFrom: "",
      interests: [],
    },
    shouldFocusError: true,
  });

  const [wantSummit, wantWorkshop, summitBus, workshopBus, summitPointId, workshopPointId, facultyId, schoolYear, payment, promoCode] = useWatch({
    control,
    name: ["wantSummit", "wantWorkshop", "summitBus", "workshopBus", "summitPointId", "workshopPointId", "facultyId", "schoolYear", "payment", "promoCode"],
  });
  const markPaid = isAdmin && payment !== "later";

  // School promo code: checked with "Apply", then shown in the total. The
  // server checks it again when booking (it's the source of truth).
  const [promo, setPromo] = useState<PromoDiscount | null>(null);
  const [checkingPromo, startPromo] = useTransition();
  const appliedPromo = promo && normalizePromoCode(promoCode) === promo.code ? promo : null;
  const applyPromo = () => {
    const code = normalizePromoCode(getValues("promoCode"));
    clearErrors("promoCode");
    if (!code) return;
    startPromo(async () => {
      let r: PromoActionResult;
      try {
        const sample = previewPromoCodes?.find((c) => c.code === code);
        r = previewPromoCodes ? (sample ? { ok: true, discount: sample } : { ok: false, error: code.startsWith("STAFF") ? "promo_staff_code" : "promo_invalid" }) : await checkPromoAction(code);
      } catch {
        r = { ok: false, error: "failed" };
      }
      if (r.ok) {
        setPromo(r.discount);
        setValue("promoCode", r.discount.code);
      } else {
        setPromo(null);
        setError("promoCode", { message: r.error === "rate_limited" ? "rate_limited" : r.error === "failed" ? "failed" : r.error });
      }
    });
  };
  const removePromo = () => {
    setPromo(null);
    setValue("promoCode", "");
    clearErrors("promoCode");
  };

  // Grade 9 comes to the summit only: the workshop day locks (and unticks).
  const workshopLocked = !parent && !workshopAllows(schoolYear);
  useEffect(() => {
    if (workshopLocked && wantWorkshop) setValue("wantWorkshop", false);
  }, [workshopLocked, wantWorkshop, setValue]);

  const want: DaySelection = {
    summit: (parent || !!wantSummit) && options.summitOpen,
    summitBus: summitBus === "yes",
    workshop: !!wantWorkshop && options.workshopOpen,
    workshopBus: workshopBus === "yes",
  };
  const listTotal = bookingPrice(packages, want, held);
  const discount = appliedPromo && listTotal !== null ? promoDiscount(appliedPromo.kind, appliedPromo.value, listTotal) : 0;
  const total = listTotal === null ? null : listTotal - discount;
  const saving = bundleSaving(packages, {
    summit: want.summit || held.summit,
    summitBus: want.summit ? want.summitBus : held.summitBus,
    workshop: want.workshop || held.workshop,
    workshopBus: want.workshop ? want.workshopBus : held.workshopBus,
  });
  const nothingChosen = !want.summit && !want.workshop;
  const price = (n: number | null) => (n === null ? "—" : n === 0 ? t.booking.free : formatEgp(n, locale));
  const errorText = (key?: string) =>
    key === "rate_limited"
      ? t.common.rateLimited
      : key
        ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError)
        : undefined;
  const dayTitle = (d: Day) => days.find((x) => x.day === d)?.title ?? t.days[d];

  let step = 1;
  const facultyStep = want.workshop && faculties.length > 0 ? ++step : null;
  const transportDays = days.filter((d) => d.points.length > 0 && (d.day === "summit" ? want.summit : want.workshop));
  const transportStep = transportDays.length > 0 ? ++step : null;
  const aboutStep = ++step;

  const submitValues = (values: BookingValues) => {
    setFormError(null);
    setFormNotice(null);
    startTransition(async () => {
      let result: AdminAddResult;
      try {
        result =
          previewResult ??
          (await (isAdmin ? adminAddAttendeeAction(audience, values) : parent ? bookParentAction(values) : bookAction(values)));
      } catch {
        result = { ok: false, formError: "failed" };
      }
      if (isAdmin && result.ok) {
        setAdminDone({ email: result.email, paid: result.orderStatus === "paid", registrationId: result.registrationId ?? null, name: values.fullName });
        window.scrollTo({ top: 0, behavior: "smooth" });
        router.refresh();
        return;
      }
      if (isAdmin && !result.ok && result.formError === "email_registered") {
        setExistingId(result.registrationId ?? null);
        setFormNotice(fmt(a.emailRegistered, { email: "\u2068" + (result.email ?? "") + "\u2069" }));
        return;
      }
      if (result.ok && !result.signedIn && result.handoff && (await finishSignInInBrowser(result.handoff))) {
        // The server hit Supabase's sign-in limit; this browser finished it.
        window.location.assign(result.orderStatus === "paid" ? "/dashboard?welcome=1" : "/dashboard?booked=1");
        return;
      }
      if (result.ok && !result.signedIn) {
        // The email already had an account (or sign-in couldn't finish): their ticket link is in their inbox.
        setDone({ email: result.email, paid: result.orderStatus === "paid" });
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      if (result.ok) {
        router.push(result.orderStatus === "paid" ? "/dashboard?welcome=1" : "/dashboard?booked=1");
        router.refresh();
        return;
      }
      if (!result.ok && result.formError === "email_registered") {
        setFormNotice(fmt(t.booking.emailRegistered, { email: "\u2068" + (result.email ?? "") + "\u2069" }));
        return;
      }
      if (result.formError === "promo") setPromo(null);
      if (result.fieldErrors) {
        const entries = Object.entries(result.fieldErrors);
        for (const [name, message] of entries) setError(name as keyof BookingValues, { message });
        if (entries[0]) setFocus(entries[0][0] as keyof BookingValues);
      }
      const d = result.day ? dayTitle(result.day) : "";
      const text =
        result.formError === "closed"
          ? d
            ? fmt(t.booking.closedDay, { day: d })
            : t.register.closed
          : result.formError === "sold_out"
            ? d
              ? fmt(t.booking.soldOutDay, { day: d })
              : t.register.soldOut
            : result.formError === "rate_limited"
              ? t.common.rateLimited
              : result.formError === "auth"
                ? t.auth.expiredBody
                : result.formError === "transport_changed"
                  ? t.register.transportChanged
                  : result.formError === "pending_order"
                    ? t.booking.pendingOrder
                    : result.formError === "already_registered"
                      ? fmt(t.booking.alreadyRegistered, { day: d })
                      : result.formError === "faculty_full"
                        ? t.booking.facultyGone
                        : result.formError === "grade_not_allowed"
                          ? t.booking.gradeNotAllowed
                          : result.formError === "grade_locked"
                            ? t.booking.gradeLocked
                          : result.formError === "transport_full"
                            ? t.booking.transportFull
                          : result.formError === "wrong_audience"
                            ? result.registeredAs === "parent"
                              ? t.parent.registeredAsParent
                              : t.parent.registeredAsStudent
                          : result.formError === "price_unavailable"
                            ? t.booking.priceUnavailable
                          : result.formError === "promo"
                            ? t.booking.promoProblem
                            : result.formError
                              ? t.register.failed
                              : null;
      setFormError(text);
      if (result.formError === "faculty_full" || result.formError === "sold_out" || result.formError === "closed") router.refresh();
    });
  };
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => handleSubmit(submitValues)(e);

  if (adminDone) {
    return (
      <div className="anim-page space-y-5 text-center" data-testid="admin-add-done" role="status">
        <span className="mx-auto flex size-16 items-center justify-center rounded-full border-brand bg-blush shadow-brutal-sm">
          <UserPlus aria-hidden className="size-8" />
        </span>
        <h2 className="font-display text-3xl font-bold uppercase" dir="auto">
          {fmt(parent ? a.doneParentTitle : a.doneTitle, { name: adminDone.name })}
        </h2>
        <p className="mx-auto max-w-md text-lg">
          {fmt(adminDone.paid ? a.donePaid : a.doneLater, { email: "\u2068" + adminDone.email + "\u2069" })}
        </p>
        <div className="flex flex-wrap justify-center gap-3">
          {adminDone.registrationId ? (
            <Button asChild variant="dark">
              <Link href={`/admin/students/${adminDone.registrationId}`}>{a.openStudent}</Link>
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => window.location.reload()}>
            {parent ? a.addAnotherParent : a.addAnother}
          </Button>
        </div>
      </div>
    );
  }

  if (done) {
    return (
      <div className="anim-page space-y-5 text-center" data-testid="booking-done" role="status">
        <span className="mx-auto flex size-16 items-center justify-center rounded-full border-brand bg-blush shadow-brutal-sm">
          <MailCheck aria-hidden className="size-8" />
        </span>
        <h2 className="font-display text-3xl font-bold uppercase">{t.booking.doneTitle}</h2>
        <p className="mx-auto max-w-md text-lg">
          {fmt(done.paid ? t.booking.doneBody : t.booking.donePayBody, { email: "\u2068" + done.email + "\u2069" })}
        </p>
        <p className="text-sm text-ink/70">{t.booking.doneSpam}</p>
        <ResendLink t={t} email={done.email} />
        <Button type="button" variant="outline" onClick={() => window.location.reload()}>
          {t.booking.doneAnother}
        </Button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-10" data-testid="booking-form">
      {/* 1. Days */}
      <fieldset aria-describedby={errors.wantWorkshop ? "wantWorkshop-error" : "days-hint"}>
        <legend className="font-display text-2xl font-bold uppercase">{isAdmin && !parent ? a.daysTitle : parent ? t.parent.daysTitle : t.booking.daysTitle}</legend>
        <p id="days-hint" className="mb-4 mt-1 text-sm text-ink/70">
          {isAdmin && !parent ? a.daysHint : parent ? t.parent.daysHint : t.booking.daysHint}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          {days.map((d) => {
            const name = d.day === "summit" ? "wantSummit" : "wantWorkshop";
            const checked = d.day === "summit" ? !!wantSummit : !!wantWorkshop;
            const from = dayPrice(packages, d.day, false);
            const locked = d.day === "workshop" && workshopLocked && d.bookable;
            const bookable = d.bookable && !locked && !parent;
            return (
              <label
                key={d.day}
                data-testid={`day-${d.day}`}
                className={cn(
                  "relative flex flex-col gap-2 rounded-2xl border-brand bg-white p-5 shadow-brutal-sm transition-colors",
                  bookable
                    ? "cursor-pointer has-[:checked]:bg-blush has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-tangerine/50"
                    : parent && d.bookable
                      ? "bg-blush"
                      : "opacity-80",
                  locked && "cursor-not-allowed border-dashed",
                  errors.wantWorkshop && bookable && "border-danger",
                )}
                aria-describedby={locked ? "workshop-locked" : undefined}
              >
                <input type="checkbox" className="peer sr-only" disabled={!bookable} {...register(name)} />
                <span className="flex items-start justify-between gap-3">
                  <span className="font-display text-2xl font-bold uppercase leading-tight">{d.title}</span>
                  <span
                    aria-hidden
                    className={cn(
                      "flex size-8 shrink-0 items-center justify-center rounded-lg border-2 border-ink bg-white",
                      checked && d.bookable && "bg-ink text-blush",
                      locked && "border-dashed",
                    )}
                  >
                    {locked ? <Lock className="size-4" /> : checked && d.bookable ? <Check className="size-5" /> : null}
                  </span>
                </span>
                <span className="text-sm font-semibold">{d.dateText}</span>
                <span className="text-sm text-ink/75">{d.venueText}</span>
                <span className="text-sm text-ink/80">{d.day === "summit" ? t.booking.summitBody : t.booking.workshopBody}</span>
                <span className="mt-auto pt-2">
                  {locked ? (
                    <span id="workshop-locked" className="flex items-start gap-1.5 text-sm font-semibold text-ink" data-testid="workshop-locked">
                      <Lock aria-hidden className="mt-0.5 size-3.5 shrink-0" />
                      {t.booking.workshopGradeLocked}
                    </span>
                  ) : d.unavailable ? (
                    <Badge tone={d.unavailable.kind === "held" ? "active" : d.unavailable.kind === "pending" ? "pending_payment" : "neutral"}>
                      {d.unavailable.kind === "held" ? <CheckCircle2 aria-hidden className="size-3.5" /> : null}
                      {d.unavailable.text}
                    </Badge>
                  ) : from !== null ? (
                    <span className="font-display text-lg font-semibold">{fmt(t.booking.priceFrom, { price: price(from) })}</span>
                  ) : null}
                </span>
              </label>
            );
          })}
        </div>
        <FieldError id="wantWorkshop-error" message={errorText(errors.wantWorkshop?.message)} />
        {parent ? (
          <p className="mt-3 flex items-start gap-2 text-sm text-ink/80" data-testid="parent-summit-only">
            <Users aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t.parent.summitOnly}
          </p>
        ) : options.summitOpen && options.workshopOpen && !workshopLocked ? (
          <p className="mt-3 text-sm font-semibold text-violet" aria-live="polite">
            {saving > 0 ? fmt(t.booking.bundleApplied, { amount: price(saving) }) : bundleHint(t, packages, locale)}
          </p>
        ) : null}
      </fieldset>

      {/* 2. Faculty */}
      {facultyStep ? (
        <fieldset className="anim-page" aria-describedby={errors.facultyId ? "facultyId-error" : "faculty-hint"}>
          <legend className="font-display text-2xl font-bold uppercase">
            {fmt(t.booking.facultyTitle, { n: num(facultyStep, locale) })}
          </legend>
          <p id="faculty-hint" className="mb-4 mt-1 text-sm text-ink/70">
            {t.booking.facultyHint}
          </p>
          <div className="grid gap-3 sm:grid-cols-2" role="radiogroup">
            {faculties.map((f) => {
              const full = f.seatsLeft !== null && f.seatsLeft <= 0;
              return (
                <label
                  key={f.id}
                  data-testid="faculty-option"
                  className={cn(
                    "flex gap-3 rounded-2xl border-brand bg-white p-4 shadow-brutal-sm transition-colors",
                    full ? "cursor-not-allowed opacity-60" : "cursor-pointer has-[:checked]:bg-blush has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-tangerine/50",
                    errors.facultyId && "border-danger",
                  )}
                >
                  <input type="radio" value={f.id} disabled={full} className="peer sr-only" {...register("facultyId")} />
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-white">
                    <GraduationCap aria-hidden className="size-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                      <span className="font-semibold" dir="auto">
                        {f.name}
                      </span>
                      {full ? (
                        <span className="text-xs font-semibold uppercase text-danger">{t.booking.facultyFull}</span>
                      ) : f.seatsLeft !== null && f.seatsLeft <= 20 ? (
                        <span className="text-xs font-semibold text-warning">{fmt(t.booking.seatsLeft, { count: f.seatsLeft })}</span>
                      ) : null}
                    </span>
                    {f.description ? <span className="block text-sm text-ink/75">{f.description}</span> : null}
                    {f.specialisations.length > 0 ? (
                      <span className="mt-1 block text-sm text-ink/70">
                        <span className="sr-only">{t.booking.specialisations}: </span>
                        {f.specialisations.join(" · ")}
                      </span>
                    ) : null}
                  </span>
                  {facultyId === f.id ? <CheckCircle2 aria-hidden className="size-6 shrink-0 text-success" /> : null}
                </label>
              );
            })}
          </div>
          <FieldError id="facultyId-error" message={errorText(errors.facultyId?.message)} />
        </fieldset>
      ) : null}

      {/* 3. Getting there */}
      {transportStep ? (
        <section className="anim-page space-y-6" aria-labelledby="transport-title">
          <h2 id="transport-title" className="font-display text-2xl font-bold uppercase">
            {fmt(t.booking.transportTitle, { n: num(transportStep, locale) })}
          </h2>
          {transportDays.map((d) => (
            <BusQuestion
              key={d.day}
              t={t}
              locale={locale}
              day={d}
              register={register as unknown as UseFormRegister<Record<string, unknown>>}
              busName={d.day === "summit" ? "summitBus" : "workshopBus"}
              pointName={d.day === "summit" ? "summitPointId" : "workshopPointId"}
              bus={d.day === "summit" ? summitBus : workshopBus}
              pointId={d.day === "summit" ? summitPointId : workshopPointId}
              busPrice={busExtra(packages, d.day)}
              busError={errorText((d.day === "summit" ? errors.summitBus : errors.workshopBus)?.message)}
              pointError={errorText((d.day === "summit" ? errors.summitPointId : errors.workshopPointId)?.message)}
              onPickBus={() => setValue(d.day === "summit" ? "summitPointId" : "workshopPointId", "")}
            />
          ))}
        </section>
      ) : null}

      {/* 4. About you */}
      <section aria-labelledby="about-title" className="space-y-5">
        <h2 id="about-title" className="font-display text-2xl font-bold uppercase">
          {fmt(isAdmin ? (parent ? a.aboutParent : a.aboutStudent) : parent ? t.parent.aboutTitle : t.booking.aboutTitle, { n: num(aboutStep, locale) })}
        </h2>
        {guest ? (
          <Field id="email" label={t.booking.email} hint={isAdmin ? a.emailHint : t.booking.emailHint} error={errorText(errors.email?.message)}>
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
        {parent ? (
          <ParentFields
            t={t}
            locale={locale}
            register={register as unknown as UseFormRegister<ParentFormValues>}
            errors={errors}
            errorText={errorText}
          />
        ) : (
          <ProfileFields
            t={t}
            locale={locale}
            register={register as unknown as UseFormRegister<ProfileFormValues>}
            errors={errors}
            errorText={errorText}
            years={BOOKING_SCHOOL_YEARS}
            certificate
          />
        )}
      </section>

      <fieldset className="space-y-4 rounded-2xl border-2 border-dashed border-ink p-4">
        <legend className="sr-only">Consent</legend>
        <div>
          <label className="flex cursor-pointer gap-3">
            <Checkbox
              {...register("privacyAck")}
              aria-invalid={errors.privacyAck ? true : undefined}
              aria-describedby={errors.privacyAck ? "privacyAck-error" : undefined}
              required
            />
            <span className="text-sm leading-relaxed">{isAdmin ? a.privacyAck : t.register.privacyAck}</span>
          </label>
          <FieldError id="privacyAck-error" message={errorText(errors.privacyAck?.message)} />
        </div>
        <label className="flex cursor-pointer gap-3">
          <Checkbox {...register("marketingOptIn")} />
          <span className="text-sm leading-relaxed">{isAdmin ? a.marketing : t.register.marketing}</span>
        </label>
      </fieldset>

      {isAdmin && total !== null && total > 0 && !nothingChosen ? (
        <fieldset className="space-y-3" data-testid="admin-payment">
          <legend className="mb-1.5 font-display text-2xl font-bold uppercase">{a.paymentTitle}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {(
              [
                { value: "paid", label: a.paidNow, hint: a.paidNowHint, Icon: BadgeCheck },
                { value: "later", label: a.payLater, hint: fmt(a.payLaterHint, { hours: holdHours }), Icon: Clock },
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

      {/* Summary */}
      <Card className="p-5 sm:p-6" data-testid="booking-summary">
        <h2 className="font-display text-2xl font-bold uppercase">{t.booking.summaryTitle}</h2>
        <ul className="mt-3 space-y-1.5">
          {days
            .filter((d) => d.unavailable?.kind === "held")
            .map((d) => (
              <li key={d.day} className="flex items-center gap-2 text-sm text-ink/70">
                <CheckCircle2 aria-hidden className="size-4 text-success" />
                {d.title} · {t.booking.alreadyHave}
              </li>
            ))}
          {(["workshop", "summit"] as const)
            .filter((d) => want[d])
            .map((d) => (
              <li key={d} className="flex items-center gap-2 font-semibold">
                <Ticket aria-hidden className="size-4" />
                <span>
                  {dayTitle(d)}
                  {(d === "summit" ? want.summitBus : want.workshopBus) ? ` · ${t.payment.withBus}` : ""}
                </span>
              </li>
            ))}
          {nothingChosen ? <li className="text-sm text-ink/70">{t.validation.day_required}</li> : null}
        </ul>
        {!parent && !isAdmin ? (
          <PromoField
            t={t}
            register={register as unknown as UseFormRegister<Record<string, unknown>>}
            applied={appliedPromo}
            discountText={discount > 0 ? price(discount) : null}
            listTotalText={appliedPromo && listTotal !== null && !nothingChosen ? price(listTotal) : null}
            checking={checkingPromo}
            error={errorText(errors.promoCode?.message)}
            onApply={applyPromo}
            onRemove={removePromo}
            staffHref={errors.promoCode?.message === "promo_staff_code" ? staffRegisterHref(promoCode) : null}
          />
        ) : null}
        <div className="mt-4 flex items-baseline justify-between gap-3 border-t-2 border-dashed border-ink pt-4">
          <span className="font-display text-xl uppercase">{t.booking.total}</span>
          <span className="ltr-iso font-display text-3xl font-bold tabular-nums" data-testid="booking-total" aria-live="polite">
            {nothingChosen ? "—" : price(total)}
          </span>
        </div>
        {saving > 0 && !nothingChosen ? <p className="mt-1 text-sm text-violet">{fmt(t.booking.bundleApplied, { amount: price(saving) })}</p> : null}
        {total !== null && total > 0 && !markPaid ? (
          <p className="mt-3 text-sm text-ink/80">{fmt(isAdmin ? a.payLaterHint : t.booking.payNote, { hours: holdHours })}</p>
        ) : appliedPromo && total === 0 && !nothingChosen ? (
          <p className="mt-3 text-sm font-semibold text-success" data-testid="promo-free-note">
            {t.booking.promoFreeNote}
          </p>
        ) : null}
      </Card>

      {formNotice ? (
        <div ref={alertRef} tabIndex={-1} className="outline-none" data-testid="email-registered">
          <Alert tone="info" live>
            {formNotice}{" "}
            {isAdmin ? (
              existingId ? (
                <Link href={`/admin/students/${existingId}`} className="font-semibold underline">
                  {a.openStudent}
                </Link>
              ) : null
            ) : (
              <Link href="/sign-in?next=%2Fdashboard" className="font-semibold underline">
                {t.booking.haveTicketLink}
              </Link>
            )}
          </Alert>
        </div>
      ) : null}
      {formError ? (
        <div ref={alertRef} tabIndex={-1} className="outline-none">
          <Alert tone="danger" live>
            {formError}{" "}
            {formError === t.booking.pendingOrder ? (
              <Link href="/dashboard" className="font-semibold underline">
                {t.booking.goToTicket}
              </Link>
            ) : null}
          </Alert>
        </div>
      ) : null}

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        {isAdmin ? <UserPlus aria-hidden /> : <Ticket aria-hidden />}
        {pending
          ? t.booking.submitting
          : isAdmin
            ? parent
              ? a.submitParent
              : a.submit
            : total === 0 || nothingChosen || total === null
            ? t.booking.submitFree
            : fmt(t.booking.submit, { price: price(total) })}
      </Button>
    </form>
  );
}

/** "Have a school code?" in the booking summary. */
function PromoField({
  t,
  register,
  applied,
  discountText,
  listTotalText,
  checking,
  error,
  onApply,
  onRemove,
  staffHref,
}: {
  t: Dictionary;
  register: UseFormRegister<Record<string, unknown>>;
  applied: PromoDiscount | null;
  discountText: string | null;
  listTotalText: string | null;
  checking: boolean;
  error?: string;
  onApply: () => void;
  onRemove: () => void;
  /** Set when a staff code was typed here: where to use it instead. */
  staffHref: string | null;
}) {
  const free = applied?.kind === "percent" && applied.value >= 100;
  const field = register("promoCode");
  return (
    <div className="mt-4 border-t-2 border-dashed border-ink pt-4" data-testid="promo-field">
      <label htmlFor="promoCode" className="flex items-center gap-2 font-display text-base font-medium uppercase tracking-wide">
        <BadgePercent aria-hidden className="size-5" />
        {t.booking.promoTitle}
      </label>
      <p id="promoCode-hint" className="mt-1 text-sm text-ink/70">
        {t.booking.promoHint}
      </p>
      <div className="mt-2 flex gap-2">
        <Input
          id="promoCode"
          type="text"
          dir="ltr"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={60}
          aria-label={t.booking.promoLabel}
          placeholder={t.booking.promoPlaceholder}
          className="min-w-0 flex-1 font-mono uppercase placeholder:normal-case"
          {...field}
          onKeyDown={(e) => {
            // Enter applies the code instead of submitting the whole form.
            if (e.key === "Enter") {
              e.preventDefault();
              onApply();
            }
          }}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "promoCode-error" : "promoCode-hint"}
        />
        {applied ? (
          <Button type="button" variant="outline" onClick={onRemove} aria-label={t.booking.promoRemove}>
            <X aria-hidden />
            <span className="max-sm:sr-only">{t.booking.promoRemove}</span>
          </Button>
        ) : (
          <Button type="button" variant="outline" onClick={onApply} disabled={checking} data-testid="promo-apply">
            {checking ? t.booking.promoChecking : t.booking.promoApply}
          </Button>
        )}
      </div>
      <FieldError id="promoCode-error" message={error} />
      {staffHref ? (
        <Link href={staffHref} className="mt-1 inline-block text-sm font-semibold text-violet underline" data-testid="promo-staff-link">
          {t.staffTicket.useStaffForm}
        </Link>
      ) : null}
      {applied ? (
        <p className="mt-2 flex items-center gap-2 text-sm font-semibold text-success" role="status" data-testid="promo-applied">
          <CheckCircle2 aria-hidden className="size-4 shrink-0" />
          <span>
            {free
              ? fmt(t.booking.promoAppliedFree, { code: "\u2068" + applied.code + "\u2069" })
              : fmt(t.booking.promoApplied, {
                  code: "\u2068" + applied.code + "\u2069",
                  discount: "\u2066" + (applied.kind === "percent" ? `${applied.value}%` : (discountText ?? "")) + "\u2069",
                })}
          </span>
        </p>
      ) : null}
      {applied && discountText && listTotalText ? (
        <dl className="mt-3 space-y-1 text-sm">
          <div className="flex justify-between gap-3 text-ink/70">
            <dt>{t.booking.total}</dt>
            <dd className="ltr-iso tabular-nums line-through">{listTotalText}</dd>
          </div>
          <div className="flex justify-between gap-3 font-semibold text-violet">
            <dt>{fmt(t.booking.promoLine, { code: "\u2068" + applied.code + "\u2069" })}</dt>
            <dd className="ltr-iso tabular-nums" data-testid="promo-discount">
              −{discountText}
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

const num = (n: number, locale: Locale) => (locale === "ar" ? String(n).replace(/[0-9]/g, (c) => "٠١٢٣٤٥٦٧٨٩"[+c]) : String(n));

function busExtra(packages: TicketPackage[], day: Day): number | null {
  const withBus = dayPrice(packages, day, true);
  const without = dayPrice(packages, day, false);
  return withBus === null || without === null ? null : withBus - without;
}

function bundleHint(t: Dictionary, packages: TicketPackage[], locale: Locale): string | null {
  const s = bundleSaving(packages, { ...NOTHING, summit: true, workshop: true });
  return s > 0 ? fmt(t.booking.bundleHint, { amount: formatEgp(s, locale) }) : null;
}

export function BusQuestion({
  t,
  locale,
  day,
  register,
  busName,
  pointName: pointField,
  bus,
  pointId,
  busPrice,
  busError,
  pointError,
  onPickBus,
  noHint,
}: {
  t: Dictionary;
  locale: Locale;
  day: BookingDay;
  register: UseFormRegister<Record<string, unknown>>;
  busName: string;
  pointName: string;
  bus: string;
  pointId: string;
  busPrice: number | null;
  busError?: string;
  pointError?: string;
  onPickBus: () => void;
  /** Under "No, I'll get there myself" (the student wording mentions parents). */
  noHint?: string;
}) {
  const selected = day.points.find((p) => p.id === pointId);
  const time = selected ? formatClockTime(selected.pickup_time, locale) : null;
  const details = selected ? pointDetails(selected, locale) : null;
  const mapUrl = selected ? pointMapUrl(selected) : null;
  const options = [
    {
      value: "yes",
      label: t.booking.busYes,
      hint: busPrice ? fmt(t.booking.busYesHint, { price: formatEgp(busPrice, locale) }) : t.transport.yesHint,
      Icon: Bus,
    },
    { value: "no", label: t.booking.busNo, hint: noHint ?? t.booking.busNoHint, Icon: Footprints },
  ] as const;
  const busReg = register(busName);
  return (
    <fieldset
      className="space-y-3"
      aria-invalid={busError ? true : undefined}
      aria-describedby={busError ? `${busName}-error` : undefined}
      data-testid={`bus-${day.day}`}
    >
      <legend className="mb-1.5 font-display text-base font-medium uppercase tracking-wide">
        {fmt(t.booking.busQuestion, { day: day.title })} <span aria-hidden className="text-danger">*</span>
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">
        {options.map(({ value, label, hint, Icon }) => (
          <label
            key={value}
            className={cn(
              "flex cursor-pointer items-start gap-3 rounded-2xl border-brand bg-white p-4 shadow-brutal-sm transition-colors",
              "has-[:checked]:bg-blush has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-tangerine/50",
              busError && "border-danger",
            )}
          >
            <input
              type="radio"
              value={value}
              className="peer sr-only"
              {...busReg}
              onChange={(e) => {
                void busReg.onChange(e);
                if (value === "no") onPickBus();
              }}
            />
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
      <FieldError id={`${busName}-error`} message={busError} />
      {bus === "yes" ? (
        <Field id={pointField} label={t.booking.pickupPoint} error={pointError} className="anim-page">
          <Select
            id={pointField}
            {...register(pointField)}
            aria-invalid={pointError ? true : undefined}
            aria-describedby={pointError ? `${pointField}-error` : undefined}
          >
            <option value="">{t.register.select}</option>
            {day.points.map((p) => {
              const tm = formatClockTime(p.pickup_time, locale);
              const left = p.seatsLeft ?? null;
              const full = left !== null && left <= 0 && p.id !== pointId;
              return (
                <option key={p.id} value={p.id} disabled={full}>
                  {pointName(p, locale)}
                  {tm ? ` · ${tm}` : ""}
                  {full ? ` · ${t.booking.pointFull}` : left !== null && left <= 10 ? ` · ${fmt(t.booking.seatsLeft, { count: left })}` : ""}
                </option>
              );
            })}
          </Select>
        </Field>
      ) : null}
      {bus === "yes" && selected && (time || details || mapUrl) ? (
        <p className="flex items-start gap-2 rounded-xl border-2 border-dashed border-ink bg-blush-50 p-3 text-sm" aria-live="polite">
          <MapPin aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>
            {details ? <span className="block">{details}</span> : null}
            {time ? <span className="block font-semibold">{fmt(t.booking.pickupAt, { time })}</span> : null}
            {mapUrl ? (
              <a
                href={mapUrl}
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

/** "No email?" on the done screen: sends the personal ticket link again. */
export function ResendLink({ t, email }: { t: Dictionary; email: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "rate_limited" | "failed">("idle");
  const send = async () => {
    setState("sending");
    try {
      const r = await resendTicketLinkAction(email);
      setState(r.outcome);
    } catch {
      setState("failed");
    }
  };
  const message =
    state === "sent" ? t.booking.doneResent : state === "rate_limited" ? t.booking.doneResendLimited : state === "failed" ? t.booking.doneResendFailed : null;
  return (
    <div className="mx-auto max-w-md space-y-2 rounded-2xl border-2 border-dashed border-ink p-4" data-testid="resend-link">
      <p className="text-sm font-semibold">{t.booking.doneNoEmail}</p>
      <Button type="button" onClick={send} disabled={state === "sending" || state === "sent"}>
        {state === "sending" ? t.booking.doneResending : t.booking.doneResend}
      </Button>
      {message ? (
        <p className="text-sm" role="status" aria-live="polite">
          {message}
        </p>
      ) : null}
    </div>
  );
}
