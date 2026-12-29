"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { useForm, type UseFormRegister } from "react-hook-form";
import { adminDeleteAttendeeAction, adminUpdateAttendeeAction, type AdminEditResult } from "@/app/actions/admin";
import { ParentFields, type ParentFormValues } from "@/components/student/parent-fields";
import { ProfileFields, type ProfileFormValues } from "@/components/student/profile-fields";
import { StaffFields, type StaffFormValues } from "@/components/admin/staff-ticket-form";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Checkbox, Field, Input } from "@/components/ui/form-controls";
import type { AttendeeType, Locale } from "@/lib/constants";
import { fmt, type Dictionary } from "@/lib/i18n";
import { adminParentEditSchema, adminStaffEditSchema, adminStudentEditSchema } from "@/lib/validation";

type EditValues = ProfileFormValues & ParentFormValues & { email: string };

/**
 * The "Registration" card on a student's admin page: read-only details
 * (rendered by the server, passed as children) with an "Edit details" button
 * that swaps in the form.
 */
export function StudentDetailsCard({
  t,
  locale,
  title,
  registrationId,
  audience,
  initial,
  children,
  preview,
}: {
  t: Dictionary;
  locale: Locale;
  title: string;
  registrationId: string;
  audience: AttendeeType;
  initial: Partial<EditValues> & { email: string };
  children: ReactNode;
  /** Development preview only: answer with this instead of calling the server. */
  preview?: AdminEditResult;
}) {
  const e = t.admin.edit;
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<{ tone: "success" | "danger" | "warning"; text: string } | null>(null);
  const parent = audience === "parent";
  const staff = audience === "staff";
  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    reset,
    formState: { errors, isDirty },
  } = useForm<EditValues>({
    resolver: zodResolver(parent ? adminParentEditSchema : staff ? adminStaffEditSchema : adminStudentEditSchema) as never,
    defaultValues: {
      fullName: "",
      schoolName: "",
      schoolYear: "",
      certificateType: "",
      governorate: "",
      phone: "",
      marketingOptIn: false,
      relation: "",
      childName: "",
      childSchool: "",
      childGrade: "",
      occupation: "",
      educationLevel: "",
      heardFrom: "",
      interests: [],
      ...initial,
    },
    shouldFocusError: true,
  });
  const errorText = (key?: string) => (key ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError) : undefined);

  const onSubmit = handleSubmit((values) => {
    setMessage(null);
    startTransition(async () => {
      let r: AdminEditResult;
      try {
        r = preview ?? (await adminUpdateAttendeeAction(registrationId, audience, values));
      } catch {
        r = { ok: false, formError: "error" };
      }
      if (r.ok) {
        setMessage({
          tone: "success",
          text: r.emailChanged ? (r.ticketEmailQueued ? e.savedEmail : e.savedEmailNoTicket) : e.saved,
        });
        reset(values);
        setEditing(false);
        router.refresh();
        return;
      }
      if (r.fieldErrors) {
        const entries = Object.entries(r.fieldErrors);
        for (const [k, m] of entries) setError(k as keyof EditValues, { message: m });
        if (entries[0]) setFocus(entries[0][0] as keyof EditValues);
        return;
      }
      setMessage({ tone: r.formError === "rate_limited" ? "warning" : "danger", text: r.formError === "rate_limited" ? t.common.rateLimited : e.failed });
    });
  });

  return (
    <Card className="p-5 shadow-brutal-sm" data-testid="student-details">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-display text-xl font-bold uppercase">{title}</h3>
        {editing ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              setMessage(null);
              setEditing(true);
            }}
            data-testid="edit-details"
          >
            <Pencil aria-hidden />
            {e.button}
          </Button>
        )}
      </div>
      {message ? (
        <div className="mb-3">
          <Alert tone={message.tone} live>
            {message.text}
          </Alert>
        </div>
      ) : null}
      {editing ? (
        <form onSubmit={onSubmit} noValidate className="space-y-5 pt-2" data-testid="edit-form">
          <Field id="email" label={t.booking.email} hint={e.emailHint} error={errorText(errors.email?.message)}>
            <Input
              id="email"
              type="email"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              dir="ltr"
              maxLength={254}
              {...register("email")}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? "email-error" : "email-hint"}
            />
          </Field>
          {parent ? (
            <ParentFields t={t} locale={locale} register={register as unknown as UseFormRegister<ParentFormValues>} errors={errors} errorText={errorText} />
          ) : staff ? (
            <StaffFields t={t} register={register as unknown as UseFormRegister<StaffFormValues>} errors={errors} errorText={errorText} />
          ) : (
            <ProfileFields
              t={t}
              locale={locale}
              register={register as unknown as UseFormRegister<ProfileFormValues>}
              errors={errors}
              errorText={errorText}
              certificate
            />
          )}
          {staff ? null : (
            <label className="flex cursor-pointer gap-3">
              <Checkbox {...register("marketingOptIn")} />
              <span className="text-sm leading-relaxed">{t.admin.add.marketing}</span>
            </label>
          )}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="dark" disabled={pending || !isDirty}>
              {pending ? e.saving : e.save}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() => {
                reset();
                setEditing(false);
              }}
            >
              {e.cancel}
            </Button>
          </div>
        </form>
      ) : (
        children
      )}
    </Card>
  );
}

/** "Delete student" danger zone with a confirmation step. */
export function DeleteStudent({
  t,
  registrationId,
  name,
  email,
  audience,
  backHref,
  preview,
}: {
  t: Dictionary;
  registrationId: string;
  name: string;
  email: string;
  audience: AttendeeType;
  backHref: string;
  preview?: boolean;
}) {
  const r = t.admin.remove;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [deleted, setDeleted] = useState(false);
  const title = audience === "parent" ? r.titleParent : audience === "staff" ? t.staffTicket.removeTitle : r.title;
  const isolate = (s: string) => "\u2068" + s + "\u2069";

  const run = () =>
    startTransition(async () => {
      setError(null);
      try {
        const res = preview ? { outcome: "deleted_student" } : await adminDeleteAttendeeAction({ registrationId });
        if (res.outcome === "deleted_student") {
          setDeleted(true);
          if (!preview) {
            router.replace(backHref);
            router.refresh();
          }
          return;
        }
        setError(res.outcome === "staff_account" ? r.staff : res.outcome === "rate_limited" ? t.common.rateLimited : r.failed);
      } catch {
        setError(r.failed);
      }
    });

  return (
    <Card className="border-danger p-5 shadow-brutal-sm" data-testid="delete-student">
      <h3 className="font-display text-xl font-bold uppercase text-danger">{title}</h3>
      <p className="mt-2 max-w-2xl text-sm text-ink/80">{r.body}</p>
      <div className="mt-4">
        {deleted ? (
          <Alert tone="success" live>
            {fmt(r.deleted, { email: isolate(email) })}
          </Alert>
        ) : (
          <ConfirmDialog
            trigger={
              <Button variant="danger" size="sm" disabled={pending} data-testid="delete-student-button">
                <Trash2 aria-hidden />
                {r.button}
              </Button>
            }
            title={fmt(r.confirmTitle, { name: isolate(name) })}
            description={fmt(r.confirm, { name: isolate(name), email: isolate(email) })}
            confirmLabel={r.confirmButton}
            cancelLabel={t.common.cancel}
            tone="danger"
            onConfirm={run}
          />
        )}
      </div>
      {error ? (
        <div className="mt-3">
          <Alert tone="danger" live>
            {error}
          </Alert>
        </div>
      ) : null}
    </Card>
  );
}
