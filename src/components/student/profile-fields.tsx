"use client";

import type { FieldErrors as RhfErrors, UseFormRegister } from "react-hook-form";
import { Field, Input, Select } from "@/components/ui/form-controls";
import { CERTIFICATE_LABELS, CERTIFICATE_TYPES, GOVERNORATES, SCHOOL_YEAR_LABELS, SCHOOL_YEARS, type Locale, type SchoolYear } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import type { TransportFormValues } from "./transport-fields";

export interface ProfileFormValues extends TransportFormValues {
  fullName: string;
  schoolName: string;
  schoolYear: string;
  governorate: string;
  phone: string;
  marketingOptIn: boolean;
  privacyAck?: boolean;
  certificateType?: string;
}

/** Shared registration/profile fields with accessible errors. */
export function ProfileFields({
  t,
  locale,
  register,
  errors,
  errorText,
  years = SCHOOL_YEARS,
  certificate = false,
}: {
  t: Dictionary;
  locale: Locale;
  register: UseFormRegister<ProfileFormValues>;
  errors: RhfErrors<ProfileFormValues>;
  errorText: (key?: string) => string | undefined;
  /** Grades offered (booking only offers 10–12). */
  years?: readonly SchoolYear[];
  /** Show the certificate type question. */
  certificate?: boolean;
}) {
  const a11y = (name: keyof ProfileFormValues, hint = false) => ({
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${name}-error` : hint ? `${name}-hint` : undefined,
  });
  const governorates = Object.entries(GOVERNORATES).sort((a, b) => a[1][locale].localeCompare(b[1][locale], locale));

  return (
    <div className="grid gap-5 sm:grid-cols-2">
      <Field id="fullName" label={t.register.fullName} hint={t.register.fullNameHint} error={errorText(errors.fullName?.message)} className="sm:col-span-2">
        <Input id="fullName" autoComplete="name" maxLength={120} {...register("fullName")} {...a11y("fullName", true)} />
      </Field>
      <Field id="schoolName" label={t.register.schoolName} error={errorText(errors.schoolName?.message)} className="sm:col-span-2">
        <Input id="schoolName" autoComplete="organization" maxLength={160} {...register("schoolName")} {...a11y("schoolName")} />
      </Field>
      <Field id="schoolYear" label={t.register.schoolYear} error={errorText(errors.schoolYear?.message)}>
        <Select id="schoolYear" {...register("schoolYear")} {...a11y("schoolYear")}>
          <option value="">{t.register.select}</option>
          {years.map((y) => (
            <option key={y} value={y}>
              {SCHOOL_YEAR_LABELS[y][locale]}
            </option>
          ))}
        </Select>
      </Field>
      {certificate ? (
        <Field id="certificateType" label={t.booking.certificate} error={errorText(errors.certificateType?.message)}>
          <Select id="certificateType" {...register("certificateType")} {...a11y("certificateType")}>
            <option value="">{t.register.select}</option>
            {CERTIFICATE_TYPES.map((c) => (
              <option key={c} value={c}>
                {CERTIFICATE_LABELS[c][locale]}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
      <Field id="governorate" label={t.register.governorate} error={errorText(errors.governorate?.message)}>
        <Select id="governorate" {...register("governorate")} {...a11y("governorate")}>
          <option value="">{t.register.select}</option>
          {governorates.map(([code, label]) => (
            <option key={code} value={code}>
              {label[locale]}
            </option>
          ))}
        </Select>
      </Field>
      <Field id="phone" label={t.register.phone} hint={t.register.phoneHint} error={errorText(errors.phone?.message)} className="sm:col-span-2">
        <Input id="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20} placeholder="01XXXXXXXXX" {...register("phone")} {...a11y("phone", true)} />
      </Field>
    </div>
  );
}
