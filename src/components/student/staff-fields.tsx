"use client";

import type { FieldErrors, UseFormRegister } from "react-hook-form";
import { Field, Input } from "@/components/ui/form-controls";
import type { Dictionary } from "@/lib/i18n";

export interface StaffFormValues {
  fullName: string;
  phone: string;
}

/** Name and phone: all we ask about staff (registering, and an admin's edit). */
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
        <Input id="fullName" autoComplete="name" maxLength={120} {...register("fullName")} {...a11y("fullName")} />
      </Field>
      <Field id="phone" label={t.staffTicket.phone} error={errorText(errors.phone?.message)}>
        <Input id="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20} placeholder="01XXXXXXXXX" {...register("phone")} {...a11y("phone")} />
      </Field>
    </div>
  );
}
