"use client";

import type { FieldErrors as RhfErrors, UseFormRegister } from "react-hook-form";
import { Checkbox, Field, Input, Select } from "@/components/ui/form-controls";
import {
  EDUCATION_LEVEL_LABELS,
  EDUCATION_LEVELS,
  GOVERNORATES,
  HEARD_FROM,
  HEARD_FROM_LABELS,
  PARENT_INTEREST_LABELS,
  PARENT_INTERESTS,
  PARENT_RELATION_LABELS,
  PARENT_RELATIONS,
  SCHOOL_YEAR_LABELS,
  SCHOOL_YEARS,
  type Locale,
} from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";

export interface ParentFormValues {
  fullName: string;
  phone: string;
  governorate: string;
  relation: string;
  childName: string;
  /** Only when booking (the parent limit is counted on it, so it isn't editable later). */
  childEmail?: string;
  childSchool: string;
  childGrade: string;
  occupation: string;
  educationLevel: string;
  heardFrom: string;
  interests: string[];
  marketingOptIn: boolean;
}

/** A parent's details: required ones first, then the optional "help us plan" questions. */
export function ParentFields({
  t,
  locale,
  register,
  errors,
  errorText,
  withChildEmail = false,
}: {
  t: Dictionary;
  locale: Locale;
  register: UseFormRegister<ParentFormValues>;
  errors: RhfErrors<ParentFormValues>;
  errorText: (key?: string) => string | undefined;
  withChildEmail?: boolean;
}) {
  const p = t.parent;
  const a11y = (name: keyof ParentFormValues, hint = false) => ({
    "aria-invalid": errors[name] ? true : undefined,
    "aria-describedby": errors[name] ? `${name}-error` : hint ? `${name}-hint` : undefined,
  });
  const governorates = Object.entries(GOVERNORATES).sort((a, b) => a[1][locale].localeCompare(b[1][locale], locale));

  return (
    <div className="space-y-8">
      <div className="grid gap-5 sm:grid-cols-2">
        <Field id="fullName" label={p.fullName} hint={t.register.fullNameHint} error={errorText(errors.fullName?.message)} className="sm:col-span-2">
          <Input id="fullName" autoComplete="name" maxLength={120} {...register("fullName")} {...a11y("fullName", true)} />
        </Field>
        <Field id="phone" label={p.phone} hint={p.phoneHint} error={errorText(errors.phone?.message)}>
          <Input id="phone" type="tel" inputMode="tel" autoComplete="tel" dir="ltr" maxLength={20} placeholder="01XXXXXXXXX" {...register("phone")} {...a11y("phone", true)} />
        </Field>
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
        <Field id="relation" label={p.relation} error={errorText(errors.relation?.message)}>
          <Select id="relation" {...register("relation")} {...a11y("relation")}>
            <option value="">{t.register.select}</option>
            {PARENT_RELATIONS.map((r) => (
              <option key={r} value={r}>
                {PARENT_RELATION_LABELS[r][locale]}
              </option>
            ))}
          </Select>
        </Field>
        <Field id="childName" label={p.childName} error={errorText(errors.childName?.message)}>
          <Input id="childName" maxLength={120} {...register("childName")} {...a11y("childName")} />
        </Field>
        {withChildEmail ? (
          <Field id="childEmail" label={p.childEmail} hint={p.childEmailHint} error={errorText(errors.childEmail?.message)} className="sm:col-span-2">
            <Input
              id="childEmail"
              type="email"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              dir="ltr"
              maxLength={254}
              {...register("childEmail")}
              {...a11y("childEmail", true)}
            />
          </Field>
        ) : null}
      </div>

      <fieldset className="space-y-5">
        <legend className="font-display text-lg font-semibold uppercase tracking-wide">{p.optionalTitle}</legend>
        <p className="-mt-3 text-sm text-ink/70">{p.optionalHint}</p>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="childSchool" label={p.childSchool} error={errorText(errors.childSchool?.message)}>
            <Input id="childSchool" maxLength={160} {...register("childSchool")} {...a11y("childSchool")} />
          </Field>
          <Field id="childGrade" label={p.childGrade} error={errorText(errors.childGrade?.message)}>
            <Select id="childGrade" {...register("childGrade")} {...a11y("childGrade")}>
              <option value="">{t.register.select}</option>
              {SCHOOL_YEARS.map((y) => (
                <option key={y} value={y}>
                  {SCHOOL_YEAR_LABELS[y][locale]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="occupation" label={p.occupation} error={errorText(errors.occupation?.message)}>
            <Input id="occupation" autoComplete="organization-title" maxLength={120} placeholder={p.occupationPlaceholder} {...register("occupation")} {...a11y("occupation")} />
          </Field>
          <Field id="educationLevel" label={p.educationLevel} error={errorText(errors.educationLevel?.message)}>
            <Select id="educationLevel" {...register("educationLevel")} {...a11y("educationLevel")}>
              <option value="">{t.register.select}</option>
              {EDUCATION_LEVELS.map((e) => (
                <option key={e} value={e}>
                  {EDUCATION_LEVEL_LABELS[e][locale]}
                </option>
              ))}
            </Select>
          </Field>
          <Field id="heardFrom" label={p.heardFrom} error={errorText(errors.heardFrom?.message)} className="sm:col-span-2">
            <Select id="heardFrom" {...register("heardFrom")} {...a11y("heardFrom")}>
              <option value="">{t.register.select}</option>
              {HEARD_FROM.map((h) => (
                <option key={h} value={h}>
                  {HEARD_FROM_LABELS[h][locale]}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <fieldset>
          <legend className="mb-2 font-display text-base font-medium uppercase tracking-wide">{p.interests}</legend>
          <div className="grid gap-2 sm:grid-cols-2" data-testid="parent-interests">
            {PARENT_INTERESTS.map((i) => (
              <label key={i} className="flex cursor-pointer items-center gap-3 rounded-xl border-2 border-ink bg-white px-3 py-2.5 has-[:checked]:bg-blush">
                <Checkbox value={i} {...register("interests")} />
                <span className="text-sm">{PARENT_INTEREST_LABELS[i][locale]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </fieldset>
    </div>
  );
}
