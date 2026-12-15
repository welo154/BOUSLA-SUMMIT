"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { updateParentProfileAction } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import { parentFieldsSchema } from "@/lib/validation";
import { ParentFields, type ParentFormValues } from "./parent-fields";

/** A parent's own details on their ticket page (the child email stays as booked). */
export function ParentProfileForm({ t, locale, initial }: { t: Dictionary; locale: Locale; initial: ParentFormValues }) {
  const [pending, startTransition] = useTransition();
  const [status, setStatus] = useState<"idle" | "saved" | "error" | "rate_limited">("idle");
  const {
    register,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isDirty },
  } = useForm<ParentFormValues>({ resolver: zodResolver(parentFieldsSchema) as never, defaultValues: initial });
  const errorText = (key?: string) => (key ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError) : undefined);

  const onSubmit = handleSubmit((values) => {
    setStatus("idle");
    startTransition(async () => {
      try {
        const r = await updateParentProfileAction(values);
        if (r.ok) {
          setStatus("saved");
          reset(values);
          return;
        }
        if (r.fieldErrors) for (const [k, m] of Object.entries(r.fieldErrors)) setError(k as keyof ParentFormValues, { message: m });
        setStatus(r.formError === "rate_limited" ? "rate_limited" : r.fieldErrors ? "idle" : "error");
      } catch {
        setStatus("error");
      }
    });
  });

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5" data-testid="parent-profile-form">
      <ParentFields t={t} locale={locale} register={register} errors={errors} errorText={errorText} />
      <label className="flex cursor-pointer gap-3">
        <Checkbox {...register("marketingOptIn")} />
        <span className="text-sm leading-relaxed">{t.register.marketing}</span>
      </label>
      {status === "saved" ? <Alert tone="success" live>{t.dashboard.profileSaved}</Alert> : null}
      {status === "error" ? <Alert tone="danger" live>{t.common.genericError}</Alert> : null}
      {status === "rate_limited" ? <Alert tone="warning" live>{t.common.rateLimited}</Alert> : null}
      <Button type="submit" variant="dark" disabled={pending || !isDirty}>
        {pending ? t.common.saving : t.common.save}
      </Button>
    </form>
  );
}
