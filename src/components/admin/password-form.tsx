"use client";

import { useActionState } from "react";
import { changePasswordAction, type ChangePasswordState } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Alert, Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/form-controls";
import type { Dictionary } from "@/lib/i18n";

/** Set or change the signed-in organiser's own password. */
export function PasswordForm({ t }: { t: Dictionary }) {
  const [state, action, pending] = useActionState<ChangePasswordState, FormData>(changePasswordAction, { status: "idle" });
  const f = t.admin.passwordForm;
  const fieldError = (k: string) => {
    const key = state.status === "error" ? state.fieldErrors?.[k] : undefined;
    return key ? ((t.validation as Record<string, string>)[key] ?? key) : undefined;
  };
  const failure =
    state.status === "error" && !state.fieldErrors
      ? state.error === "weak"
        ? f.weak
        : state.error === "rate_limited"
          ? f.rateLimited
          : f.failed
      : null;

  return (
    <Card className="mt-8 p-6">
      <h2 className="font-display text-2xl font-bold uppercase">{f.title}</h2>
      <p className="mt-1 text-sm text-ink/70">{f.body}</p>
      <form action={action} className="mt-5 grid gap-4 sm:max-w-md" key={state.status === "saved" ? "saved" : "form"}>
        {state.status === "saved" ? (
          <Alert tone="success" live>
            {f.saved}
          </Alert>
        ) : null}
        {failure ? (
          <Alert tone="danger" live>
            {failure}
          </Alert>
        ) : null}
        <Field id="new-password" label={f.password} error={fieldError("password")}>
          <Input id="new-password" name="password" type="password" dir="ltr" autoComplete="new-password" minLength={10} maxLength={72} required className="shadow-none" />
        </Field>
        <Field id="confirm-password" label={f.confirm} error={fieldError("confirm")}>
          <Input id="confirm-password" name="confirm" type="password" dir="ltr" autoComplete="new-password" required className="shadow-none" />
        </Field>
        <Button type="submit" disabled={pending} className="justify-self-start">
          {pending ? f.saving : f.save}
        </Button>
      </form>
    </Card>
  );
}
