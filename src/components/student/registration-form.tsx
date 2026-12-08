"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Ticket } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { useForm, useWatch } from "react-hook-form";
import { registerAction, type RegisterActionResult } from "@/app/actions/student";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/card";
import { Checkbox, FieldError } from "@/components/ui/form-controls";
import type { Locale } from "@/lib/constants";
import type { Dictionary } from "@/lib/i18n";
import { registrationSchemaFor } from "@/lib/validation";
import { ProfileFields, type ProfileFormValues } from "./profile-fields";
import { TransportFields, type PickupOption } from "./transport-fields";

export function RegistrationForm({ t, locale, points }: { t: Dictionary; locale: Locale; points: PickupOption[] }) {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<NonNullable<Extract<RegisterActionResult, { ok: false }>["formError"]> | null>(null);
  const alertRef = useRef<HTMLDivElement>(null);
  const {
    register,
    handleSubmit,
    setError,
    setFocus,
    control,
    formState: { errors },
  } = useForm<ProfileFormValues>({
    // Client-side check mirrors the server schema; the server re-validates.
    resolver: zodResolver(registrationSchemaFor(points.length > 0)) as never,
    defaultValues: {
      fullName: "",
      schoolName: "",
      schoolYear: "",
      governorate: "",
      phone: "",
      needsTransport: "",
      transportPointId: "",
      marketingOptIn: false,
      privacyAck: false,
    },
    shouldFocusError: true,
  });

  const [needsTransport, transportPointId] = useWatch({ control, name: ["needsTransport", "transportPointId"] });

  const errorText = (key?: string) => (key ? ((t.validation as Record<string, string>)[key] ?? t.common.genericError) : undefined);

  const submitValues = (values: ProfileFormValues) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await registerAction(values);
        // On success the action redirects, so we only get here on failure.
        if (result.fieldErrors) {
          const entries = Object.entries(result.fieldErrors);
          for (const [name, message] of entries) setError(name as keyof ProfileFormValues, { message });
          if (entries[0]) setFocus(entries[0][0] as keyof ProfileFormValues);
        }
        if (result.formError) {
          setFormError(result.formError);
          requestAnimationFrame(() => alertRef.current?.focus());
        }
      } catch (err) {
        // Redirects surface as thrown control-flow errors in some runtimes; rethrow them.
        if (err && typeof err === "object" && "digest" in err && String((err as { digest: unknown }).digest).startsWith("NEXT_REDIRECT")) throw err;
        setFormError("failed");
      }
    });
  };
  // Build the RHF handler inside the event so refs are only read in handlers.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => handleSubmit(submitValues)(e);

  const formErrorText =
    formError === "closed"
      ? t.register.closed
      : formError === "sold_out"
        ? t.register.soldOut
        : formError === "rate_limited"
          ? t.common.rateLimited
          : formError === "auth"
            ? t.auth.expiredBody
            : formError === "transport_changed"
              ? t.register.transportChanged
              : formError
              ? t.register.failed
              : null;

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-6">
      {formErrorText ? (
        <div ref={alertRef} tabIndex={-1} className="outline-none">
          <Alert tone="danger" live>
            {formErrorText}
          </Alert>
        </div>
      ) : null}

      <ProfileFields t={t} locale={locale} register={register} errors={errors} errorText={errorText} />

      {points.length > 0 ? (
        <TransportFields
          t={t}
          locale={locale}
          points={points}
          register={register}
          errors={errors}
          errorText={errorText}
          needs={needsTransport}
          selectedPointId={transportPointId}
        />
      ) : null}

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
            <span className="text-sm leading-relaxed">{t.register.privacyAck}</span>
          </label>
          <FieldError id="privacyAck-error" message={errorText(errors.privacyAck?.message)} />
        </div>
        <label className="flex cursor-pointer gap-3">
          <Checkbox {...register("marketingOptIn")} />
          <span className="text-sm leading-relaxed">{t.register.marketing}</span>
        </label>
      </fieldset>

      <Button type="submit" size="lg" className="w-full" disabled={pending}>
        <Ticket aria-hidden />
        {pending ? t.register.submitting : t.register.submit}
      </Button>
    </form>
  );
}
